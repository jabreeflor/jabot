//! Folders, harnesses, and crew rows.

use std::collections::BTreeMap;

use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use uuid::Uuid;

use super::error::StoreError;
use super::models::{BotPatch, BotRow, FolderPatch, FolderRow, HarnessRow, NewBot, NewFolder};
use super::{env_key_looks_secret, map_bot, map_folder, map_harness, now_utc};

/// Column order for [`map_folder`], in one place so a new column lands in every
/// read at once (same reason `overlay.rs` keeps `THREAD_COLUMNS`).
const FOLDER_COLUMNS: &str = "id, name, path, sort_order, created_at, updated_at, repo_root, \
     origin_url, forge_host, repo_owner, repo_name, default_branch, setup_command, \
     files_to_copy_json";

/// Column order for [`map_bot`], for the same reason `FOLDER_COLUMNS` exists:
/// three reads of one table that have to stay in step.
const BOT_COLUMNS: &str = "id, name, color, instructions, tools_json, harness_id, is_chief, \
     template_id, host_id, sort_order, created_at, updated_at, image, pinned_order";

pub fn insert_folder(conn: &Connection, new: &NewFolder) -> Result<FolderRow, StoreError> {
    if new.name.trim().is_empty() || new.path.trim().is_empty() {
        return Err(StoreError::invalid("folder name and path are required"));
    }
    serde_json::from_str::<Vec<String>>(&new.files_to_copy_json)?;
    let id = Uuid::new_v4().to_string();
    let now = now_utc();
    conn.execute(
        "INSERT INTO folders (
            id, name, path, sort_order, created_at, updated_at, repo_root, origin_url,
            forge_host, repo_owner, repo_name, default_branch, setup_command, files_to_copy_json
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        params![
            id,
            new.name,
            new.path,
            new.sort_order,
            now,
            new.repo_root,
            new.origin_url,
            new.forge_host,
            new.repo_owner,
            new.repo_name,
            new.default_branch,
            new.setup_command,
            new.files_to_copy_json,
        ],
    )?;
    get_folder(conn, &id)?.ok_or_else(|| StoreError::NotFound(id))
}

pub fn get_folder(conn: &Connection, id: &str) -> Result<Option<FolderRow>, StoreError> {
    conn.query_row(
        &format!("SELECT {FOLDER_COLUMNS} FROM folders WHERE id = ?1"),
        [id],
        map_folder,
    )
    .optional()
    .map_err(Into::into)
}

/// The two ways a directory is already registered: it is the same path, or it
/// is a different path inside the same checkout. Both have to be found *before*
/// an insert, so the answer is "here is the folder you already have" rather
/// than a unique-constraint failure the user cannot act on.
pub fn find_folder_by_path(conn: &Connection, path: &str) -> Result<Option<FolderRow>, StoreError> {
    conn.query_row(
        &format!("SELECT {FOLDER_COLUMNS} FROM folders WHERE path = ?1"),
        [path],
        map_folder,
    )
    .optional()
    .map_err(Into::into)
}

pub fn find_folder_by_repo_root(
    conn: &Connection,
    repo_root: &str,
) -> Result<Option<FolderRow>, StoreError> {
    conn.query_row(
        &format!("SELECT {FOLDER_COLUMNS} FROM folders WHERE repo_root = ?1"),
        [repo_root],
        map_folder,
    )
    .optional()
    .map_err(Into::into)
}

pub fn list_folders(conn: &Connection) -> Result<Vec<FolderRow>, StoreError> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {FOLDER_COLUMNS} FROM folders ORDER BY sort_order, name"
    ))?;
    let rows = stmt
        .query_map([], map_folder)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Where a new folder goes in the sidebar: after the ones already there.
pub fn next_folder_sort_order(conn: &Connection) -> Result<i64, StoreError> {
    conn.query_row(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM folders",
        [],
        |row| row.get(0),
    )
    .map_err(Into::into)
}

