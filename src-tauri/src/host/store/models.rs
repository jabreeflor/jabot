//! Row types for the host SQLite store. UUIDs and timestamps are text.

use serde::{Deserialize, Serialize};

/// One registered local directory (#16) — not a group of repos, and not a
/// remote. `repo_root` is `None` for a directory git does not claim: such a
/// folder still runs threads, it just has no PR surface.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FolderRow {
    pub id: String,
    pub name: String,
    pub path: String,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
    pub repo_root: Option<String>,
    pub origin_url: Option<String>,
    pub forge_host: Option<String>,
    pub repo_owner: Option<String>,
    pub repo_name: Option<String>,
    pub default_branch: Option<String>,
    /// Run once in a fresh worktree before the agent starts (#23 consumes it).
    pub setup_command: Option<String>,
    /// Gitignored files a worktree needs copied in — `.env` and friends.
    pub files_to_copy_json: String,
}

impl FolderRow {
    /// The files-to-copy list as a list. Stored as JSON because SQLite has no
    /// arrays; a column that will not parse reads as "nothing to copy" rather
    /// than failing a spawn, since the worst case is a worktree missing its
    /// `.env` and the alternative is a thread that cannot be opened at all.
    pub fn files_to_copy(&self) -> Vec<String> {
        serde_json::from_str(&self.files_to_copy_json).unwrap_or_default()
    }
}

/// What `folder/register` writes. The git columns come from probing the
/// directory once, at registration, rather than on every read: a sidebar that
/// shells out to git per render is a sidebar that stutters.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewFolder {
    pub name: String,
    pub path: String,
    pub sort_order: i64,
    pub repo_root: Option<String>,
    pub origin_url: Option<String>,
    pub forge_host: Option<String>,
    pub repo_owner: Option<String>,
    pub repo_name: Option<String>,
    pub default_branch: Option<String>,
    pub setup_command: Option<String>,
    pub files_to_copy_json: String,
}

/// A field-by-field patch: `None` leaves the column alone, which is what lets
/// a rename and a setup-script edit be the same method.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FolderPatch {
    pub name: Option<String>,
    pub setup_command: Option<Option<String>>,
    pub files_to_copy_json: Option<String>,
    /// A re-probe: origin and default branch as git answers today.
    pub repo: Option<FolderRepoPatch>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FolderRepoPatch {
    pub repo_root: Option<String>,
    pub origin_url: Option<String>,
    pub forge_host: Option<String>,
    pub repo_owner: Option<String>,
    pub repo_name: Option<String>,
    pub default_branch: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HarnessRow {
    pub id: String,
    pub label: String,
    pub command: String,
    pub args_json: String,
    pub env_json: String,
    pub install_hint: Option<String>,
    pub is_builtin: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BotRow {
    pub id: String,
    pub name: String,
    pub color: String,
    pub instructions: String,
    pub tools_json: String,
    pub harness_id: String,
    pub is_chief: bool,
    pub template_id: Option<String>,
    pub host_id: Option<String>,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
    /// The uploaded icon as a `data:` URL, or `None` for the colour mark.
    pub image: Option<String>,
    /// Slot under Chief in the sidebar, `0` first; `None` is "not pinned"
    /// (JAB-006). Kept contiguous by every write in `catalog.rs`.
    pub pinned_order: Option<i64>,
}

/// What `crew/create` writes. `is_chief` is absent on purpose: the seat is
/// seeded once and `bots_one_chief` allows exactly one, so "add a bot" can
/// never be the thing that mints a second Chief.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewBot {
    pub name: String,
    pub color: String,
    pub instructions: String,
    pub tools_json: String,
    pub harness_id: String,
    /// Provenance only. The template's fields were copied at create time and
    /// nothing reads back through this id (#17) — editing the bot later must
    /// not be affected by the pack it came from.
    pub template_id: Option<String>,
    pub sort_order: i64,
    /// The icon, already checked. `None` is a bot that wears its colour.
    pub image: Option<String>,
}

/// A conversational bot proposal (#237). Identified by a host-generated id;
/// retries are keyed by `(source_bot_id, request_key)`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BotDraftRow {
    pub id: String,
    pub request_key: String,
    pub payload_hash: String,
    pub source_bot_id: String,
    pub source_thread_id: Option<String>,
    pub source_run_id: Option<String>,
    pub name: String,
    pub instructions: String,
    pub tools_json: String,
    pub harness_id: String,
    pub color: String,
    pub template_id: Option<String>,
    pub status: String,
    pub revision: i64,
    pub bot_id: Option<String>,
    pub deciding_device_id: Option<String>,
    pub stale_reason: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

pub const DRAFT_PENDING: &str = "pending_review";
pub const DRAFT_SAVED: &str = "saved";
pub const DRAFT_DISMISSED: &str = "dismissed";
pub const DRAFT_STALE: &str = "stale";

/// What `draft_bot` writes. Source identity is always derived from the
/// authenticated bridge thread, never from the model.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewBotDraft {
    pub request_key: String,
    pub payload_hash: String,
    pub source_bot_id: String,
    pub source_thread_id: Option<String>,
    pub source_run_id: Option<String>,
    pub name: String,
    pub instructions: String,
    pub tools_json: String,
    pub harness_id: String,
    pub color: String,
    pub template_id: Option<String>,
}

