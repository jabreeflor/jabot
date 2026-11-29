//! Thread overlay, runs, transcript log, and Inbox projection.

use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use super::error::StoreError;
use super::models::{
    InboxEventRow, MessageReactionRow, NewThread, RunRow, SessionReceiptRow, ThreadRow,
    TranscriptEventRow, THREAD_TITLE_MAX,
};
use super::{
    map_inbox_event, map_receipt, map_run, map_thread, map_transcript, now_utc,
    validate_runtime_json,
};

/// Column order for [`map_thread`]. One list so a new column lands in every
/// read at once instead of in whichever query someone remembered.
const THREAD_COLUMNS: &str = "id, folder_id, bot_id, harness_id, acp_session_id, \
     native_session_ref, cwd, runtime_json, title, state, fold_policy, last_stop_reason, \
     last_error, preview, worktree_path, created_at, updated_at, folded_at, resurfaced_at, \
     archived_at, deleted_at, resurfaced_reason, repo_root, repo, forge_host, branch, host_id";

const RUN_COLUMNS: &str = "id, thread_id, seq, kind, state, trigger_json, error, \
     started_at, ended_at, created_at, acp_session_id";

const INBOX_COLUMNS: &str = "id, thread_id, run_id, kind, title, summary, payload_json, \
     created_at, read_at, dismissed_at";

const RECEIPT_COLUMNS: &str = "thread_id, acp_session_id, native_session_ref, harness_id, \
     model, cwd, tools_json, permission_mode, fingerprint, created_at, updated_at";

pub fn insert_thread(conn: &Connection, new: &NewThread) -> Result<ThreadRow, StoreError> {
    if new.id.trim().is_empty() || new.title.trim().is_empty() || new.cwd.trim().is_empty() {
        return Err(StoreError::invalid(
            "thread id, title, and cwd are required",
        ));
    }
    validate_runtime_json(&new.runtime_json)?;
    let now = now_utc();
    // The repo columns are written by the same INSERT as the thread, never by
    // a follow-up UPDATE: a thread that exists for even one crash-width moment
    // without knowing which checkout it belongs to is a thread that has to
    // guess afterwards (setup-porting §19).
    conn.execute(
        "INSERT INTO threads (
            id, folder_id, bot_id, harness_id, cwd, runtime_json, title,
            state, fold_policy, created_at, updated_at,
            repo_root, repo, forge_host, branch, host_id, worktree_path
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'active', ?8, ?9, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
        params![
            new.id,
            new.folder_id,
            new.bot_id,
            new.harness_id,
            new.cwd,
            new.runtime_json,
            new.title,
            new.fold_policy,
            now,
            new.repo.repo_root,
            new.repo.repo,
            new.repo.forge_host,
            new.repo.branch,
            new.repo.host_id,
            new.worktree_path,
        ],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO thread_harnesses (thread_id, harness_id, first_seen_at)
         VALUES (?1, ?2, ?3)",
        params![new.id, new.harness_id, now],
    )?;
    get_thread(conn, &new.id)?.ok_or_else(|| StoreError::NotFound(new.id.clone()))
}

pub fn get_thread(conn: &Connection, id: &str) -> Result<Option<ThreadRow>, StoreError> {
    conn.query_row(
        &format!("SELECT {THREAD_COLUMNS} FROM threads WHERE id = ?1"),
        [id],
        map_thread,
    )
    .optional()
    .map_err(Into::into)
}

pub fn list_threads_by_state(conn: &Connection, state: &str) -> Result<Vec<ThreadRow>, StoreError> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {THREAD_COLUMNS} FROM threads
         WHERE state = ?1 AND deleted_at IS NULL
         ORDER BY updated_at DESC"
    ))?;
    let rows = stmt
        .query_map([state], map_thread)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// The rows the sidebar draws under a folder (#16).
///
/// `folded` and `archived` are absent on purpose: fold's promise is that the
/// row goes away and comes back through the Inbox, so a folder listing that
/// still showed it would break the one gesture the product is built around.
pub fn list_folder_threads(
    conn: &Connection,
    folder_id: &str,
) -> Result<Vec<ThreadRow>, StoreError> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {THREAD_COLUMNS} FROM threads
         WHERE folder_id = ?1 AND deleted_at IS NULL
           AND state IN ('active', 'resurfaced')
         ORDER BY updated_at DESC"
    ))?;
    let rows = stmt
        .query_map([folder_id], map_thread)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Active and resurfaced non-standing threads that do not belong to any
/// registered folder (JAB-017): scratch "No folder" sessions, branches of
/// folderless threads, and threads whose folder was later forgotten.
pub fn list_unfoldered_threads(conn: &Connection) -> Result<Vec<ThreadRow>, StoreError> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {THREAD_COLUMNS} FROM threads
         WHERE folder_id IS NULL AND deleted_at IS NULL
           AND state IN ('active', 'resurfaced')
           AND id NOT LIKE 'bot-%'
         ORDER BY updated_at DESC"
    ))?;
    let rows = stmt
        .query_map([], map_thread)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Archived non-standing threads (JAB-018), whether foldered or unfoldered, so
/// the Archived filter can surface and restore them.
pub fn list_archived_threads(conn: &Connection) -> Result<Vec<ThreadRow>, StoreError> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {THREAD_COLUMNS} FROM threads
         WHERE deleted_at IS NULL
           AND state = 'archived'
           AND id NOT LIKE 'bot-%'
         ORDER BY COALESCE(archived_at, updated_at) DESC, updated_at DESC"
    ))?;
    let rows = stmt
        .query_map([], map_thread)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Record that a harness participated in a thread (JAB-019). Idempotent:
/// repeating the same harness keeps its original `first_seen_at`. Returns
/// `true` when a newly participating harness was added.
pub fn record_thread_harness(
    conn: &Connection,
    thread_id: &str,
    harness_id: &str,
) -> Result<bool, StoreError> {
    let trimmed = harness_id.trim();
    if trimmed.is_empty() {
        return Ok(false);
    }
    let changed = conn.execute(
        "INSERT OR IGNORE INTO thread_harnesses (thread_id, harness_id, first_seen_at)
         VALUES (?1, ?2, ?3)",
        params![thread_id, trimmed, now_utc()],
    )?;
    Ok(changed > 0)
}