/// Rename, edit the setup script, or re-record what git says today. Each
/// column moves only when the patch names it — a rename must not silently
/// clear the setup command the user wrote last week.
pub fn update_folder(
    conn: &Connection,
    id: &str,
    patch: &FolderPatch,
) -> Result<FolderRow, StoreError> {
    if let Some(name) = &patch.name {
        if name.trim().is_empty() {
            return Err(StoreError::invalid("folder name must be non-empty"));
        }
    }
    if let Some(files) = &patch.files_to_copy_json {
        serde_json::from_str::<Vec<String>>(files)?;
    }
    let now = now_utc();
    let repo = patch.repo.clone().unwrap_or_default();
    let changed = conn.execute(
        "UPDATE folders SET
            name = COALESCE(?2, name),
            setup_command = CASE WHEN ?3 THEN ?4 ELSE setup_command END,
            files_to_copy_json = COALESCE(?5, files_to_copy_json),
            repo_root = CASE WHEN ?6 THEN ?7 ELSE repo_root END,
            origin_url = CASE WHEN ?6 THEN ?8 ELSE origin_url END,
            forge_host = CASE WHEN ?6 THEN ?9 ELSE forge_host END,
            repo_owner = CASE WHEN ?6 THEN ?10 ELSE repo_owner END,
            repo_name = CASE WHEN ?6 THEN ?11 ELSE repo_name END,
            default_branch = CASE WHEN ?6 THEN ?12 ELSE default_branch END,
            updated_at = ?13
         WHERE id = ?1",
        params![
            id,
            patch.name,
            patch.setup_command.is_some(),
            patch.setup_command.clone().flatten(),
            patch.files_to_copy_json,
            patch.repo.is_some(),
            repo.repo_root,
            repo.origin_url,
            repo.forge_host,
            repo.repo_owner,
            repo.repo_name,
            repo.default_branch,
            now,
        ],
    )?;
    if changed == 0 {
        return Err(StoreError::NotFound(id.into()));
    }
    get_folder(conn, id)?.ok_or_else(|| StoreError::NotFound(id.into()))
}

/// Forget a folder without touching the directory it points at.
///
/// The threads survive: `threads.folder_id` is `ON DELETE SET NULL`, and each
/// row already carries its own `cwd`, `repo_root` and `repo` from spawn — so a
/// session started here keeps working in the checkout it was started in, and
/// keeps saying which repo that is, after the sidebar row is gone.
pub fn delete_folder(conn: &Connection, id: &str) -> Result<usize, StoreError> {
    let detached: i64 = conn.query_row(
        "SELECT COUNT(*) FROM threads WHERE folder_id = ?1 AND deleted_at IS NULL",
        [id],
        |row| row.get(0),
    )?;
    let changed = conn.execute("DELETE FROM folders WHERE id = ?1", [id])?;
    if changed == 0 {
        return Err(StoreError::NotFound(id.into()));
    }
    Ok(detached as usize)
}