/// Fields the editor may change before Save. `None` leaves the column alone.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BotDraftPatch {
    pub name: Option<String>,
    pub instructions: Option<String>,
    pub tools_json: Option<String>,
    pub harness_id: Option<String>,
    pub color: Option<String>,
}

/// A field-by-field patch: `None` leaves the column alone. There is no
/// `is_chief` and no `template_id` — one is a seat, the other is history.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BotPatch {
    pub name: Option<String>,
    pub color: Option<String>,
    pub instructions: Option<String>,
    pub tools_json: Option<String>,
    pub harness_id: Option<String>,
    /// Nested on purpose, because this column has three answers and the others
    /// have two: `None` leaves the picture alone, `Some(None)` takes it away,
    /// and `Some(Some(url))` replaces it. Flattening it would make "clear the
    /// icon" unsayable.
    pub image: Option<Option<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ThreadRow {
    pub id: String,
    pub folder_id: Option<String>,
    pub bot_id: Option<String>,
    pub harness_id: String,
    pub acp_session_id: Option<String>,
    pub native_session_ref: Option<String>,
    pub cwd: String,
    pub runtime_json: String,
    pub title: String,
    pub state: String,
    pub fold_policy: String,
    pub last_stop_reason: Option<String>,
    pub last_error: Option<String>,
    pub preview: Option<String>,
    pub worktree_path: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub folded_at: Option<String>,
    pub resurfaced_at: Option<String>,
    pub archived_at: Option<String>,
    pub deleted_at: Option<String>,
    /// Why the thread came back. `failed` and `stuck` are deliberately
    /// distinct: one needs a retry, the other needs patience or a cancel.
    pub resurfaced_reason: Option<String>,
    /// Where the thread lives, stamped at spawn and never re-derived
    /// (setup-porting §19). These outlive the folder they were copied from.
    pub repo_root: Option<String>,
    /// `owner/name`, as `gh` spells it.
    pub repo: Option<String>,
    pub forge_host: Option<String>,
    pub branch: Option<String>,
    pub host_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewThread {
    pub id: String,
    pub folder_id: Option<String>,
    pub bot_id: Option<String>,
    pub harness_id: String,
    pub cwd: String,
    pub runtime_json: String,
    pub title: String,
    pub fold_policy: String,
    /// The host-owned git worktree this thread works in (#23), or `None` for a
    /// thread that has no repo to isolate — a worker's standing thread, a
    /// folder that is not a checkout, or the advanced "use my own checkout".
    /// Written with the row, never by a follow-up UPDATE: a tree that exists
    /// for even one crash-width moment without a row is a tree nothing will
    /// ever clean up.
    #[serde(default)]
    pub worktree_path: Option<String>,
    /// Where this thread works, resolved once at spawn (setup-porting §19).
    #[serde(default)]
    pub repo: ThreadRepo,
}

/// The repo half of a spawn record. Every field is optional because a thread
/// with no folder — a bot's standing thread in its memory directory — is a
/// thread with no repo, and that is a legal answer rather than a missing one.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ThreadRepo {
    pub repo_root: Option<String>,
    /// `owner/name`.
    pub repo: Option<String>,
    pub forge_host: Option<String>,
    pub branch: Option<String>,
    pub host_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunRow {
    pub id: String,
    pub thread_id: String,
    pub seq: i64,
    pub kind: String,
    pub state: String,
    pub trigger_json: Option<String>,
    pub error: Option<String>,
    pub started_at: Option<String>,
    pub ended_at: Option<String>,
    pub created_at: String,
    /// The ACP session this run executed on. Sequential runs share one until a
    /// resume mints a new session id.
    pub acp_session_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptEventRow {
    pub thread_id: String,
    pub seq: i64,
    pub acp_method: String,
    pub payload_json: String,
    pub created_at: String,
}

/// One emoji the user left on a rendered transcript item (#265).
///
/// Keyed on the renderer item id (`e{seq}-{counter}`), not on an ACP event:
/// a reaction is not something the harness said.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MessageReactionRow {
    pub thread_id: String,
    pub item_id: String,
    pub emoji: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InboxEventRow {
    pub id: String,
    pub thread_id: String,
    pub run_id: Option<String>,
    pub kind: String,
    pub title: String,
    pub summary: String,
    pub payload_json: Option<String>,
    pub created_at: String,
    pub read_at: Option<String>,
    pub dismissed_at: Option<String>,
}

/// One `session/request_permission`, as the broker recorded it (#20).
///
/// The ACP request id it arrived on is deliberately *not* here: it belongs to
/// a live adapter call and is meaningless to the next process. What is here is
/// everything a human needs in order to be asked the same question again after
/// a quit — and `delivered`, which says whether the agent ever heard the
/// answer.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PermissionRequestRow {
    pub id: String,
    pub thread_id: String,
    pub run_id: Option<String>,
    pub kind: Option<String>,
    pub title: String,
    pub subject_json: String,
    pub options_json: String,
    pub state: String,
    pub decided_by: Option<String>,
    pub option_id: Option<String>,
    pub delivered: bool,
    pub created_at: String,
    pub resolved_at: Option<String>,
    /// `permission`, `question` or `plan` (#298) — `AskKind` on the wire.
    pub ask: String,
    /// The ACP method the ask arrived on. Diagnostics only.
    pub method: Option<String>,
    /// What was sent back for a question or plan, in the host's own shape:
    /// `{ outcome, answers?, reason? }`. `option_id` is the permission
    /// equivalent and stays where it was.
    pub answer_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewPermissionRequest {
    pub id: String,
    pub thread_id: String,
    pub run_id: Option<String>,
    pub kind: Option<String>,
    pub title: String,
    pub subject_json: String,
    pub options_json: String,
    pub ask: String,
    pub method: Option<String>,
}

/// What a session was spawned with, so a later resume can tell whether the
/// world moved under it (#21). Persisted, not held in RAM — an in-memory map
/// is exactly the drift bug this table exists to avoid.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionReceiptRow {
    pub thread_id: String,
    pub acp_session_id: String,
    pub native_session_ref: Option<String>,
    pub harness_id: String,
    pub model: Option<String>,
    pub cwd: String,
    pub tools_json: String,
    pub permission_mode: String,
    pub fingerprint: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SecretRefRow {
    pub id: String,
    pub kind: String,
    pub label: String,
    pub account: String,
    pub bot_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// The non-secret half of a provider grant (#18). One row per provider —
/// Gmail, Calendar and Drive are three catalog entries drawing on one Google
/// grant — so the chips can show connected / needs auth without opening the
/// vault. `secret_ref_id` is the pointer to the keychain item holding the
/// tokens; nothing here is a credential.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToolConnectionRow {
    pub provider: String,
    pub status: String,
    pub account: Option<String>,
    pub scopes_json: String,
    pub secret_ref_id: Option<String>,
    pub client_id: Option<String>,
    pub expires_at: Option<String>,
    pub last_error: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StoreStatus {
    pub path: String,
    pub schema_version: i32,
    pub sqlite_version: String,
    pub journal_mode: String,
    pub secrets_backend: String,
    pub harness_count: i64,
    pub bot_count: i64,
}

/// One dispatch Chief made: a task put on another crew member's thread (#24).
///
/// The row hangs off the *receiving* thread, because that is where the
/// question gets asked — a standing thread that is suddenly busy has to be
/// able to say who asked. `dispatched` is the honest half: the record that the
/// work was handed over survives even when no agent could be started to hear
/// it, and `detail` says why.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HandoffRow {
    pub id: String,
    pub kind: String,
    pub to_thread_id: String,
    pub to_bot_id: Option<String>,
    pub from_thread_id: Option<String>,
    pub from_bot_id: Option<String>,
    pub task: String,
    pub context: Option<String>,
    pub dispatched: bool,
    pub detail: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewHandoff {
    pub kind: String,
    pub to_thread_id: String,
    pub to_bot_id: Option<String>,
    pub from_thread_id: Option<String>,
    pub from_bot_id: Option<String>,
    pub task: String,
    pub context: Option<String>,
    pub dispatched: bool,
    pub detail: Option<String>,
}

/// A device this host has been paired with (#19).
///
/// `token_ref` names a vault account; the token itself is never in SQLite and
/// never in this struct. `revoked_at` is the tombstone that makes a revoke
/// survive a restart — see `migrations/0008_pairing.sql`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PairedDeviceRow {
    pub device_id: String,
    pub name: String,
    pub role: String,
    pub fingerprint: String,
    pub token_ref: String,
    pub auth_counter: i64,
    pub paired_via: String,
    pub sas: String,
    pub created_at: String,
    pub last_seen_at: Option<String>,
    pub revoked_at: Option<String>,
}

impl PairedDeviceRow {
    pub fn is_revoked(&self) -> bool {
        self.revoked_at.is_some()
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewPairedDevice {
    pub device_id: String,
    pub name: String,
    pub role: String,
    pub fingerprint: String,
    pub token_ref: String,
    pub paired_via: String,
    pub sas: String,
}

/// A recurring job (#25).
///
/// The columns are `0001_init.sql`'s, plus `catch_up` from `0009`. Field names
/// mirror the columns rather than the wire — `title`, not `name` — so that a
/// reader of this file and a reader of the schema are looking at the same
/// thing; the rename happens once, in the view.
///
/// `next_run_at` is durable on purpose. The host only runs while JaBot does
/// (decision #4), so the gap between this column and the wall clock at the next
/// launch *is* the backlog — there is no other record of what the schedule owed
/// while the Mac was shut.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleRow {
    pub id: String,
    pub bot_id: String,
    pub title: String,
    pub cron: String,
    pub prompt: String,
    pub enabled: bool,
    /// `once` or `skip` — see [`crate::host::CatchUp`].
    pub catch_up: String,
    pub last_run_at: Option<String>,
    /// `None` only while a schedule is disabled and has no claim on the clock.
    pub next_run_at: Option<String>,
    /// The bot's standing thread, as of the last fire.
    pub last_thread_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewSchedule {
    pub bot_id: String,
    pub title: String,
    pub cron: String,
    pub prompt: String,
    pub enabled: bool,
    pub catch_up: String,
    pub next_run_at: Option<String>,
}

/// Every field optional: absent means "leave it", which is what lets the UI
/// send only what the user touched.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SchedulePatch {
    pub title: Option<String>,
    pub cron: Option<String>,
    pub prompt: Option<String>,
    pub enabled: Option<bool>,
    pub catch_up: Option<String>,
}

/// One occurrence of a schedule, recorded before it is dispatched.
///
/// `due_at` is the occurrence; `fired_at` is when the host got to it. They are
/// the same to within a tick on a machine that was awake, and hours apart on
/// one that was not — which is the whole of what `caught_up` reports.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleFireRow {
    pub id: String,
    pub schedule_id: String,
    pub thread_id: Option<String>,
    pub run_id: Option<String>,
    pub due_at: String,
    pub fired_at: String,
    pub state: String,
    pub caught_up: bool,
    /// Occurrences dropped in favour of this one. Non-zero only after an outage.
    pub skipped_count: i64,
    pub detail: Option<String>,
    pub delivered_at: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewScheduleFire {
    pub schedule_id: String,
    pub due_at: String,
    pub state: String,
    pub caught_up: bool,
    pub skipped_count: i64,
    pub detail: Option<String>,
}

/// A pull request one of this Mac's sessions opened (#28).
///
/// Two halves in one row, and they age differently. **Linkage** — `thread_id`,
/// `provider`, `repo`, `number`, `url`, `detected_via` — is written once, from
/// evidence, and is never re-derived: a thread that opened PR #23 opened it
/// whatever GitHub says next week. **GitHub state** — everything from `title`
/// down — is a cached poll answer, replaced wholesale on every refresh and
/// stale in exactly the way a poll is stale.
///
/// `thread_id` is NOT NULL because a PR gets into this table by a session
/// opening it. There is no "orphan PR" case to model: an unlinked pull request
/// is a coworker's, and the PR view deliberately never shows those.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ThreadPrRow {
    pub id: String,
    pub thread_id: String,
    /// `github` today. The column exists so a second forge is a value rather
    /// than a schema change.
    pub provider: String,
    /// The host `gh` is addressed with (`--hostname`). `None` on rows written
    /// before 0010 and on a linkage whose folder had no parseable origin.
    pub forge_host: Option<String>,
    /// `owner/name`, spelled the way [`super::super::repo::origin::Origin::slug`]
    /// spells it.
    pub repo: String,
    pub number: i64,
    pub url: String,
    pub title: String,
    /// `open` | `draft` | `merged` | `closed`.
    pub status: String,
    /// `passing` | `running` | `failing`, or `None` for a PR with no checks
    /// configured — which is not the same as checks that have not started.
    pub check_state: Option<String>,
    /// GitHub `reviewDecision`, lowercased: `approved` | `changes_requested` |
    /// `review_required`.
    pub review_state: Option<String>,
    pub head_ref: Option<String>,
    pub base_ref: Option<String>,
    pub additions: i64,
    pub deletions: i64,
    pub changed_files: i64,
    /// `[{ "label": …, "state": … }]` — the checks line, as JSON.
    pub checks_json: String,
    /// When GitHub last saw the PR change. Distinct from `updated_at`, which is
    /// when *we* last wrote the row: a poll that finds nothing new still moves
    /// ours, and the card's "38m ago" must not move with it.
    pub pr_updated_at: Option<String>,
    /// `stdout` | `gh-pr-view` | `head-list` — how the link was established.
    pub detected_via: Option<String>,
    pub detected_at: Option<String>,
    /// Last successful refresh. `None` means linked but never polled, which is
    /// every row on a machine with no `gh` login.
    pub polled_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// The linkage half, as the detector hands it over.
///
/// Deliberately not the whole row: a detector knows which thread opened which
/// PR and nothing else about it. Everything GitHub owns arrives later, from
/// [`PrSnapshot`], and a link that is never polled is still a real link.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewThreadPr {
    pub thread_id: String,
    pub provider: String,
    pub forge_host: Option<String>,
    pub repo: String,
    pub number: i64,
    pub url: String,
    pub detected_via: String,
}

/// What one poll learned about one pull request.
///
/// Every field is `Option`-free where GitHub always answers and optional where
/// it genuinely may not, so "GitHub said nothing about the review" and "GitHub
/// said nobody has reviewed" stay different facts.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PrSnapshot {
    pub title: String,
    pub status: String,
    pub check_state: Option<String>,
    pub review_state: Option<String>,
    pub head_ref: Option<String>,
    pub base_ref: Option<String>,
    pub additions: i64,
    pub deletions: i64,
    pub changed_files: i64,
    /// `[{ label, state }]`, already flattened out of `statusCheckRollup`.
    pub checks_json: String,
    pub pr_updated_at: Option<String>,
    pub url: Option<String>,
}

/// One conversation branch (#266): a Code thread forked from another through
/// a specific transcript seq. The pair `(source_thread_id, through_seq)` is
/// unique so a second click on the same message cannot mint a second child.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ThreadBranchRow {
    pub source_thread_id: String,
    pub through_seq: i64,
    pub branch_thread_id: String,
    pub created_at: String,
}