/// Participating harnesses for a thread, in deterministic first-seen order
/// (JAB-019). Always includes `primary_harness_id` even if a legacy test wrote
/// a thread row outside `insert_thread`.
pub fn list_thread_harnesses(
    conn: &Connection,
    thread_id: &str,
    primary_harness_id: &str,
) -> Result<Vec<String>, StoreError> {
    let mut stmt = conn.prepare(
        "SELECT harness_id FROM thread_harnesses
         WHERE thread_id = ?1
         ORDER BY first_seen_at ASC, rowid ASC",
    )?;
    let mut harnesses = stmt
        .query_map([thread_id], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    if !primary_harness_id.trim().is_empty() && !harnesses.iter().any(|id| id == primary_harness_id)
    {
        harnesses.insert(0, primary_harness_id.to_string());
    }
    Ok(harnesses)
}

/// Distinct bots associated with a thread: its own `bot_id` plus any bot that
/// handed work onto or received work on this thread (JAB-018).
pub fn list_thread_bot_ids(
    conn: &Connection,
    thread_id: &str,
    own_bot_id: Option<&str>,
) -> Result<Vec<String>, StoreError> {
    let mut bots: Vec<String> = Vec::new();
    let mut push = |id: &str| {
        let trimmed = id.trim();
        if !trimmed.is_empty() && !bots.iter().any(|existing| existing == trimmed) {
            bots.push(trimmed.to_string());
        }
    };
    if let Some(id) = own_bot_id {
        push(id);
    }
    let mut stmt = conn.prepare(
        "SELECT from_bot_id, to_bot_id FROM handoffs
         WHERE to_thread_id = ?1 OR from_thread_id = ?1
         ORDER BY created_at ASC, rowid ASC",
    )?;
    let pairs = stmt
        .query_map([thread_id], |row| {
            Ok((
                row.get::<_, Option<String>>(0)?,
                row.get::<_, Option<String>>(1)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    for (from_bot, to_bot) in pairs {
        if let Some(id) = from_bot.as_deref() {
            push(id);
        }
        if let Some(id) = to_bot.as_deref() {
            push(id);
        }
    }
    Ok(bots)
}

/// Every live thread one bot is working on (#24's `list_crew_status`).
///
/// **Folded rows are included here**, which is the opposite of
/// [`list_folder_threads`], and deliberately so: fold hides a thread from the
/// human's sidebar, not from the crew roster. "What is everyone working on"
/// that silently omitted the long job Chief folded away an hour ago would be
/// answering a different question than the one asked. Archived and deleted
/// rows are gone: nothing is working on those.
pub fn list_bot_threads(conn: &Connection, bot_id: &str) -> Result<Vec<ThreadRow>, StoreError> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {THREAD_COLUMNS} FROM threads
         WHERE bot_id = ?1 AND deleted_at IS NULL
           AND state IN ('active', 'folded', 'resurfaced')
         ORDER BY updated_at DESC"
    ))?;
    let rows = stmt
        .query_map([bot_id], map_thread)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Every thread that still claims a worktree.
///
/// Archived and deleted rows are excluded on purpose: their trees have been
/// released, or should have been, and the boot sweep (#23) uses exactly this
/// set to decide which directories under the worktree root nobody owns.
pub fn list_worktree_threads(conn: &Connection) -> Result<Vec<ThreadRow>, StoreError> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {THREAD_COLUMNS} FROM threads
         WHERE worktree_path IS NOT NULL AND deleted_at IS NULL AND state <> 'archived'"
    ))?;
    let rows = stmt
        .query_map([], map_thread)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Record that the thread's worktree has been removed, or put back.
///
/// The path itself is chosen once, by the INSERT that creates the thread; this
/// only ever says whether the tree named there currently exists. A row that
/// still claimed a directory git had collected would send every later reader —
/// and the next boot sweep — after a tree that is gone, and a row that stayed
/// `NULL` after a restore would have the sweep collect a live one.
pub fn set_thread_worktree(
    conn: &Connection,
    id: &str,
    path: Option<&str>,
) -> Result<ThreadRow, StoreError> {
    let changed = conn.execute(
        "UPDATE threads SET worktree_path = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, path, now_utc()],
    )?;
    if changed == 0 {
        return Err(StoreError::NotFound(id.to_string()));
    }
    get_thread(conn, id)?.ok_or_else(|| StoreError::NotFound(id.to_string()))
}

/// Point a thread at the branch that actually holds its work.
///
/// The branch is chosen by the INSERT like the path is, and normally never
/// changes. The exception is the one archive discovers: the agent moved `HEAD`
/// inside the tree, so the save landed somewhere other than `jabot/<id>` and
/// the tree's own `HEAD` is about to be deleted with it (#23). A row still
/// naming the original branch would have a reopen restore a checkout without
/// the work in it, and nothing would say so.
pub fn set_thread_branch(
    conn: &Connection,
    id: &str,
    branch: &str,
) -> Result<ThreadRow, StoreError> {
    if branch.trim().is_empty() {
        return Err(StoreError::invalid("branch is required"));
    }
    let changed = conn.execute(
        "UPDATE threads SET branch = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, branch, now_utc()],
    )?;
    if changed == 0 {
        return Err(StoreError::NotFound(id.to_string()));
    }
    get_thread(conn, id)?.ok_or_else(|| StoreError::NotFound(id.to_string()))
}

/// Re-pin a thread's adapter command.
///
/// `runtime_json` is a snapshot of what resolved on this machine at
/// `thread/open` — a cache, not a preference — so the supervisor rewrites it
/// when the recorded command has gone and another candidate for the same
/// harness card is here. Persisted rather than resolved per prompt so
/// everything that reads the row (`thread/state`, `supervisor/status`, the next
/// boot) agrees about what actually spawns.
pub fn set_thread_runtime(
    conn: &Connection,
    id: &str,
    runtime_json: &str,
) -> Result<ThreadRow, StoreError> {
    validate_runtime_json(runtime_json)?;
    let changed = conn.execute(
        "UPDATE threads SET runtime_json = ?2, updated_at = ?3
         WHERE id = ?1 AND deleted_at IS NULL",
        params![id, runtime_json, now_utc()],
    )?;
    if changed == 0 {
        return Err(StoreError::NotFound(id.to_string()));
    }
    get_thread(conn, id)?.ok_or_else(|| StoreError::NotFound(id.to_string()))
}

pub fn set_thread_acp_session(
    conn: &Connection,
    id: &str,
    acp_session_id: &str,
) -> Result<ThreadRow, StoreError> {
    if acp_session_id.trim().is_empty() {
        return Err(StoreError::invalid("acp_session_id is required"));
    }
    let now = now_utc();
    let changed = conn.execute(
        "UPDATE threads SET acp_session_id = ?2, updated_at = ?3
         WHERE id = ?1 AND deleted_at IS NULL",
        params![id, acp_session_id, now],
    )?;
    if changed == 0 {
        return Err(StoreError::NotFound(id.into()));
    }
    get_thread(conn, id)?.ok_or_else(|| StoreError::NotFound(id.into()))
}

pub fn set_thread_state(conn: &Connection, id: &str, state: &str) -> Result<ThreadRow, StoreError> {
    match state {
        "active" | "folded" | "resurfaced" | "archived" => {}
        _ => return Err(StoreError::invalid(format!("invalid thread state {state}"))),
    }
    let now = now_utc();
    let folded_at = (state == "folded").then_some(now.clone());
    let resurfaced_at = (state == "resurfaced").then_some(now.clone());
    let archived_at = (state == "archived").then_some(now.clone());
    let changed = conn.execute(
        "UPDATE threads SET
            state = ?2,
            updated_at = ?3,
            folded_at = CASE WHEN ?2 = 'folded' THEN COALESCE(folded_at, ?4) ELSE folded_at END,
            resurfaced_at = CASE WHEN ?2 = 'resurfaced' THEN ?5 ELSE resurfaced_at END,
            archived_at = CASE WHEN ?2 = 'archived' THEN COALESCE(archived_at, ?6) ELSE archived_at END
         WHERE id = ?1 AND deleted_at IS NULL",
        params![id, state, now, folded_at, resurfaced_at, archived_at],
    )?;
    if changed == 0 {
        return Err(StoreError::NotFound(id.into()));
    }
    get_thread(conn, id)?.ok_or_else(|| StoreError::NotFound(id.into()))
}

pub fn insert_run(
    conn: &Connection,
    thread_id: &str,
    kind: &str,
    trigger_json: Option<&str>,
) -> Result<RunRow, StoreError> {
    match kind {
        "prompt" | "schedule" | "handoff" | "resume" => {}
        _ => return Err(StoreError::invalid(format!("invalid run kind {kind}"))),
    }
    let next_seq: i64 = conn.query_row(
        "SELECT COALESCE(MAX(seq), 0) + 1 FROM runs WHERE thread_id = ?1",
        [thread_id],
        |row| row.get(0),
    )?;
    let id = Uuid::new_v4().to_string();
    let now = now_utc();
    conn.execute(
        "INSERT INTO runs (id, thread_id, seq, kind, state, trigger_json, created_at)
         VALUES (?1, ?2, ?3, ?4, 'queued', ?5, ?6)",
        params![id, thread_id, next_seq, kind, trigger_json, now],
    )?;
    get_run(conn, &id)?.ok_or_else(|| StoreError::NotFound(id))
}

pub fn get_run(conn: &Connection, id: &str) -> Result<Option<RunRow>, StoreError> {
    conn.query_row(
        &format!("SELECT {RUN_COLUMNS} FROM runs WHERE id = ?1"),
        [id],
        map_run,
    )
    .optional()
    .map_err(Into::into)
}

pub fn set_run_state(
    conn: &Connection,
    id: &str,
    state: &str,
    error: Option<&str>,
) -> Result<RunRow, StoreError> {
    match state {
        "queued" | "running" | "succeeded" | "failed" | "cancelled" | "timed_out" | "lost"
        | "needs_you" => {}
        _ => return Err(StoreError::invalid(format!("invalid run state {state}"))),
    }
    let now = now_utc();
    let started_at = (state == "running").then_some(now.as_str());
    let ended_at = matches!(
        state,
        "succeeded" | "failed" | "cancelled" | "timed_out" | "lost" | "needs_you"
    )
    .then_some(now.as_str());
    // `needs_you` stamps `ended_at` because the run has stopped producing, but
    // it is a pause, not an end: answering the permission puts the run back in
    // `running`, and the stale end time has to go with it.
    let changed = conn.execute(
        "UPDATE runs SET
            state = ?2,
            error = ?3,
            started_at = CASE WHEN ?2 = 'running' THEN COALESCE(started_at, ?4) ELSE started_at END,
            ended_at = CASE WHEN ?2 IN ('queued', 'running') THEN NULL ELSE COALESCE(?5, ended_at) END
         WHERE id = ?1",
        params![id, state, error, started_at, ended_at],
    )?;
    if changed == 0 {
        return Err(StoreError::NotFound(id.into()));
    }
    get_run(conn, id)?.ok_or_else(|| StoreError::NotFound(id.into()))
}

pub fn append_transcript(
    conn: &Connection,
    thread_id: &str,
    acp_method: &str,
    payload_json: &str,
) -> Result<TranscriptEventRow, StoreError> {
    if acp_method.trim().is_empty() {
        return Err(StoreError::invalid("acp_method is required"));
    }
    serde_json::from_str::<serde_json::Value>(payload_json)?;
    let next_seq: i64 = conn.query_row(
        "SELECT COALESCE(MAX(seq), 0) + 1 FROM transcript_events WHERE thread_id = ?1",
        [thread_id],
        |row| row.get(0),
    )?;
    let now = now_utc();
    conn.execute(
        "INSERT INTO transcript_events (thread_id, seq, acp_method, payload_json, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![thread_id, next_seq, acp_method, payload_json, now],
    )?;
    Ok(TranscriptEventRow {
        thread_id: thread_id.into(),
        seq: next_seq,
        acp_method: acp_method.into(),
        payload_json: payload_json.into(),
        created_at: now,
    })
}

pub fn transcript_after(
    conn: &Connection,
    thread_id: &str,
    seq: i64,
) -> Result<Vec<TranscriptEventRow>, StoreError> {
    let mut stmt = conn.prepare(
        "SELECT thread_id, seq, acp_method, payload_json, created_at
         FROM transcript_events
         WHERE thread_id = ?1 AND seq > ?2
         ORDER BY seq",
    )?;
    let rows = stmt
        .query_map(params![thread_id, seq], map_transcript)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// The highest `seq` this thread has on disk, or 0 for a thread with no
/// transcript. Asked separately from [`transcript_after`] because a caller
/// that is already up to date reads no rows and still has to be told where the
/// log ends (#14).
pub fn transcript_head(conn: &Connection, thread_id: &str) -> Result<i64, StoreError> {
    let head = conn.query_row(
        "SELECT COALESCE(MAX(seq), 0) FROM transcript_events WHERE thread_id = ?1",
        [thread_id],
        |row| row.get(0),
    )?;
    Ok(head)
}

/// Toggle one emoji on a rendered item. The primary key is the uniqueness
/// rule: a second click on the same mark deletes the row rather than
/// inserting another.
pub fn toggle_reaction(
    conn: &Connection,
    thread_id: &str,
    item_id: &str,
    emoji: &str,
) -> Result<Vec<String>, StoreError> {
    validate_reaction_key(thread_id, item_id, emoji)?;
    if get_thread(conn, thread_id)?.is_none() {
        return Err(StoreError::NotFound(thread_id.into()));
    }
    let emoji = emoji.trim();
    let now = now_utc();
    let deleted = conn.execute(
        "DELETE FROM message_reactions
         WHERE thread_id = ?1 AND item_id = ?2 AND emoji = ?3",
        params![thread_id, item_id, emoji],
    )?;
    if deleted == 0 {
        conn.execute(
            "INSERT INTO message_reactions (thread_id, item_id, emoji, created_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![thread_id, item_id, emoji, now],
        )?;
    }
    list_item_reactions(conn, thread_id, item_id)
}

pub fn list_thread_reactions(
    conn: &Connection,
    thread_id: &str,
) -> Result<Vec<MessageReactionRow>, StoreError> {
    let mut stmt = conn.prepare(
        "SELECT thread_id, item_id, emoji, created_at
         FROM message_reactions
         WHERE thread_id = ?1
         ORDER BY created_at, emoji",
    )?;
    let rows = stmt
        .query_map([thread_id], |row| {
            Ok(MessageReactionRow {
                thread_id: row.get(0)?,
                item_id: row.get(1)?,
                emoji: row.get(2)?,
                created_at: row.get(3)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn list_item_reactions(
    conn: &Connection,
    thread_id: &str,
    item_id: &str,
) -> Result<Vec<String>, StoreError> {
    let mut stmt = conn.prepare(
        "SELECT emoji FROM message_reactions
         WHERE thread_id = ?1 AND item_id = ?2
         ORDER BY created_at, emoji",
    )?;
    let rows = stmt
        .query_map(params![thread_id, item_id], |row| row.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn validate_reaction_key(thread_id: &str, item_id: &str, emoji: &str) -> Result<(), StoreError> {
    if thread_id.trim().is_empty() {
        return Err(StoreError::invalid("threadId is required"));
    }
    if item_id.trim().is_empty() || item_id.len() > 64 {
        return Err(StoreError::invalid("itemId is required"));
    }
    let trimmed = emoji.trim();
    if trimmed.is_empty() {
        return Err(StoreError::invalid("emoji is required"));
    }
    if trimmed.chars().count() > 16 {
        return Err(StoreError::invalid("emoji is too long"));
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err(StoreError::invalid(
            "emoji cannot contain control characters",
        ));
    }
    Ok(())
}

pub fn insert_inbox_event(
    conn: &Connection,
    thread_id: &str,
    run_id: Option<&str>,
    kind: &str,
    title: &str,
    summary: &str,
    payload_json: Option<&str>,
) -> Result<InboxEventRow, StoreError> {
    match kind {
        // `pr` (#28) is a card about a pull request rather than about a run.
        // It is its own kind because the run kinds would each say something
        // untrue: `failed` claims the turn failed, `needs_you` claims an agent
        // is blocked on the human. Neither is what "checks went red an hour
        // after the session finished" is.
        "folded" | "done" | "failed" | "needs_you" | "judgment_call" | "permission" | "lost"
        | "stuck" | "pr" => {}
        _ => return Err(StoreError::invalid(format!("invalid inbox kind {kind}"))),
    }
    if title.trim().is_empty() {
        return Err(StoreError::invalid("inbox title is required"));
    }
    let id = Uuid::new_v4().to_string();
    let now = now_utc();
    conn.execute(
        "INSERT INTO inbox_events (
            id, thread_id, run_id, kind, title, summary, payload_json, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            id,
            thread_id,
            run_id,
            kind,
            title,
            summary,
            payload_json,
            now
        ],
    )?;
    conn.query_row(
        &format!("SELECT {INBOX_COLUMNS} FROM inbox_events WHERE id = ?1"),
        [&id],
        map_inbox_event,
    )
    .map_err(Into::into)
}

/// Move a thread between overlay states, refusing to move one that is not
/// where the caller thought it was.
///
/// The `from` guard is in the WHERE clause rather than a read-then-write so a
/// stale caller loses the race instead of silently clobbering a state another
/// path already advanced. Legality of the pair itself is decided one layer up,
/// in `host::lifecycle::state` — this only enforces that the move applies to
/// the row it was computed from.
pub fn transition_thread(
    conn: &Connection,
    id: &str,
    from: &str,
    to: &str,
    reason: Option<&str>,
) -> Result<ThreadRow, StoreError> {
    let now = now_utc();
    let changed = conn.execute(
        "UPDATE threads SET
            state = ?3,
            resurfaced_reason = CASE WHEN ?3 = 'resurfaced' THEN ?4 ELSE NULL END,
            updated_at = ?5,
            folded_at = CASE WHEN ?3 = 'folded' THEN ?5 ELSE folded_at END,
            resurfaced_at = CASE WHEN ?3 = 'resurfaced' THEN ?5 ELSE resurfaced_at END,
            archived_at = CASE WHEN ?3 = 'archived' THEN ?5 ELSE archived_at END
         WHERE id = ?1 AND state = ?2 AND deleted_at IS NULL",
        params![id, from, to, reason, now],
    )?;
    if changed == 0 {
        return Err(StoreError::NotFound(id.into()));
    }
    get_thread(conn, id)?.ok_or_else(|| StoreError::NotFound(id.into()))
}

/// Delete is a tombstone: the row stays so a late adapter event has something
/// to land on, and every read filters on `deleted_at IS NULL`.
pub fn tombstone_thread(conn: &Connection, id: &str) -> Result<ThreadRow, StoreError> {
    let now = now_utc();
    let changed = conn.execute(
        "UPDATE threads SET deleted_at = ?2, updated_at = ?2
         WHERE id = ?1 AND deleted_at IS NULL",
        params![id, now],
    )?;
    if changed == 0 {
        return Err(StoreError::NotFound(id.into()));
    }
    get_thread(conn, id)?.ok_or_else(|| StoreError::NotFound(id.into()))
}

pub fn set_thread_fold_policy(
    conn: &Connection,
    id: &str,
    fold_policy: &str,
) -> Result<ThreadRow, StoreError> {
    match fold_policy {
        "default" | "wait_for_inbox" => {}
        _ => {
            return Err(StoreError::invalid(format!(
                "invalid fold policy {fold_policy}"
            )))
        }
    }
    let changed = conn.execute(
        "UPDATE threads SET fold_policy = ?2, updated_at = ?3
         WHERE id = ?1 AND deleted_at IS NULL",
        params![id, fold_policy, now_utc()],
    )?;
    if changed == 0 {
        return Err(StoreError::NotFound(id.into()));
    }
    get_thread(conn, id)?.ok_or_else(|| StoreError::NotFound(id.into()))
}

/// Record how the last turn ended. `last_stop_reason` is what the resurface
/// classifier read; keeping the raw string means a custom `_reason` from an
/// adapter we do not know about is still visible to a human.
pub fn set_thread_stop(
    conn: &Connection,
    id: &str,
    stop_reason: Option<&str>,
    error: Option<&str>,
) -> Result<(), StoreError> {
    conn.execute(
        "UPDATE threads SET last_stop_reason = ?2, last_error = ?3, updated_at = ?4
         WHERE id = ?1 AND deleted_at IS NULL",
        params![id, stop_reason, error, now_utc()],
    )?;
    Ok(())
}

pub fn set_run_acp_session(
    conn: &Connection,
    id: &str,
    acp_session_id: &str,
) -> Result<(), StoreError> {
    conn.execute(
        "UPDATE runs SET acp_session_id = ?2 WHERE id = ?1",
        params![id, acp_session_id],
    )?;
    Ok(())
}

/// Runs newest first — the Inbox and the thread header both want the latest.
pub fn list_runs(conn: &Connection, thread_id: &str) -> Result<Vec<RunRow>, StoreError> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {RUN_COLUMNS} FROM runs WHERE thread_id = ?1 ORDER BY seq DESC"
    ))?;
    let rows = stmt
        .query_map([thread_id], map_run)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn latest_run(conn: &Connection, thread_id: &str) -> Result<Option<RunRow>, StoreError> {
    conn.query_row(
        &format!("SELECT {RUN_COLUMNS} FROM runs WHERE thread_id = ?1 ORDER BY seq DESC LIMIT 1"),
        [thread_id],
        map_run,
    )
    .optional()
    .map_err(Into::into)
}

/// Every run a stopped host left open, newest run first within each thread.
///
/// The boot pass (#21) reads exactly this: nothing else can tell a fresh
/// process that work was in flight when the last one went away, because the
/// process axis is deliberately not persisted (#5). Tombstoned threads are
/// excluded — their runs went with them.
pub fn list_open_runs(conn: &Connection) -> Result<Vec<RunRow>, StoreError> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {RUN_COLUMNS} FROM runs
         WHERE state IN ('queued', 'running', 'needs_you')
           AND thread_id IN (SELECT id FROM threads WHERE deleted_at IS NULL)
         ORDER BY thread_id, seq DESC"
    ))?;
    let rows = stmt
        .query_map([], map_run)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Rewrite the summary of the newest undismissed card of `kind` on a thread,
/// and make it unread again. `false` when there is no such card.
///
/// This exists for one case and should not grow others: a thread that was
/// already resurfaced `needs_you` before the host stopped still has a card
/// describing a permission request whose process no longer exists. The
/// transition to `resurfaced` is a no-op the second time, so a boot pass that
/// could only insert would either say nothing or stack a duplicate card for
/// the same unanswered question. Restating the row is the only option that
/// leaves the Inbox with one true card.
pub fn restate_inbox_event(
    conn: &Connection,
    thread_id: &str,
    kind: &str,
    summary: &str,
) -> Result<bool, StoreError> {
    let changed = conn.execute(
        "UPDATE inbox_events
            SET summary = ?3, read_at = NULL
          WHERE id = (
            SELECT id FROM inbox_events
             WHERE thread_id = ?1 AND kind = ?2 AND dismissed_at IS NULL
             ORDER BY created_at DESC, rowid DESC
             LIMIT 1
          )",
        params![thread_id, kind, summary],
    )?;
    Ok(changed > 0)
}

/// The Inbox is a projection of these rows (#5), newest first. Deleted threads
/// take their cards with them.
pub fn list_inbox_events(
    conn: &Connection,
    limit: i64,
    include_dismissed: bool,
) -> Result<Vec<InboxEventRow>, StoreError> {
    let dismissed_filter = if include_dismissed {
        ""
    } else {
        "AND dismissed_at IS NULL"
    };
    let mut stmt = conn.prepare(&format!(
        "SELECT {INBOX_COLUMNS} FROM inbox_events
         WHERE thread_id IN (SELECT id FROM threads WHERE deleted_at IS NULL)
           {dismissed_filter}
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?1"
    ))?;
    let rows = stmt
        .query_map([limit], map_inbox_event)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Badge count. `thread_id` narrows it to one row's dot; `None` is the Inbox
/// nav badge.
///
/// Only threads the Inbox still shows can badge it. `resurface.md` defines the
/// nav badge as resurfaced-and-unread, and `state-machine.md` hides `archived`
/// from both the sidebar and the Inbox — a badge for a thread the user has
/// archived points at a row that is not there any more, and nothing in the UI
/// could ever clear it.
///
/// A `pr` card (#28) is the one exception, and it is an exception because it is
/// not a claim about the thread at all: "checks went red" is about a pull
/// request that is still open on GitHub, and the session that opened it is
/// *expected* to be finished and archived by then. Gating it on the overlay
/// would mean the only cards this kind ever produces are cards nobody is told
/// about. Deleted threads still take theirs with them.
pub fn count_unread_inbox(conn: &Connection, thread_id: Option<&str>) -> Result<i64, StoreError> {
    conn.query_row(
        "SELECT COUNT(*) FROM inbox_events
         WHERE read_at IS NULL AND dismissed_at IS NULL
           AND (?1 IS NULL OR thread_id = ?1)
           AND thread_id IN (
                SELECT id FROM threads
                WHERE deleted_at IS NULL
                  AND (state IN ('folded', 'resurfaced') OR inbox_events.kind = 'pr')
           )",
        [thread_id],
        |row| row.get(0),
    )
    .map_err(Into::into)
}

/// The same count, per bot: what the red dot on a crew blob means.
///
/// The predicate is [`count_unread_inbox`]'s, character for character, and
/// that is the point rather than an accident. A dot on Writer's face and the
/// number in the sidebar are two readings of one fact, so they have to agree
/// about which cards count — including the `pr` exception, whose whole reason
/// is that it is a claim about a pull request rather than about the thread.
///
/// Grouped on `threads.bot_id` and not on the derived `bot-<botId>` id.
/// `standing.rs` steps over tombstones with `MAX_GENERATIONS`, so one bot can
/// own several generations of standing thread and only the column is stable
/// across them. Bots with nothing waiting are simply absent from the map,
/// which is what the caller wants to write as a zero.
pub fn count_unread_inbox_by_bot(conn: &Connection) -> Result<HashMap<String, i64>, StoreError> {
    let mut stmt = conn.prepare(
        "SELECT threads.bot_id, COUNT(*) FROM inbox_events
         JOIN threads ON threads.id = inbox_events.thread_id
         WHERE inbox_events.read_at IS NULL AND inbox_events.dismissed_at IS NULL
           AND threads.bot_id IS NOT NULL
           AND threads.deleted_at IS NULL
           AND (threads.state IN ('folded', 'resurfaced') OR inbox_events.kind = 'pr')
         GROUP BY threads.bot_id",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
    })?;
    let mut counts = HashMap::new();
    for row in rows {
        let (bot_id, count) = row?;
        counts.insert(bot_id, count);
    }
    Ok(counts)
}

/// The last thing said in a thread, as one line (`transcript/preview.rs`).
///
/// Deliberately does not touch `updated_at`. That column is the thread's
/// place in the sidebar and the tie-break in [`bot_previews`]; a preview is a
/// re-reading of events the thread has already recorded, not a new one, and a
/// chunk that reordered the list would make a folder's rows dance while an
/// agent talks.
pub fn set_thread_preview(
    conn: &Connection,
    thread_id: &str,
    preview: &str,
) -> Result<(), StoreError> {
    conn.execute(
        "UPDATE threads SET preview = ?2 WHERE id = ?1",
        params![thread_id, preview],
    )?;
    Ok(())
}

/// Each bot's standing-thread preview: the second line of a sidebar chat row.
///
/// **`folder_id IS NULL` is what makes this the standing thread**, and it is a
/// fact about the product rather than a trick with ids. Decision #6 splits the
/// crew in two: a folder thread belongs to a checkout and is listed under that
/// folder, while a bot's one standing conversation has no folder at all
/// (`crew/standing.rs` passes `folder_id: None`). Clicking a face opens the
/// standing thread, so the row's preview has to be that thread's — quoting a
/// code session the bot happens to own would preview a conversation the row
/// does not open.
///
/// Grouped on `threads.bot_id` for [`count_unread_inbox_by_bot`]'s reason: a
/// bot that has had a standing thread deleted owns several generations of one,
/// and only the column is stable across them. `updated_at DESC` picks the live
/// one; bots with nothing said yet are simply absent.
pub fn bot_previews(conn: &Connection) -> Result<HashMap<String, String>, StoreError> {
    let mut stmt = conn.prepare(
        "SELECT bot_id, preview FROM threads
         WHERE bot_id IS NOT NULL
           AND folder_id IS NULL
           AND deleted_at IS NULL
           AND preview IS NOT NULL AND preview <> ''
         ORDER BY updated_at DESC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut previews: HashMap<String, String> = HashMap::new();
    for row in rows {
        let (bot_id, preview) = row?;
        previews.entry(bot_id).or_insert(preview);
    }
    Ok(previews)
}

/// An event the host answered on the user's behalf is recorded but never
/// badged — it is an away-log entry, not something the human still owes.
/// Returns the actual affected row count (`1` when newly marked read, `0` when
/// missing or already read).
pub fn mark_inbox_event_read(conn: &Connection, id: &str) -> Result<usize, StoreError> {
    let changed = conn.execute(
        "UPDATE inbox_events SET read_at = ?2 WHERE id = ?1 AND read_at IS NULL",
        params![id, now_utc()],
    )?;
    Ok(changed)
}

/// Mark this thread's newest undismissed card of one kind read.
///
/// Narrower than [`mark_inbox_read`] on purpose. Opening a thread clears
/// everything it has waiting, because the user is now looking at all of it.
/// Answering one question clears exactly that question — anything else the
/// thread has surfaced is still owed, and sweeping it away because a
/// permission happened to be answered would lose cards nobody read.
///
/// Newest-first with the same tie-break as `restate_inbox_event`, so a thread
/// that asked twice clears the ask that is actually on screen.
pub fn mark_inbox_kind_read(
    conn: &Connection,
    thread_id: &str,
    kind: &str,
) -> Result<bool, StoreError> {
    let changed = conn.execute(
        "UPDATE inbox_events
            SET read_at = ?3
          WHERE id = (
            SELECT id FROM inbox_events
             WHERE thread_id = ?1 AND kind = ?2
               AND dismissed_at IS NULL AND read_at IS NULL
             ORDER BY created_at DESC, rowid DESC
             LIMIT 1
          )",
        params![thread_id, kind, now_utc()],
    )?;
    Ok(changed > 0)
}

/// Opening the thread is what clears its badge (`resurface.md`, Badge).
pub fn mark_inbox_read(conn: &Connection, thread_id: &str) -> Result<usize, StoreError> {
    let changed = conn.execute(
        "UPDATE inbox_events SET read_at = ?2 WHERE thread_id = ?1 AND read_at IS NULL",
        params![thread_id, now_utc()],
    )?;
    Ok(changed)
}

/// Give a thread a new title (JAB-003).
///
/// Trimmed, non-empty, and capped at [`THREAD_TITLE_MAX`] characters. A
/// tombstoned thread is gone as far as every reader is concerned, so it is
/// `NotFound` here too rather than a title nobody can see.
///
/// Deliberately leaves `updated_at` alone, for `set_thread_preview`'s reason:
/// that column is the row's place in the sidebar, and renaming a thread is
/// not news about its work — the row should not jump to the top for it.
pub fn rename_thread(conn: &Connection, id: &str, title: &str) -> Result<ThreadRow, StoreError> {
    let title = title.trim();
    if title.is_empty() {
        return Err(StoreError::invalid("thread title must not be empty"));
    }
    if title.chars().count() > THREAD_TITLE_MAX {
        return Err(StoreError::invalid(format!(
            "thread title must be at most {THREAD_TITLE_MAX} characters"
        )));
    }
    let changed = conn.execute(
        "UPDATE threads SET title = ?2 WHERE id = ?1 AND deleted_at IS NULL",
        params![id, title],
    )?;
    if changed == 0 {
        return Err(StoreError::NotFound(id.to_string()));
    }
    get_thread(conn, id)?.ok_or_else(|| StoreError::NotFound(id.to_string()))
}

/// Which thread a Notification Center id is about, or `None` when the host
/// cannot tell (JAB-002, JAB-007).
///
/// The renderer names the ids a row answers to, but a grouped row — one pull
/// request with cards on two threads, say — answers to ids from more than one
/// thread. Read scoping is only as good as this lookup, so it reads the owner
/// from the row that minted each id rather than trusting the caller:
///
/// - an `inbox_events` id is owned by its `thread_id`;
/// - a permission/question/plan request id by `permission_requests.thread_id`;
/// - `schedule:<scheduleId>:<fireId>` by the fire's thread, falling back to the
///   schedule's last thread for a fire that never reached one;
/// - `pr:<prId>` by `thread_prs.thread_id`.
///
/// Anything else has no owner the host can prove, so it is never cleared by a
/// scoped read.
pub fn notification_owner_thread(
    conn: &Connection,
    id: &str,
) -> Result<Option<String>, StoreError> {
    let id = id.trim();
    if let Some(thread) = conn
        .query_row(
            "SELECT thread_id FROM inbox_events WHERE id = ?1",
            [id],
            |row| row.get::<_, String>(0),
        )
        .optional()?
    {
        return Ok(Some(thread));
    }
    if let Some(thread) = conn
        .query_row(
            "SELECT thread_id FROM permission_requests WHERE id = ?1",
            [id],
            |row| row.get::<_, String>(0),
        )
        .optional()?
    {
        return Ok(Some(thread));
    }
    if let Some((schedule_id, fire_id)) = id
        .strip_prefix("schedule:")
        .and_then(|rest| rest.rsplit_once(':'))
    {
        let thread = conn
            .query_row(
                "SELECT COALESCE(schedule_fires.thread_id, schedules.last_thread_id)
                   FROM schedule_fires
                   JOIN schedules ON schedules.id = schedule_fires.schedule_id
                  WHERE schedule_fires.id = ?1 AND schedule_fires.schedule_id = ?2",
                params![fire_id, schedule_id],
                |row| row.get::<_, Option<String>>(0),
            )
            .optional()?
            .flatten();
        return Ok(thread);
    }
    if let Some(pr_id) = id.strip_prefix("pr:") {
        let thread = conn
            .query_row(
                "SELECT thread_id FROM thread_prs WHERE id = ?1",
                [pr_id],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        return Ok(thread);
    }
    Ok(None)
}

/// The bot a live thread belongs to, if any. Tombstoned threads own nothing.
fn live_thread_bot(conn: &Connection, thread_id: &str) -> Result<Option<String>, StoreError> {
    Ok(conn
        .query_row(
            "SELECT bot_id FROM threads WHERE id = ?1 AND deleted_at IS NULL",
            [thread_id],
            |row| row.get::<_, Option<String>>(0),
        )
        .optional()?
        .flatten())
}

/// Whether `schedule:<scheduleId>:<fireId>` names a fire that really exists
/// on a schedule this bot runs — the one owner a fire has before it lands on
/// a thread. Only consulted when [`notification_owner_thread`] found no thread
/// owner at all; a fire that *does* resolve to a thread is judged by that
/// thread's bot, never overridden by the schedule's.
fn schedule_fire_owned_by_bot(
    conn: &Connection,
    id: &str,
    bot_id: &str,
) -> Result<bool, StoreError> {
    let Some((schedule_id, fire_id)) = id
        .trim()
        .strip_prefix("schedule:")
        .and_then(|rest| rest.rsplit_once(':'))
    else {
        return Ok(false);
    };
    Ok(conn.query_row(
        "SELECT EXISTS(
             SELECT 1 FROM schedule_fires
               JOIN schedules ON schedules.id = schedule_fires.schedule_id
              WHERE schedule_fires.id = ?1
                AND schedule_fires.schedule_id = ?2
                AND schedules.bot_id = ?3
         )",
        params![fire_id, schedule_id, bot_id],
        |row| row.get(0),
    )?)
}

/// Clear one thread's Inbox cards and the Notification Center ids that belong
/// to it, in one transaction (JAB-002).
///
/// `requested` is what the renderer named — the synthesized rows (a schedule
/// fire, a pull request) that the bell counts but `inbox_events` does not
/// hold, plus whatever card ids a grouped row carries. **Each one is checked
/// against its real owner inside the transaction** and skipped unless that is
/// this thread, so a grouped row that also carries another thread's card can
/// never clear that other thread. `open_asks` are request ids the caller has
/// already proved belong to this thread (live asks that may exist only in
/// memory); they are marked as given.
pub fn mark_thread_read(
    conn: &Connection,
    thread_id: &str,
    requested: &[&str],
    open_asks: &[&str],
) -> Result<usize, StoreError> {
    let tx = conn.unchecked_transaction()?;
    let mut updated = tx.execute(
        "UPDATE inbox_events SET read_at = ?2
          WHERE thread_id = ?1 AND read_at IS NULL AND dismissed_at IS NULL",
        params![thread_id, now_utc()],
    )?;
    // Pre-proved asks first: a live ask may exist only in memory, so the
    // SQLite owner check below would refuse it. Only an id that has actually
    // been accepted goes into `seen`, so the renderer naming the same ask
    // never makes it skip the pass that would have cleared it.
    let mut seen = std::collections::BTreeSet::new();
    for id in open_asks {
        let id = id.trim();
        if !id.is_empty() && seen.insert(id) {
            updated += mark_notification_read(&tx, id)?;
        }
    }
    for id in requested {
        let id = id.trim();
        if id.is_empty() || seen.contains(id) {
            continue;
        }
        if notification_owner_thread(&tx, id)?.as_deref() == Some(thread_id) {
            seen.insert(id);
            updated += mark_notification_read(&tx, id)?;
        }
    }
    tx.commit()?;
    Ok(updated)
}

/// Clear every Inbox card on every thread a bot owns — its standing thread
/// and any code thread it started — plus the Notification Center ids that
/// belong to those threads, in one transaction (JAB-007: "Mark all bot
/// threads as read").
///
/// Keyed on `threads.bot_id` for [`count_unread_inbox_by_bot`]'s reason: one
/// bot can own several generations of standing thread, and only the column is
/// stable across them. Tombstoned threads are skipped because no reader can
/// see their cards anyway. `requested` ids are owner-checked exactly as in
/// [`mark_thread_read`], against the bot instead of one thread; `open_asks`
/// are pre-proved.
pub fn mark_bot_read(
    conn: &Connection,
    bot_id: &str,
    requested: &[&str],
    open_asks: &[&str],
) -> Result<usize, StoreError> {
    let tx = conn.unchecked_transaction()?;
    let mut updated = tx.execute(
        "UPDATE inbox_events SET read_at = ?2
          WHERE read_at IS NULL AND dismissed_at IS NULL
            AND thread_id IN (
                SELECT id FROM threads WHERE bot_id = ?1 AND deleted_at IS NULL
            )",
        params![bot_id, now_utc()],
    )?;
    // Pre-proved asks first, for the reason given in [`mark_thread_read`].
    let mut seen = std::collections::BTreeSet::new();
    for id in open_asks {
        let id = id.trim();
        if !id.is_empty() && seen.insert(id) {
            updated += mark_notification_read(&tx, id)?;
        }
    }
    for id in requested {
        let id = id.trim();
        if id.is_empty() || seen.contains(id) {
            continue;
        }
        // A thread owner, when there is one, decides — even for a schedule
        // fire. The schedule is only asked about a fire that exists and has
        // landed on no thread yet.
        let owned = match notification_owner_thread(&tx, id)? {
            Some(thread) => live_thread_bot(&tx, &thread)?.as_deref() == Some(bot_id),
            None => schedule_fire_owned_by_bot(&tx, id, bot_id)?,
        };
        if owned {
            seen.insert(id);
            updated += mark_notification_read(&tx, id)?;
        }
    }
    tx.commit()?;
    Ok(updated)
}

/// Every unread, undismissed card on a live thread, newest first, with no
/// page limit (JAB-002).
///
/// `inbox/list` answers a page of history; a thread whose only unread card is
/// older than that page would lose its dot and its Mark as read. Unread cards
/// are what the user still owes, so they are always returned whole.
pub fn list_unread_inbox_events(conn: &Connection) -> Result<Vec<InboxEventRow>, StoreError> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {INBOX_COLUMNS} FROM inbox_events
         WHERE thread_id IN (SELECT id FROM threads WHERE deleted_at IS NULL)
           AND read_at IS NULL AND dismissed_at IS NULL
         ORDER BY created_at DESC, rowid DESC"
    ))?;
    let rows = stmt
        .query_map([], map_inbox_event)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Which bot owns each live thread — every one, not only the threads a page
/// of cards happens to mention (JAB-007). A standing thread has no folder, so
/// the sidebar's folder list never carries its owner; this does.
pub fn thread_bot_owners(conn: &Connection) -> Result<HashMap<String, String>, StoreError> {
    let mut stmt = conn.prepare(
        "SELECT id, bot_id FROM threads WHERE bot_id IS NOT NULL AND deleted_at IS NULL",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut owners = HashMap::new();
    for row in rows {
        let (thread, bot) = row?;
        owners.insert(thread, bot);
    }
    Ok(owners)
}

/// The distinct threads with unread cards, per bot (JAB-007's `(N)`).
///
/// [`count_unread_inbox_by_bot`] counts cards; a menu that says "mark all bot
/// threads as read" is counting threads, and two cards on one thread are one
/// thread. Same predicate as the card count, so the two never disagree about
/// *whether* a bot has something waiting.
pub fn unread_threads_by_bot(
    conn: &Connection,
) -> Result<HashMap<String, std::collections::BTreeSet<String>>, StoreError> {
    let mut stmt = conn.prepare(
        "SELECT DISTINCT threads.bot_id, threads.id FROM inbox_events
         JOIN threads ON threads.id = inbox_events.thread_id
         WHERE inbox_events.read_at IS NULL AND inbox_events.dismissed_at IS NULL
           AND threads.bot_id IS NOT NULL
           AND threads.deleted_at IS NULL
           AND (threads.state IN ('folded', 'resurfaced') OR inbox_events.kind = 'pr')",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut out: HashMap<String, std::collections::BTreeSet<String>> = HashMap::new();
    for row in rows {
        let (bot, thread) = row?;
        out.entry(bot).or_default().insert(thread);
    }
    Ok(out)
}

/// Mark every unread, undismissed Inbox event read (JAB-012 "Mark all read").
pub fn mark_all_inbox_read(conn: &Connection) -> Result<usize, StoreError> {
    let changed = conn.execute(
        "UPDATE inbox_events SET read_at = ?1 WHERE read_at IS NULL AND dismissed_at IS NULL",
        params![now_utc()],
    )?;
    Ok(changed)
}

/// Persist read state for any stable Notification Center item ID (JAB-012).
///
/// If the ID matches a row in `inbox_events`, that row's `read_at` is updated
/// (returning `0` when already read so no duplicate marker is written).
/// Otherwise — for synthesized schedule fires, pull request items, or live
/// pending permission/interaction asks — the ID is recorded in
/// `notification_reads` with `ON CONFLICT DO NOTHING`.
pub fn mark_notification_read(conn: &Connection, id: &str) -> Result<usize, StoreError> {
    let trimmed = id.trim();
    if trimmed.is_empty() {
        return Err(StoreError::invalid("notificationId must not be empty"));
    }
    let exists_in_inbox: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM inbox_events WHERE id = ?1)",
        [trimmed],
        |row| row.get(0),
    )?;
    if exists_in_inbox {
        return mark_inbox_event_read(conn, trimmed);
    }
    let changed = conn.execute(
        "INSERT INTO notification_reads (notification_id, read_at)
         VALUES (?1, ?2)
         ON CONFLICT(notification_id) DO NOTHING",
        params![trimmed, now_utc()],
    )?;
    Ok(changed)
}

/// Every non-`inbox_events` notification ID the user has marked read (JAB-012).
pub fn list_notification_reads(conn: &Connection) -> Result<Vec<String>, StoreError> {
    let mut stmt = conn.prepare(
        "SELECT notification_id FROM notification_reads ORDER BY read_at DESC, notification_id ASC",
    )?;
    let rows = stmt
        .query_map([], |row| row.get(0))?
        .collect::<Result<Vec<String>, _>>()?;
    Ok(rows)
}

/// Apply a bulk `inbox/markRead` batch atomically in a single SQLite
/// transaction (JAB-012).
///
/// Validates every supplied ID before opening the transaction so a rejected
/// batch writes zero rows, and commits all updates together so a mid-batch
/// SQLite failure rolls back the entire batch.
pub fn mark_inbox_reads_batch(
    conn: &Connection,
    mark_all: bool,
    notification_ids: &[&str],
    event_id: Option<&str>,
) -> Result<usize, StoreError> {
    let mut validated_notifs = Vec::with_capacity(notification_ids.len());
    for id in notification_ids {
        let trimmed = id.trim();
        if trimmed.is_empty() {
            return Err(StoreError::invalid(
                "notificationIds must not contain empty values",
            ));
        }
        validated_notifs.push(trimmed);
    }
    let validated_event = match event_id {
        Some(id) => {
            let trimmed = id.trim();
            if trimmed.is_empty() {
                return Err(StoreError::invalid("eventId must not be empty"));
            }
            Some(trimmed)
        }
        None => None,
    };

    let tx = conn.unchecked_transaction()?;
    let mut updated = 0usize;
    if mark_all {
        updated += mark_all_inbox_read(&tx)?;
    }
    for id in validated_notifs {
        updated += mark_notification_read(&tx, id)?;
    }
    if !mark_all {
        if let Some(id) = validated_event {
            updated += mark_inbox_event_read(&tx, id)?;
        }
    }
    tx.commit()?;
    Ok(updated)
}

/// One receipt per thread; a re-spawn overwrites it because the live session is
/// the only one a resume can attach to.
#[allow(clippy::too_many_arguments)]
pub fn upsert_session_receipt(
    conn: &Connection,
    thread_id: &str,
    acp_session_id: &str,
    native_session_ref: Option<&str>,
    harness_id: &str,
    model: Option<&str>,
    cwd: &str,
    tools_json: &str,
    permission_mode: &str,
    fingerprint: &str,
) -> Result<SessionReceiptRow, StoreError> {
    if acp_session_id.trim().is_empty() {
        return Err(StoreError::invalid("receipt acp_session_id is required"));
    }
    serde_json::from_str::<serde_json::Value>(tools_json)?;
    let now = now_utc();
    conn.execute(
        "INSERT INTO session_receipts (
            thread_id, acp_session_id, native_session_ref, harness_id, model, cwd,
            tools_json, permission_mode, fingerprint, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)
         ON CONFLICT(thread_id) DO UPDATE SET
            acp_session_id = excluded.acp_session_id,
            native_session_ref = excluded.native_session_ref,
            harness_id = excluded.harness_id,
            model = excluded.model,
            cwd = excluded.cwd,
            tools_json = excluded.tools_json,
            permission_mode = excluded.permission_mode,
            fingerprint = excluded.fingerprint,
            updated_at = excluded.updated_at",
        params![
            thread_id,
            acp_session_id,
            native_session_ref,
            harness_id,
            model,
            cwd,
            tools_json,
            permission_mode,
            fingerprint,
            now
        ],
    )?;
    record_thread_harness(conn, thread_id, harness_id)?;
    get_session_receipt(conn, thread_id)?.ok_or_else(|| StoreError::NotFound(thread_id.into()))
}

pub fn get_session_receipt(
    conn: &Connection,
    thread_id: &str,
) -> Result<Option<SessionReceiptRow>, StoreError> {
    conn.query_row(
        &format!("SELECT {RECEIPT_COLUMNS} FROM session_receipts WHERE thread_id = ?1"),
        [thread_id],
        map_receipt,
    )
    .optional()
    .map_err(Into::into)
}

/// The resurface write: overlay state and Inbox card, or neither.
///
/// Both rows land in one transaction so a client can never be told a thread
/// came back without the card that says why still being on disk — and so a
/// failure part-way through does not leave a resurfaced thread with no Inbox
/// row to open. The notification is emitted by the caller, strictly after this
/// returns `Ok` (#15, persist-then-notify).
///
/// The card the user has not read yet is the Inbox twin of the one live
/// notification `resurface.md` allows per thread, so a resurface **replaces**
/// it rather than stacking beside it: a thread that went quiet and then
/// finished shows one Done row, not a stale "has gone quiet" next to its own
/// answer. Read cards are history from an earlier visit to the Inbox and stay.
#[allow(clippy::too_many_arguments)]
pub fn resurface_thread(
    conn: &Connection,
    id: &str,
    from: &str,
    reason: &str,
    kind: &str,
    title: &str,
    summary: &str,
    payload_json: Option<&str>,
    run_id: Option<&str>,
) -> Result<(ThreadRow, InboxEventRow), StoreError> {
    let tx = conn.unchecked_transaction()?;
    let now = now_utc();
    let changed = tx.execute(
        "UPDATE threads SET
            state = 'resurfaced',
            resurfaced_reason = ?3,
            resurfaced_at = ?4,
            updated_at = ?4
         WHERE id = ?1 AND state = ?2 AND deleted_at IS NULL",
        params![id, from, reason, now],
    )?;
    if changed == 0 {
        return Err(StoreError::NotFound(id.into()));
    }
    tx.execute(
        "UPDATE inbox_events SET dismissed_at = ?2
         WHERE thread_id = ?1
           AND read_at IS NULL AND dismissed_at IS NULL
           AND kind IN ('done', 'failed', 'stuck', 'needs_you')",
        params![id, now],
    )?;
    let event = insert_inbox_event(&tx, id, run_id, kind, title, summary, payload_json)?;
    let row = get_thread(&tx, id)?.ok_or_else(|| StoreError::NotFound(id.into()))?;
    tx.commit()?;
    Ok((row, event))
}