pub fn list_harnesses(conn: &Connection) -> Result<Vec<HarnessRow>, StoreError> {
    let mut stmt = conn.prepare(
        "SELECT id, label, command, args_json, env_json, install_hint, is_builtin,
                created_at, updated_at
         FROM harnesses ORDER BY is_builtin DESC, label",
    )?;
    let rows = stmt
        .query_map([], map_harness)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn get_harness(conn: &Connection, id: &str) -> Result<Option<HarnessRow>, StoreError> {
    conn.query_row(
        "SELECT id, label, command, args_json, env_json, install_hint, is_builtin,
                created_at, updated_at
         FROM harnesses WHERE id = ?1",
        [id],
        map_harness,
    )
    .optional()
    .map_err(Into::into)
}

/// Register a tier-3 harness so threads can point at it.
///
/// The row exists for the foreign key, not as the catalog: the JSON file the
/// user wrote stays the source of truth for label, args, and env, so this
/// overwrites its own row on every sync. `is_builtin` stays 0 — the seed's
/// upsert refuses to touch user rows, and this one refuses to touch builtins,
/// so neither tier can overwrite the other.
pub fn upsert_custom_harness(
    conn: &Connection,
    id: &str,
    label: &str,
    command: &str,
    args: &[String],
    env: &BTreeMap<String, String>,
    install_hint: Option<&str>,
) -> Result<HarnessRow, StoreError> {
    if id.trim().is_empty() || label.trim().is_empty() || command.trim().is_empty() {
        return Err(StoreError::invalid(
            "harness id, label, and command are required",
        ));
    }
    // Same rule as `runtime_json`: a credential in the catalog is a credential
    // in every bug report and backup that catalog ends up in.
    if let Some(key) = env.keys().find(|key| env_key_looks_secret(key)) {
        return Err(StoreError::invalid(format!(
            "harness env must not contain secret key {key}"
        )));
    }
    let args_json = serde_json::to_string(args)?;
    let env_json = serde_json::to_string(env)?;
    let now = now_utc();
    conn.execute(
        "INSERT INTO harnesses (
            id, label, command, args_json, env_json, install_hint,
            is_builtin, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?7)
         ON CONFLICT(id) DO UPDATE SET
            label = excluded.label,
            command = excluded.command,
            args_json = excluded.args_json,
            env_json = excluded.env_json,
            install_hint = excluded.install_hint,
            updated_at = excluded.updated_at
         WHERE harnesses.is_builtin = 0",
        params![id, label, command, args_json, env_json, install_hint, now],
    )?;
    get_harness(conn, id)?.ok_or_else(|| StoreError::NotFound(id.to_string()))
}

pub fn list_bots(conn: &Connection) -> Result<Vec<BotRow>, StoreError> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {BOT_COLUMNS} FROM bots
         ORDER BY is_chief DESC, pinned_order IS NULL, pinned_order, sort_order, name"
    ))?;
    let rows = stmt
        .query_map([], map_bot)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn get_bot(conn: &Connection, id: &str) -> Result<Option<BotRow>, StoreError> {
    conn.query_row(
        &format!("SELECT {BOT_COLUMNS} FROM bots WHERE id = ?1"),
        [id],
        map_bot,
    )
    .optional()
    .map_err(Into::into)
}

/// Add a bot. The id is minted here — a template supplies fields, never an
/// identity, which is what makes "add from template" a snapshot (#17).
pub fn insert_bot(conn: &Connection, new: &NewBot) -> Result<BotRow, StoreError> {
    if new.name.trim().is_empty() {
        return Err(StoreError::invalid("bot name is required"));
    }
    if new.harness_id.trim().is_empty() {
        return Err(StoreError::invalid("bot harnessId is required"));
    }
    serde_json::from_str::<Vec<String>>(&new.tools_json)?;
    let id = Uuid::new_v4().to_string();
    let now = now_utc();
    conn.execute(
        "INSERT INTO bots (
            id, name, color, instructions, tools_json, harness_id,
            is_chief, template_id, host_id, sort_order, created_at, updated_at,
            image
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, NULL, ?8, ?9, ?9, ?10)",
        params![
            id,
            new.name.trim(),
            new.color,
            new.instructions,
            new.tools_json,
            new.harness_id,
            new.template_id,
            new.sort_order,
            now,
            new.image,
        ],
    )?;
    get_bot(conn, &id)?.ok_or_else(|| StoreError::NotFound(id))
}

/// Where a new bot goes in the crew grid: after the ones already there.
pub fn next_bot_sort_order(conn: &Connection) -> Result<i64, StoreError> {
    conn.query_row(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM bots",
        [],
        |row| row.get(0),
    )
    .map_err(Into::into)
}