/// One in-app Kanban Board card (JAB-015).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BoardCardRow {
    pub id: String,
    pub title: String,
    pub description: String,
    pub status: String,
    pub category: String,
    pub priority: String,
    pub linked_thread_id: Option<String>,
    pub linked_pr_id: Option<String>,
    pub linked_pr_label: Option<String>,
    pub linked_pr_url: Option<String>,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewBoardCard {
    pub title: String,
    pub description: String,
    pub status: Option<String>,
    pub category: Option<String>,
    pub priority: Option<String>,
    pub linked_thread_id: Option<String>,
    pub linked_pr_id: Option<String>,
    pub linked_pr_label: Option<String>,
    pub linked_pr_url: Option<String>,
    pub sort_order: Option<i64>,
}

/// Optional fields leave existing values intact; nested `Some(None)` explicitly clears a link.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BoardCardPatch {
    pub title: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub category: Option<String>,
    pub priority: Option<String>,
    pub linked_thread_id: Option<Option<String>>,
    pub linked_pr_id: Option<Option<String>>,
    pub linked_pr_label: Option<Option<String>>,
    pub linked_pr_url: Option<Option<String>>,
    pub sort_order: Option<i64>,
}

/// The longest title `thread/rename` accepts (JAB-003). A sidebar row shows a
/// few dozen characters; this only keeps a pasted paragraph from becoming a
/// title. Mirrored by `THREAD_TITLE_MAX` in `src/components/ThreadDialogs.tsx`.
pub const THREAD_TITLE_MAX: usize = 200;