/// Edit a bot in place. Each column moves only when the patch names it, so
/// changing a harness cannot silently rewrite the instructions the user typed.
///
/// `is_chief` and `template_id` are not patchable: the first is a seat the
/// schema allows exactly one of, and the second is a record of where the fields
/// were copied from — rewriting it would claim a link that does not exist.
pub fn update_bot(conn: &Connection, id: &str, patch: &BotPatch) -> Result<BotRow, StoreError> {
    if let Some(name) = &patch.name {
        if name.trim().is_empty() {
            return Err(StoreError::invalid("bot name must be non-empty"));
        }
    }
    if let Some(tools) = &patch.tools_json {
        serde_json::from_str::<Vec<String>>(tools)?;
    }
    let now = now_utc();
    // `image` is the one nullable column a patch can reach, so it is the one
    // COALESCE cannot express: `COALESCE(NULL, image)` and "set this to NULL"
    // are the same SQL, and clearing a picture would be indistinguishable from
    // not mentioning it. The flag says which of the two the caller meant.
    let (set_image, image) = match &patch.image {
        None => (false, None),
        Some(value) => (true, value.as_deref()),
    };
    let changed = conn.execute(
        "UPDATE bots SET
            name = COALESCE(?2, name),
            color = COALESCE(?3, color),
            instructions = COALESCE(?4, instructions),
            tools_json = COALESCE(?5, tools_json),
            harness_id = COALESCE(?6, harness_id),
            image = CASE WHEN ?7 THEN ?8 ELSE image END,
            updated_at = ?9
         WHERE id = ?1",
        params![
            id,
            patch.name.as_deref().map(str::trim),
            patch.color,
            patch.instructions,
            patch.tools_json,
            patch.harness_id,
            set_image,
            image,
            now,
        ],
    )?;
    if changed == 0 {
        return Err(StoreError::NotFound(id.into()));
    }
    get_bot(conn, id)?.ok_or_else(|| StoreError::NotFound(id.into()))
}

/// Remove a bot from the crew.
///
/// The threads survive: `threads.bot_id` is `ON DELETE SET NULL`, and every
/// thread already carries its own cwd, harness and runtime snapshot — so work
/// a removed bot started keeps running and keeps its transcript. Returns how
/// many live threads lost their owner, the same count `folder/forget` returns.
///
/// Chief is refused here as well as at the API edge. This function is the last
/// thing between a caller and the row, and `bots_one_chief` cannot bring a
/// deleted seat back.
pub fn delete_bot(conn: &Connection, id: &str) -> Result<usize, StoreError> {
    let bot = get_bot(conn, id)?.ok_or_else(|| StoreError::NotFound(id.into()))?;
    if bot.is_chief {
        return Err(StoreError::invalid("Chief cannot be removed"));
    }
    let detached: i64 = conn.query_row(
        "SELECT COUNT(*) FROM threads WHERE bot_id = ?1 AND deleted_at IS NULL",
        [id],
        |row| row.get(0),
    )?;
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM bots WHERE id = ?1", [id])?;
    // A removed bot's slot closes up rather than leaving a gap the next pin
    // would have to step around.
    compact_pins(&tx)?;
    tx.commit()?;
    Ok(detached as usize)
}

/// Pinned bots in slot order, `0` first (JAB-006).
pub fn pinned_bot_ids(conn: &Connection) -> Result<Vec<String>, StoreError> {
    let mut stmt = conn
        .prepare("SELECT id FROM bots WHERE pinned_order IS NOT NULL ORDER BY pinned_order, id")?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Renumber the pinned slots to `0..n` in their current order.
///
/// Walked in ascending order so every write lands on a value nothing else
/// holds yet: the `i`th row's old slot is at least `i`, and every later row's
/// is greater still, so `bots_pinned_order` never sees a duplicate mid-pass.
fn compact_pins(conn: &Connection) -> Result<(), StoreError> {
    for (slot, id) in pinned_bot_ids(conn)?.into_iter().enumerate() {
        conn.execute(
            "UPDATE bots SET pinned_order = ?2 WHERE id = ?1 AND pinned_order <> ?2",
            params![id, slot as i64],
        )?;
    }
    Ok(())
}

/// The bot a pin gesture is aimed at, refused when it is missing or Chief.
///
/// Chief is first in the list by construction; a pin would give the sidebar a
/// second idea of what "top" means.
fn pinnable_bot(conn: &Connection, id: &str) -> Result<BotRow, StoreError> {
    let bot = get_bot(conn, id)?.ok_or_else(|| StoreError::NotFound(id.into()))?;
    if bot.is_chief {
        return Err(StoreError::invalid(
            "Chief is always first and cannot be pinned",
        ));
    }
    Ok(bot)
}

/// Open the write transaction a pin change runs in.
///
/// `IMMEDIATE`, and opened *before* either bot is read: a deferred transaction
/// takes the write lock only at its first write, so a second connection could
/// pin the same previously unpinned bot between our read and our write, and
/// we would then move it again and leave a gap. With the lock held from the
/// start, every precondition read sees the state the write will land on, and a
/// competing writer waits on `busy_timeout` and then reads ours.
fn pin_transaction(conn: &Connection) -> Result<Transaction<'_>, StoreError> {
    Ok(Transaction::new_unchecked(
        conn,
        TransactionBehavior::Immediate,
    )?)
}

/// Pin a bot into the next slot, or unpin it and close the gap (JAB-006).
///
/// Idempotent both ways: pinning a pinned bot keeps the slot it already has,
/// so a double click cannot shuffle the list. Returns the pinned ids in slot
/// order — the whole answer, because one change can renumber every slot below
/// it — read inside the same transaction as the write.
pub fn set_bot_pinned(
    conn: &Connection,
    id: &str,
    pinned: bool,
) -> Result<Vec<String>, StoreError> {
    let tx = pin_transaction(conn)?;
    let bot = pinnable_bot(&tx, id)?;
    match (pinned, bot.pinned_order) {
        (true, None) => {
            let next: i64 = tx.query_row(
                "SELECT COALESCE(MAX(pinned_order) + 1, 0) FROM bots",
                [],
                |row| row.get(0),
            )?;
            tx.execute(
                "UPDATE bots SET pinned_order = ?2 WHERE id = ?1",
                params![id, next],
            )?;
        }
        (false, Some(_)) => {
            tx.execute("UPDATE bots SET pinned_order = NULL WHERE id = ?1", [id])?;
            compact_pins(&tx)?;
        }
        _ => {}
    }
    let order = pinned_bot_ids(&tx)?;
    tx.commit()?;
    Ok(order)
}

/// Put `with_id` in the slot `id` holds (JAB-008).
///
/// "Replace" is about the slot, never about the bots: neither row's
/// configuration, threads or transcript is touched, only `pinned_order`. When
/// the replacement is already pinned the two trade places, so nobody falls
/// off the top as a side effect of a swap; otherwise it takes the slot and
/// the replaced bot drops back into the unpinned list. Both slots are read
/// under the same write lock as the swap — see [`pin_transaction`].
pub fn replace_pinned_bot(
    conn: &Connection,
    id: &str,
    with_id: &str,
) -> Result<Vec<String>, StoreError> {
    if id == with_id {
        return Err(StoreError::invalid("a bot cannot replace itself"));
    }
    let tx = pin_transaction(conn)?;
    let current = pinnable_bot(&tx, id)?;
    let slot = current
        .pinned_order
        .ok_or_else(|| StoreError::invalid("only a pinned bot can be replaced"))?;
    let replacement = pinnable_bot(&tx, with_id)?;
    // Vacate first: the partial unique index would refuse a moment where two
    // rows hold the same slot.
    tx.execute("UPDATE bots SET pinned_order = NULL WHERE id = ?1", [id])?;
    tx.execute(
        "UPDATE bots SET pinned_order = ?2 WHERE id = ?1",
        params![with_id, slot],
    )?;
    if let Some(theirs) = replacement.pinned_order {
        tx.execute(
            "UPDATE bots SET pinned_order = ?2 WHERE id = ?1",
            params![id, theirs],
        )?;
    }
    let order = pinned_bot_ids(&tx)?;
    tx.commit()?;
    Ok(order)
}
