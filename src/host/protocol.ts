//! Typed JSON-RPC 2.0 host protocol.
//! Keep in sync with `src-tauri/src/host/protocol`.

export const JSONRPC_VERSION = "2.0" as const;
export const PROTOCOL_VERSION = 1;
export const HOST_RPC_EVENT = "host-rpc";
/** A native notification was clicked. Reaches the renderer the same way the
    host stream does — a Tauri event, not a JSON-RPC frame — because the click
    happens in AppKit and never touches the host protocol (#27). */
export const NOTIFICATION_ACTIVATED_EVENT = "notification-activated";

export const HOST_HELLO = "host/hello";
export interface HostTarget {
  id: string;
  label: string;
  local: boolean;
  online: boolean;
  optedIn: boolean;
  confirmed: boolean;
  dns?: string;
  ips: string[];
}
export const HOST_TARGETS = "host/targets";
/** Whether the last Tailscale probe found a running tailnet. `checking` until
    the first probe finishes; `unavailable` covers a missing CLI, a stopped
    daemon, and an expired login alike — all of them mean local-only. */
export type TailscaleState = "checking" | "running" | "unavailable";
export interface HostTargetsParams {
  /** Every peer on the tailnet, opted in or not — Settings' opt-in list. */
  all?: boolean;
}
export interface HostTargetsResult {
  targets: HostTarget[];
  refreshing: boolean;
  tailscale?: TailscaleState;
}
export const HOST_HEALTH = "host/health";
/**
 * Synthesized by the Vite live bridge (`scripts/dev/host-bridge.ts`) when the
 * owned `jabot-hostd` process exits or comes back. The in-process Tauri host
 * never emits these — native lifecycle is a different surface (#235).
 */
export const HOST_DISCONNECTED = "host/disconnected";
export const HOST_RECONNECTED = "host/reconnected";
export const SESSION_PROMPT = "session/prompt";
export const SESSION_CANCEL = "session/cancel";
export const SESSION_UPDATE = "session/update";
export const PERMISSION_ASK = "permission/ask";
export const PERMISSION_REPLY = "permission/reply";
export const PERMISSION_PENDING = "permission/pending";
export const PERMISSION_RESOLVED = "permission/resolved";
/** Structured questions and plan decisions from an agent's ACP extensions
    (#298). Same broker as permissions, deliberately not the same methods: a
    plan decision must never be drawable, or answerable, as a permission. */
export const INTERACTION_ASK = "interaction/ask";
export const INTERACTION_REPLY = "interaction/reply";
export const INTERACTION_PENDING = "interaction/pending";
export const INTERACTION_RESOLVED = "interaction/resolved";
export const THREAD_FOLD = "thread/fold";
export const THREAD_OPEN = "thread/open";
export const THREAD_REOPEN = "thread/reopen";
export const THREAD_ARCHIVE = "thread/archive";
export const THREAD_DELETE = "thread/delete";
/** Give a thread a new title from the sidebar menu (JAB-003). */
export const THREAD_RENAME = "thread/rename";
/** Clear one thread's unread cards and its bell rows (JAB-002). */
export const THREAD_MARK_READ = "thread/markRead";
/** Clear every unread card on every thread a bot owns (JAB-007). */
export const BOT_MARK_READ = "bot/markRead";
export const THREAD_STATE = "thread/state";
/** Persist a thread's model and apply it to the live session when possible. */
export const THREAD_SET_MODEL = "thread/set_model";
export const THREAD_TRANSCRIPT = "thread/transcript";
/** Toggle an emoji reaction on a rendered transcript item (#265). */
export const THREAD_REACT = "thread/react";
export const THREAD_RESUME = "thread/resume";
/** Repositories, Git state, and attached sources for a Code conversation (#269). */
export const THREAD_SUMMARY = "thread/summary";
export const THREAD_REPO_ATTACH = "thread/repo/attach";
export const THREAD_REPO_DETACH = "thread/repo/detach";
export const THREAD_SOURCE_ADD = "thread/source/add";
export const THREAD_SOURCE_REMOVE = "thread/source/remove";
export const THREAD_SOURCE_OPEN = "thread/source/open";
export const THREAD_GIT_DIFF = "thread/git/diff";
export const THREAD_GIT_COMMIT = "thread/git/commit";
export const THREAD_GIT_PUSH = "thread/git/push";
/** Fork a Code conversation at a message (#266). Idempotent for a given
    `(thread, throughSeq)` — a second click returns the existing child. */
export const THREAD_BRANCH = "thread/branch";
export const SUPERVISOR_STATUS = "supervisor/status";
export const INBOX_RESURFACE = "inbox/resurface";
export const INBOX_LIST = "inbox/list";
/** Mark one Inbox event or all unread Inbox events read (JAB-012). */
export const INBOX_MARK_READ = "inbox/markRead";
/** In-app Kanban Board CRUD methods (JAB-015). */
export const BOARD_LIST = "board/list";
export const BOARD_CREATE = "board/create";
export const BOARD_UPDATE = "board/update";
export const BOARD_DELETE = "board/delete";
/** Whether this build and this Mac can put a card in front of someone who is
    not looking at JaBot, and whether they have said yes (#27). */
export const NOTIFY_STATUS = "notify/status";
export const HARNESS_LIST = "harness/list";
export const HARNESS_INSTALL = "harness/install";
export const HARNESS_DOCTOR = "harness/doctor";
export const TOOLS_LIST = "tools/list";
export const TOOLS_CONNECT = "tools/connect";
export const TOOLS_DISCONNECT = "tools/disconnect";
export const FOLDER_LIST = "folder/list";
export const FOLDER_SCRATCH = "folder/scratch";
export const FOLDER_REGISTER = "folder/register";
export const FOLDER_UPDATE = "folder/update";
/** App-wide preferences (#26). The idle timeout was an env var on the host
    process and the fold default a column default; this is where a person sets
    them. */
export const SETTINGS_GET = "settings/get";
export const SETTINGS_SET = "settings/set";
export const FOLDER_FORGET = "folder/forget";
export const GITHUB_STATUS = "github/status";
/** Hand `gh` a token to hold, so the board can ask GitHub as the user (#28).
    The only request frame in this protocol that carries a secret. */
export const GITHUB_LOGIN = "github/login";
export const CREW_LIST = "crew/list";
export const CREW_CREATE = "crew/create";
export const CREW_UPDATE = "crew/update";
export const CREW_REMOVE = "crew/remove";
/** Pin a bot under Chief, or unpin it (JAB-006). */
export const CREW_PIN = "crew/pin";
/** Put a different bot in a pinned bot's slot (JAB-008). */
export const CREW_REPLACE_PIN = "crew/replacePin";
export const CREW_THREAD = "crew/thread";
export const CREW_DRAFTS = "crew/drafts";
export const CREW_DRAFT_GET = "crew/drafts/get";
export const CREW_DRAFT_SAVE = "crew/drafts/save";
export const CREW_DRAFT_DISMISS = "crew/drafts/dismiss";
/** A draft was submitted, saved, or dismissed. Not a thread envelope. */
export const CREW_DRAFT = "crew/draft";
export const SCHEDULE_LIST = "schedule/list";
export const SCHEDULE_CREATE = "schedule/create";
export const SCHEDULE_UPDATE = "schedule/update";
export const SCHEDULE_REMOVE = "schedule/remove";
export const SCHEDULE_RUN = "schedule/run";
/** The Pull Requests view (#28). `pr/list` is a store read and never touches
    the network; `pr/refresh` is the poll. */
export const PR_LIST = "pr/list";
export const PR_REFRESH = "pr/refresh";
/** Every open pull request the signed-in user wrote — linked to a session here
    or not. The one PR method that needs a login to answer at all. */
export const PR_MINE = "pr/mine";
export const SYNC_RESUME_FROM = "sync/resumeFrom";
/** A new Inbox card on a thread that did *not* resurface — a schedule firing
    on an active standing thread moves nothing in the sidebar (#25). */
export const INBOX_EVENT = "inbox/event";
/** Host-wide hint that a thread was opened, mutated, or changed harness/bot
    participation (JAB-017, JAB-019). */
export const THREAD_CHANGED = "thread/changed";

export interface ThreadChangedParams {
  hostId: string;
  threadId: string;
  kind: string;
  folderId?: string;
  botId?: string;
}

export type RequestId = number | string | null;

export type DeviceRole = "full" | "approver";

/** Why a folded thread came back. `failed` (retry) and `stuck` (wait or
    cancel, process still alive) are deliberately not the same card. */
export type ResurfaceReason = "done" | "failed" | "stuck" | "needs_you";

/** `threads.state`, plus the `deleted` tombstone the UI never lists. */
export type ThreadOverlayState =
  "active" | "folded" | "resurfaced" | "archived" | "deleted";

/** "Wait for Inbox" is a permission policy on a folded thread — auto-allow
    reads, still ask for execute and delete — not a fifth overlay state. */
export type FoldPolicy = "default" | "wait_for_inbox";

/** The process axis, reported next to the overlay state and never folded into
    it: a folded thread that is still `running` is the whole feature. */
export type AcpState = "running" | "idle" | "requires_action" | "unknown";

export type RunLedgerState =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "timed_out"
  | "lost"
  | "needs_you";

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcRequest<T = unknown> {
  jsonrpc: typeof JSONRPC_VERSION;
  id: RequestId;
  method: string;
  params?: T;
}

export interface JsonRpcNotification<T = unknown> {
  jsonrpc: typeof JSONRPC_VERSION;
  method: string;
  params?: T;
}

export interface JsonRpcResponse<T = unknown> {
  jsonrpc: typeof JSONRPC_VERSION;
  id: RequestId;
  result?: T;
  error?: JsonRpcError;
}

export interface DeviceInfo {
  deviceId: string;
  name: string;
  role: DeviceRole;
  createdAt?: string;
}

export interface HelloDevice {
  deviceId?: string;
  name?: string;
  role?: DeviceRole;
}

export interface HelloParams {
  protocolVersion?: number;
  device?: HelloDevice;
  /** Required for a paired device, absent for the local console (#19).
      See `DeviceAuth`. */
  auth?: DeviceAuth;
}

export interface HelloResult {
  protocolVersion: number;
  hostId: string;
  hostName: string;
  hostMode: string;
  version: string;
  platform: string;
  device: DeviceInfo;
  methods: string[];
  notifications: string[];
  /** The subset of `methods` *this* device may call, per the role its
      `paired_devices` row carries (#19's scope, surfaced for #29).

      A phone could hard-code the approver list and the host would still be
      what enforces it — but then the client's idea of what it may do and the
      host's could drift apart in silence, and the symptom would be a button
      that exists and always fails. Empty from a host too old to answer;
      fall back to `methods` in that case. */
  scopedMethods?: string[];
  /** This host proving itself back, on the one arm where that is meaningful:
      a paired device that has just presented a valid `DeviceAuth`. Absent from
      the two colocated arms and from any host too old to answer — which is why
      a client that wants the guarantee has to check for the field's *presence*
      as well as its value. See `HostAuth`. */
  hostAuth?: HostAuth;
  store?: StoreStatus;
  storeError?: string;
}

export interface StoreStatus {
  path: string;
  schemaVersion: number;
  sqliteVersion: string;
  journalMode: string;
  secretsBackend: string;
  harnessCount: number;
  botCount: number;
}

export interface HealthResult {
  version: string;
  platform: string;
  hostMode: string;
  hostId: string;
  protocolVersion: number;
  connected: boolean;
  deviceId?: string;
  store?: StoreStatus;
  storeError?: string;
}

export interface RuntimeSpec {
  effort?: string;
  permissionMode?: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
  installHint?: string;
  /** Host-selected `provider/model` when the harness exposes one. */
  model?: string;
}

/**
 * Steer vs redispatch (#14): what a prompt does to a thread that is already
 * busy. ACP has no mid-turn steering primitive — one turn per session, and the
 * stop reason comes back on the response — so the honest choices are to wait
 * for the turn or to end it first.
 *
 * `reject` is the default on the wire as well as in the host: a client that
 * has not been taught about the queue cannot grow one by accident.
 */
export type PromptMode = "reject" | "queue" | "interrupt";

export interface PromptParams {
  threadId: string;
  content: unknown;
  mode?: PromptMode;
  cwd?: string;
  harnessId?: string;
  runtime?: RuntimeSpec;
}

export interface PromptResult {
  threadId: string;
  acpSessionId: string;
  /** The agent has it. False with `queued` means it is only held. */
  accepted: boolean;
  queued?: boolean;
  /** 1 = next out. Only meaningful while `queued`. */
  queuePosition?: number;
}

export interface ThreadTranscriptParams {
  threadId: string;
  /** Exclusive: only rows above this `seq`. */
  afterSeq?: number;
  /** Newest-N window, still returned oldest-first. */
  limit?: number;
}

/** One `transcript_events` row: the ACP notification exactly as it arrived, so
    a replay and the live stream reduce through the same mapper. */
export interface TranscriptEventView {
  seq: number;
  method: string;
  payload: unknown;
  createdAt: string;
}

/** A prompt the user has sent that the agent has not been given yet. */
export interface QueuedPromptView {
  position: number;
  content: unknown;
  queuedAt: string;
}

export interface ThreadTranscriptResult {
  threadId: string;
  /** The log's head, whether or not it is in `events`. A live client applies
      notifications whose `transcriptSeq` is above this and drops the rest. */
  headSeq: number;
  events: TranscriptEventView[];
  truncated: boolean;
  queued: QueuedPromptView[];
  /** The thread's *open* run, if it has one; absent once it ended. The replay
      is history and cannot say whether the turn it stops in is still going, so
      the ledger's answer travels with it — that is what lets a view mounted
      mid-turn offer Stop instead of reporting the previous turn's outcome. */
  runState?: RunLedgerState;
  /** Emoji the user left on rendered items (#265). Overlay, not events. */
  reactions?: MessageReactionView[];
}

/** One persisted mark on a rendered transcript item. */
export interface MessageReactionView {
  itemId: string;
  emoji: string;
}

/** Toggle `emoji` on `itemId`. A second call with the same triple removes it. */
export interface ThreadReactParams {
  threadId: string;
  itemId: string;
  emoji: string;
}

export interface ThreadReactResult {
  threadId: string;
  itemId: string;
  /** The item's marks after the toggle, in the order they were added. */
  reactions: string[];
}

export interface SessionCancelResult {
  threadId: string;
  cancelled: boolean;
}

/**
 * What became of one answer.
 *
 * `delivered` is the load-bearing field and it is not always `true`: an ask
 * whose adapter died — or whose host was quit and restarted — is still
 * answerable and still recorded, but there is no live ACP call left to hand
 * the answer to.
 */
export interface PermissionReplyResult {
  requestId: string;
  delivered: boolean;
  /** Already resolved before this call — a second click, or one that raced the
      turn being cancelled. The fields below then describe what the *first*
      resolution decided, not what this call asked for. */
  alreadyAnswered: boolean;
  optionId?: string;
  cancelled: boolean;
}

/** An ask nobody has answered yet (#20). */
export interface PendingPermissionView {
  requestId: string;
  threadId: string;
  title: string;
  kind?: string;
  /** The ACP `toolCall` (or whole request) the agent sent, verbatim. */
  subject: unknown;
  /** The ACP options the agent offered, verbatim. A client renders these and
      nothing else: the host never invents an option the agent did not offer. */
  options: unknown;
  createdAt: string;
  /** No live adapter call is waiting on this one — the host that took the ask
      is gone. Answering records the decision; the agent never hears it. */
  stale: boolean;
}

export interface PermissionPendingParams {
  /** One thread, or every thread when absent. */
  threadId?: string;
}

export interface PermissionPendingResult {
  requests: PendingPermissionView[];
}

export interface SessionCancelParams {
  threadId: string;
}

export interface ThreadFoldParams {
  threadId: string;
  /** Omitted keeps the thread's current policy. */
  policy?: FoldPolicy;
}

/** Every lifecycle method that only needs to name a thread. */
export interface ThreadRefParams {
  threadId: string;
}

/** `thread/rename` (JAB-003). Trimmed by the host; empty or over 200
    characters is refused. Answers the thread's state with the new title. */
export interface ThreadRenameParams {
  threadId: string;
  title: string;
}

/** `thread/markRead` (JAB-002). Answers `InboxMarkReadResult`. */
export interface ThreadMarkReadParams {
  threadId: string;
  notificationIds?: string[];
}

/** Fork a Code conversation at a message (#266). */
export interface ThreadBranchParams {
  threadId: string;
  /** Inclusive cut: the child's transcript is the source's log through this
      seq, and nothing after it. */
  throughSeq: number;
}

/** The conversation this thread was forked from (#266). */
export interface BranchedFromView {
  threadId: string;
  title: string;
  throughSeq: number;
}

/** New Chat: the edge into the state machine. Idempotent. */
export interface ThreadOpenParams {
  /** Omitted inherits the Settings default; `""` is an explicit reset to the
      harness's native effort for this session. */
  effort?: string;
  /** Omitted inherits the Settings default; `"default"` overrides a saved mode. */
  permissionMode?: string;
  threadId?: string;
  title: string;
  cwd: string;
  harnessId: string;
  runtime?: RuntimeSpec;
  folderId?: string;
  botId?: string;
  foldPolicy?: FoldPolicy;
  /** Work in the folder's own checkout instead of a fresh worktree (#23).
      Never the default: two threads sharing the user's tree is the collision
      worktrees exist to prevent. New Chat stopped offering it (#92), so this
      is now only for a caller asking for it on the wire. */
  useCheckout?: boolean;
  /** What the thread's branch starts from — a branch, tag or sha. Default is
      `origin/<default branch>`, never the user's possibly-dirty `HEAD`. */
  baseRef?: string;
  /** Host-selected `provider/model` for harnesses that expose one. */
  /** Omitted inherits the saved pin. An empty string explicitly selects Harness default. */
  model?: string;
  /** Additional participating harness ids for multi-harness threads (JAB-019). */
  harnesses?: string[];
}

/** Pick the model for an existing thread. Empty / omitted is the harness default. */
export interface ThreadSetModelParams {
  threadId: string;
  model?: string | null;
}

export interface ThreadSetModelResult {
  threadId: string;
  model?: string;
  /** `live` when the adapter took it; `next_spawn` when it applies on respawn. */
  applied: "live" | "next_spawn" | string;
  detail?: string;
}

export interface RunView {
  id: string;
  seq: number;
  kind: string;
  state: RunLedgerState;
  error?: string;
  acpSessionId?: string;
  startedAt?: string;
  endedAt?: string;
  createdAt: string;
}

/** The receipt #21 compares against on resume; `fingerprint` is the cheap
    equality check and the fields beside it say what drifted. */
export interface ReceiptView {
  acpSessionId: string;
  nativeSessionRef?: string;
  harnessId: string;
  model?: string;
  cwd: string;
  tools: string[];
  permissionMode: string;
  fingerprint: string;
  updatedAt: string;
}

export interface ProcessView {
  connected: boolean;
  acpState: AcpState;
  pendingPermissions: number;
  /** The adapter's pid while one is attached. Diagnostic only — decision #4's
      durability is resume, and a pid does not survive a lid close. */
  pid?: number;
  /** Could `thread/resume` put this conversation back? Needs a stored session,
      a receipt that still matches, and a `cwd` that still exists (#21). */
  resumable: boolean;
  /** Fields that have moved since the session was created, by wire name.
      Non-empty means the stored session is no longer this job, so the next
      prompt starts a new one instead of continuing someone else's. */
  drift?: string[];
}

/** What `thread/resume` managed to do. */
export type ResumeOutcome =
  /** The adapter was still there; nothing needed restoring. */
  | "live"
  /** ACP `session/resume` — context back, no replay. */
  | "resumed"
  /** ACP `session/load` — the agent replayed its history to us. */
  | "loaded"
  /** The receipt no longer matches; resuming would continue a different job. */
  | "drifted"
  /** This thread has never had an ACP session to resume. */
  | "no_session"
  /** The adapter speaks neither `session/resume` nor `session/load`. */
  | "unsupported"
  /** The directory the session was created in is gone. */
  | "cwd_missing";

export interface ThreadResumeResult {
  threadId: string;
  /** True only when a conversation is attached — `outcome` says which way. */
  resumed: boolean;
  outcome: ResumeOutcome;
  acpSessionId?: string;
  drift?: string[];
  /** One sentence to show. Present whenever the outcome is not a plain
      success: "could not resume" with no reason sends users to the wrong fix. */
  detail?: string;
  /** The thread as it stands afterwards, so a resume is one round trip. */
  state: ThreadStateResult;
}

/** One adapter the supervisor is holding open. */
export interface LiveAdapterView {
  threadId: string;
  pid: number;
  harnessId: string;
  acpSessionId?: string;
  acpState: AcpState;
  /** Milliseconds since the adapter last said anything. */
  idleMs: number;
  pendingPermissions: number;
  /** Which adapter processes may be shared (#13). Two live threads with the
      same key could have been one process; today they are not, and this says
      so out loud rather than implying pooling that does not exist. */
  profileKey: string;
}

/** What the boot pass did to one run left open by a host that stopped. */
export interface BootNoteView {
  threadId: string;
  runId?: string;
  /** The run state the previous host left behind. */
  was: RunLedgerState;
  /** What it was moved to. Always terminal: nothing is reporting on it. */
  now: RunLedgerState;
  resurfacedAs?: ResurfaceReason;
  detail: string;
}

export interface SupervisorStatusResult {
  hostId: string;
  /** When this host process came up. Every `boot` note belongs to it. */
  bootedAt: string;
  liveAdapters: LiveAdapterView[];
  /** The reconciliation this launch performed — RAM, and rightly so: its
      durable half is already in `runs` and `inbox_events`. */
  boot: BootNoteView[];
  /** Grace before an idle adapter on an unwatched thread is closed. 0 = off. */
  idleEvictAfterMs: number;
  /** Unaccounted wall time that counts as a machine sleep. */
  sleepGapThresholdMs: number;
  /** Sleeps this host has noticed since it started. */
  sleepsObserved: number;
}

export interface ThreadStateResult {
  threadId: string;
  title: string;
  state: ThreadOverlayState;
  foldPolicy: FoldPolicy;
  resurfacedReason?: ResurfaceReason;
  cwd: string;
  /** The spawn record (#16, setup-porting §19): where this thread works,
      stamped when it was opened and never re-derived. It outlives the folder it
      was copied from — a thread whose folder has been forgotten still knows its
      checkout. */
  repoRoot?: string;
  /** `owner/name`. */
  repo?: string;
  forgeHost?: string;
  branch?: string;
  /** The host-owned git worktree this thread works in (#23), when it has one.
      Absent for every thread that is not a code thread — a worker's standing
      thread, a folder that is not a checkout, the "use my own checkout" opt-out
      — and absent again once the thread has been archived or deleted and its
      tree collected. */
  worktreePath?: string;
  /** Which machine opened it. One host in MVP1; recorded so a second never
      has to guess. */
  hostId?: string;
  harnessId: string;
  /** All participating harnesses on this thread in first-seen order (JAB-019). */
  harnesses?: string[];
  /** Host-selected model from `runtime_json`, when one is pinned. */
  model?: string;
  folderId?: string;
  botId?: string;
  acpSessionId?: string;
  lastStopReason?: string;
  lastError?: string;
  foldedAt?: string;
  resurfacedAt?: string;
  archivedAt?: string;
  deletedAt?: string;
  process: ProcessView;
  latestRun?: RunView;
  runs: RunView[];
  receipt?: ReceiptView;
  /** The most recent handoff onto this thread (#24). Absent for every thread
      the human started themselves, which is most of them. */
  handoff?: HandoffView;
  /** Where this conversation was forked from (#266). Absent unless this
      thread is a branch of another Code chat. */
  branchedFrom?: BranchedFromView;
  /** The pull requests this thread opened (#28). Absent when it opened none,
      which is every thread that is not a code thread and most that are. */
  pullRequests?: PullRequestView[];
  unread: number;
}

/** Repositories, Git state, and attached sources for one conversation (#269). */
export interface ThreadSummaryResult {
  threadId: string;
  selectedRepoId: string;
  repositories: ThreadRepoSummary[];
  sources: ThreadSourceView[];
  availableFolders: ThreadRepoChoice[];
}

export interface ThreadRepoSummary {
  id: string;
  name: string;
  primary: boolean;
  environment: string;
  isGit: boolean;
  available: boolean;
  status: "ok" | "unavailable" | "empty" | "not_git" | string;
  branch?: string;
  additions?: number;
  deletions?: number;
  path?: string;
  repo?: string;
  forgeHost?: string;
  defaultBranch?: string;
  compareUrl?: string;
  pullRequestUrl?: string;
  pullRequestNumber?: number;
}

export interface ThreadRepoChoice {
  folderId: string;
  name: string;
  path: string;
  isGit: boolean;
}

export interface ThreadSourceView {
  id: string;
  name: string;
  kind: "file" | "image" | string;
  path: string;
  mime?: string;
  available: boolean;
}

export interface ThreadRepoParams {
  threadId: string;
  folderId: string;
}

export interface ThreadSourceAddParams {
  threadId: string;
  path: string;
}

export interface ThreadSourceRefParams {
  threadId: string;
  sourceId: string;
}

export interface ThreadSourceOpenResult {
  opened: boolean;
}

export interface ThreadGitParams {
  threadId: string;
  repoId?: string;
}

export interface ThreadGitCommitParams {
  threadId: string;
  repoId?: string;
  message: string;
}

export interface ThreadGitDiffResult {
  repoId: string;
  additions: number;
  deletions: number;
  files: ThreadGitFile[];
  patch?: string;
  compareUrl?: string;
}

export interface ThreadGitFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
}

export interface ThreadGitPushResult {
  ok: boolean;
  detail?: string;
  compareUrl?: string;
}

/** How a bot dispatched work: onto a crew member's standing thread, or into a
    fresh coding thread in a folder. */
export type HandoffKind = "handoff" | "code_session";

/** Where a thread's work came from, when a bot sent it rather than the human
    (#24). Chief routes by handing off, and without this the human reading that
    thread tomorrow cannot tell whether they asked for it or Chief did. */
export interface HandoffView {
  handoffId: string;
  kind: HandoffKind;
  task: string;
  context?: string;
  fromThreadId?: string;
  fromBotId?: string;
  /** Resolved for display. Absent once the sending bot has been removed — the
      trail survives the crew member. */
  fromBotName?: string;
  /** Whether the task actually reached an agent. A handoff to a bot whose
      harness is not installed is still a real handoff; this is what says
      nobody heard it, and `detail` says why. */
  dispatched: boolean;
  detail?: string;
  createdAt: string;
}

export interface InboxListParams {
  limit?: number;
  includeDismissed?: boolean;
}

export interface InboxEventView {
  id: string;
  threadId: string;
  threadTitle: string;
  threadState: ThreadOverlayState;
  /** Whose thread this is, when it is a bot's. Absent for a code thread,
      which is most of them — an Inbox row is about a *thread*, and only some
      threads belong to a crew member. */
  botId?: string;
  kind: string;
  title: string;
  summary: string;
  runId?: string;
  payload?: unknown;
  createdAt: string;
  readAt?: string;
  dismissedAt?: string;
}

/** Still Sleeping is a projection of `threads.state = folded`, not an event. */
export interface SleepingThreadView {
  threadId: string;
  title: string;
  /** As on {@link InboxEventView}: whose thread this is, when it is a bot's. */
  botId?: string;
  foldPolicy: FoldPolicy;
  foldedAt?: string;
  runState?: RunLedgerState;
  acpState: AcpState;
}

export interface InboxListResult {
  events: InboxEventView[];
  sleeping: SleepingThreadView[];
  unread: number;
  /** Stable IDs of non-`inbox_events` notifications persisted as read (JAB-012). */
  readIds?: string[];
  /** Owning bot for every live bot thread, keyed by thread id (JAB-007).
      Complete, so an ask on a folderless standing thread still resolves to
      its bot. Absent from an older host. */
  threadBots?: Record<string, string>;
}

/** Which tier of the catalog a card came from (#13): compiled-in card,
    compiled-in preset, or user JSON. Tiers 1 and 2 have reserved ids. */
export type HarnessTier = "shipped" | "preset" | "custom";

/** How many chats one adapter process may carry. Hermes multiplexes chats onto
    one process per profile; Claude and Codex get a process per thread. */
export type SessionScope = "thread" | "profile";

/** Why a harness is not ready. Each value is a different fix — which is the
    whole point of the Doctor, since "not installed" is wrong five times in six. */
export type HarnessStatus =
  | "ready"
  | "cli_missing"
  | "adapter_missing"
  | "adapter_outdated"
  | "logged_out"
  | "invalid_config"
  | "daemon_not_running"
  | "unknown";

/** A catalog row as a New Chat / crew-editor card. */
export interface HarnessCardView {
  models?: string[];
  effortLevels?: string[];
  permissionModes?: string[];
  id: string;
  label: string;
  blurb: string;
  /** Accent colour token, e.g. `var(--h-claude)`. */
  accent: string;
  tier: HarnessTier;
  command: string;
  args: string[];
  installHint?: string;
  installUrl?: string;
  /** What the harness supports, including verbs it does not advertise. */
  capabilityNotes?: string;
  sessionScope: SessionScope;
  /** Reserved ids cannot be shadowed by a user file. */
  reserved: boolean;
  /** New Chat / bot editor can offer a provider/model picker. */
  supportsModels?: boolean;
  /** Catalog-declared ACP capabilities. Resume is still negotiated. */
  declaredCapabilities?: string[];
  /** Why concurrent account profiles cannot isolate this harness. */
  accountIsolation?: string;
  /** What this card is willing to claim. Absent means unverified. */
  capabilities?: HarnessCapabilitiesView;
}

/** Declared harness capabilities, as the catalog is willing to advertise them. */
export interface HarnessCapabilitiesView {
  streaming: boolean;
  toolEvents: boolean;
  permissions: boolean;
  cancel: boolean;
  resume: boolean;
  notes?: string;
}

/** A tier-3 file that did not make it into the catalog, and why. */
export interface CatalogIssue {
  file: string;
  reason: string;
}

export interface HarnessListResult {
  harnesses: HarnessCardView[];
  issues: CatalogIssue[];
}

export interface HarnessDoctorParams {
  /** Probe one card instead of the catalog. */
  harnessId?: string;
  /** Also spawn each ready adapter and run the ACP handshake — the only way
      to learn which protocol version it really speaks. */
  deep?: boolean;
}

export interface HarnessReport {
  id: string;
  label: string;
  tier: HarnessTier;
  status: HarnessStatus;
  ready: boolean;
  /** One sentence naming what was found, in the user's terms. */
  detail: string;
  remedy?: string;
  /** The absolute path that resolved, when one did. */
  command?: string;
  args: string[];
  installHint?: string;
  installUrl?: string;
  elapsedMs: number;
  /** `provider/model` lines the Doctor's models probe printed. */
  models?: string[];
  /** Last model this machine picked for this harness. */
  lastModel?: string;
  capabilities?: HarnessCapabilitiesView;
}

export interface HarnessDoctorResult {
  reports: HarnessReport[];
  issues: CatalogIssue[];
  /** The PATH the probes searched. "It works in my terminal" is a PATH the app
      never inherited, and this is how the user can see the difference. */
  path: string[];
}

/** How a catalog tool reaches its provider (#18). `harness_execute` is
    Terminal, and it can never become an `mcpServers` entry. */
export type ToolTransport = "http" | "stdio" | "harness_execute";

/** What the bot editor's chip says. Each value is a different next action,
    which is why "not working" is not one of them. */
export type ToolConnectionStatus =
  "connected" | "needs_auth" | "connecting" | "error" | "missing";

/** A catalog entry with today's connection status. */
export interface ToolCardView {
  id: string;
  label: string;
  blurb: string;
  transport: ToolTransport;
  /** False for Terminal: allowlisting it can never produce an MCP server. */
  mcp: boolean;
  /** The grant this tool draws on — Gmail, Calendar and Drive share one. */
  provider?: string;
  providerLabel?: string;
  scopes: string[];
  status: ToolConnectionStatus;
  /** One sentence for the chip: which account, or what went wrong. */
  detail?: string;
  account?: string;
  expiresAt?: string;
  /** Only while a consent window is open — the page to send the user to. */
  authorizeUrl?: string;
  redirectUri?: string;
  docsUrl: string;
}

export interface ToolListResult {
  tools: ToolCardView[];
}

export interface ToolRefParams {
  toolId: string;
}

/** `tools/connect` returns as soon as the flow is running, not when the user
    has finished signing in. Poll `tools/list` for `authorizeUrl` and for the
    outcome. */
export interface ToolConnectResult {
  toolId: string;
  provider: string;
  status: ToolConnectionStatus;
  authorizeUrl?: string;
  redirectUri: string;
  /** The other chips this one grant covers. */
  affects: string[];
}

export interface ToolDisconnectResult {
  toolId: string;
  provider: string;
  disconnected: boolean;
  /** Every chip that just lost its grant: there was only ever one login. */
  affects: string[];
}

/** A folder's `origin`, split the way `gh` splits it (#16). Absent when the
    directory has no remote, or one no forge claims — both still work as
    folders; only the PR surface skips them. */
export interface FolderOriginView {
  url: string;
  /** `github.com`, a GHES hostname, `gitlab.com`. Never assumed. */
  host: string;
  owner: string;
  name: string;
  /** `owner/name` — one spelling for `gh --repo`, `thread_prs.repo` and the PR
      view, so they cannot disagree about what this repository is called. */
  repo: string;
}

/** A sidebar row under a folder: the `threads` columns the list needs, plus
    the state of the latest run. */
export interface FolderThreadView {
  threadId: string;
  folderId?: string;
  botId?: string;
  /** All bots associated with this thread (own `botId` + handoffs) (JAB-018). */
  botIds?: string[];
  harnessId: string;
  /** All participating harnesses on this thread in first-seen order (JAB-019). */
  harnesses?: string[];
  title: string;
  state: ThreadOverlayState;
  foldPolicy: FoldPolicy;
  runState?: RunLedgerState;
  preview?: string;
}

/** One registered local directory (#16) — a repo, not a group of them. */
export interface FolderView {
  folderId: string;
  /** Ours to display and rename. The directory keeps its own name. */
  name: string;
  path: string;
  /** What a thread in this folder starts in: the repository root when there is
      one, else the registered path. Resolved by the host so the renderer does
      not re-derive the rule, and so #23 has one thing to swap for a worktree. */
  cwd: string;
  repoRoot?: string;
  /** False for a directory git does not claim. Legal: threads run, the PR view
      skips it, and the sidebar says so. */
  isGit: boolean;
  origin?: FolderOriginView;
  defaultBranch?: string;
  /** Optional per-folder setup for a fresh worktree (#23 runs it). */
  setupCommand?: string;
  /** Gitignored files a fresh worktree needs — `.env` and friends (#23). */
  filesToCopy: string[];
  sortOrder: number;
  /** Active and resurfaced threads only: a folded thread is not listed, which
      is the promise fold makes. */
  threads: FolderThreadView[];
}

export interface FolderListResult {
  folders: FolderView[];
  /** Active and resurfaced non-standing threads without a registered folder (JAB-017). */
  unfolderedThreads?: FolderThreadView[];
  /** Archived non-standing threads, foldered or unfoldered (JAB-018). */
  archivedThreads?: FolderThreadView[];
}

export interface FolderScratchResult {
  path: string;
}

/** Register a directory the user picked. The host probes git once, here. */
export interface FolderRegisterParams {
  /** Absolute, or `~`-relative. The host canonicalises it. */
  path: string;
  /** Defaults to the directory's basename, and stays editable after. */
  name?: string;
  setupCommand?: string;
  filesToCopy?: string[];
}

/** A patch: an omitted field is left alone, an empty `setupCommand` clears it. */
export interface FolderUpdateParams {
  folderId: string;
  name?: string;
  setupCommand?: string;
  filesToCopy?: string[];
  /** Ask git again — a remote added or re-pointed since registration. */
  refresh?: boolean;
}

/** Every app-wide preference, in one answer (#26).
 *
 * Whole rather than partial on the way out, including from `settings/set`, so
 * the renderer never merges a patch into what it thought it had. */
export interface HarnessDefault {
  model?: string;
  effort?: string;
  permissionMode?: string;
}
export interface SettingsView {
  harnessDefaults?: Record<string, HarnessDefault>;
  playfulGreetings?: boolean;
  confirmedHosts?: string[];
  optedInHosts?: string[];
  disabledHarnessIds?: string[];
  /** The stuck backstop's silence threshold. Always the value in force, so a
      host running under `JABOT_IDLE_TIMEOUT_MS` reports what it is using. */
  idleTimeoutMs: number;
  /** What a new thread's fold policy starts as. */
  defaultFoldPolicy: FoldPolicy;
  /** The env var is in force, so the control on screen is not the one
      deciding. Only a test or a developer sets it, and both would rather be
      told than quietly ignored. */
  idleTimeoutFromEnv: boolean;
}

/** A patch: an absent field is "leave it alone", the same reading
    `folder/update` gives its own. */
export interface SettingsSetParams {
  harnessDefaults?: Record<string, HarnessDefault>;
  playfulGreetings?: boolean;
  confirmedHosts?: string[];
  optedInHosts?: string[];
  disabledHarnessIds?: string[];
  idleTimeoutMs?: number;
  defaultFoldPolicy?: FoldPolicy;
}

export interface FolderRefParams {
  folderId: string;
}

/** Forgetting a folder removes the sidebar row, never the directory. */
export interface FolderForgetResult {
  folderId: string;
  forgotten: boolean;
  /** Threads that lost their folder and kept everything else — their cwd and
      their repo were stamped on them at spawn. */
  detachedThreads: number;
}

export interface GithubStatusParams {
  /** Defaults to `github.com`. GHES folders pass their `origin` host. */
  host?: string;
}

/** Whether the host can act as the user on GitHub, and as whom.
 *
 * There is no token here and there never will be: MVP auth is the user's own
 * `gh` login, read on demand by the host (#16). `installed` and `authenticated`
 * are separate because they have different remedies. */
export interface GithubStatusResult {
  installed: boolean;
  authenticated: boolean;
  host: string;
  account?: string;
  detail: string;
  remedy?: string;
  /** Where `gh` resolved from, so "it works in my terminal" is comparable. */
  ghPath?: string;
}

/** Sign in: one token, one host, one direction.
 *
 * The token travels exactly once, on this call. The host hands it to `gh` and
 * forgets it — nothing gives it back, and the result is the same three-fact
 * status a probe answers with, because "who am I signed in as" is the only
 * question left afterwards. Never log this object. */
export interface GithubLoginParams {
  /** Defaults to `github.com`. GHES folders pass their `origin` host. */
  host?: string;
  /** A GitHub token the user created. Never stored by JaBot. */
  token: string;
}

/** A `bots` row as the crew grid and the bot editor see it (#17).
 *
 * `tools` is the parsed allowlist, not the stored JSON text. The editor **is**
 * this record: what it saves is what the next session is spawned with. */
export interface BotView {
  botId: string;
  name: string;
  /** A colour token the renderer can render — `BotColor` in `components/types`.
      The host keeps the vocabulary closed, so this cast is safe. */
  color: string;
  /** The bot's uploaded icon as a `data:` URL, absent when it has none. The
      host re-checks the shape and the size on the way in, so what comes back
      out is something an `<img src>` can be handed. */
  image?: string;
  /** Persona / system prompt, also mirrored to `instructions.md` in the bot's
      memory directory where the session can read it. */
  instructions: string;
  /** MCP catalog ids, plus host-tool ids for Chief (#6, #18). */
  tools: string[];
  harnessId: string;
  /** Exactly one bot has this, it is seeded, and `crew/remove` refuses it. */
  isChief: boolean;
  /** Which pack's fields were copied when this bot was added. History, not a
      link: nothing ever reads back through it. */
  templateId?: string;
  /** The bot's own directory — `instructions.md`, `MEMORY.md`, and the cwd a
      worker's standing thread runs in. Absent on a host with no data dir. */
  memoryDir?: string;
  sortOrder: number;
  /** The bot's slot under Chief, `0` first; absent when not pinned (JAB-006).
      `crew/list` already answers in slot order. */
  pinnedOrder?: number;
  /** Cards waiting on this bot's standing thread — the red dot on its blob
      (#22, #24). The same projection `inbox/list` badges the sidebar with,
      grouped by bot, so the two readings cannot disagree. `crew/create` and
      `crew/update` answer 0. */
  unread: number;
  /** Distinct threads with something unread — cards or open asks — that this
      bot owns: the `(N)` in "Mark all bot threads as read (N)" (JAB-007).
      `unread` counts cards, so two on one thread would read as two. Only
      `crew/list` fills it; absent from an older host. */
  unreadThreads?: number;
  /** The last thing said in this bot's standing thread, as one line — the
      second line of its sidebar chat row. Absent for a bot nobody has talked
      to yet, and absent from an older host, which reads the same: the row
      falls back to the bot's own persona. */
  preview?: string;
  createdAt: string;
  updatedAt: string;
}

/** A shipped template pack: a bot record without an identity (#6). Adding one
    copies these fields; there is no live link back. */
export interface BotTemplateView {
  templateId: string;
  name: string;
  color: string;
  instructions: string;
  tools: string[];
  harnessId: string;
}

/** One of Chief's host tools (#6). Not MCP, so not in `tools/list` — but the
    crew grid still has to name it rather than print `handoff_to_bot`. */
export interface CrewHostToolView {
  id: string;
  label: string;
  blurb: string;
}

export interface CrewListResult {
  bots: BotView[];
  templates: BotTemplateView[];
  hostTools: CrewHostToolView[];
}

/** Add a bot. Every field is optional: a `templateId` supplies whatever the
    caller does not, and the result is a snapshot either way. */
export interface CrewCreateParams {
  templateId?: string;
  name?: string;
  color?: string;
  instructions?: string;
  tools?: string[];
  harnessId?: string;
  /** A `data:` URL for the bot's icon. Refused if it is not one, or if it is
      bigger than the host's cap. */
  image?: string;
}

/** A patch: an omitted field is left alone, so changing a harness cannot
    silently discard the instructions the user typed. */
export interface CrewUpdateParams {
  botId: string;
  name?: string;
  color?: string;
  instructions?: string;
  tools?: string[];
  harnessId?: string;
  /** The icon, in the patch's own three-way spelling: omitted leaves the
      picture alone, a `data:` URL replaces it, and `""` takes it away and puts
      the colour mark back. */
  image?: string;
}

export interface CrewRefParams {
  botId: string;
}

/** `crew/pin` (JAB-006). Idempotent both ways. */
export interface CrewPinParams {
  botId: string;
  pinned: boolean;
}

/** `crew/replacePin` (JAB-008): `withBotId` takes `botId`'s slot. A pinned
    replacement trades places; an unpinned one bumps `botId` out of the pins. */
export interface CrewReplacePinParams {
  botId: string;
  withBotId: string;
}

/** Both pin methods answer every pinned bot id in slot order. */
export interface CrewPinResult {
  pinned: string[];
}

/** `bot/markRead` (JAB-007). `notificationIds` are synthesized bell rows for
    this bot's threads that `inbox_events` does not hold. */
export interface BotMarkReadParams {
  botId: string;
  notificationIds?: string[];
}

/** A reviewable bot proposal (#237). `botId` is present only after Save. */
export interface BotDraftView {
  draftId: string;
  requestKey: string;
  status: string;
  revision: number;
  name: string;
  instructions: string;
  tools: string[];
  harnessId: string;
  color: string;
  templateId?: string;
  sourceBotId: string;
  sourceBotName?: string;
  sourceThreadId?: string;
  botId?: string;
  nameWarning?: string;
  staleReason?: string;
  workspaceWarning?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CrewDraftsResult {
  drafts: BotDraftView[];
}

export interface CrewDraftGetParams {
  draftId?: string;
  requestKey?: string;
  sourceBotId?: string;
}

export interface CrewDraftSaveParams {
  draftId: string;
  revision: number;
  name?: string;
  instructions?: string;
  tools?: string[];
  harnessId?: string;
  color?: string;
}

export interface CrewDraftDismissParams {
  draftId: string;
  revision: number;
}

export interface CrewDraftSaveResult {
  draft: BotDraftView;
  bot: BotView;
  runStarted: boolean;
}

export interface CrewDraftEventParams {
  draftId: string;
  status: string;
  name: string;
  sourceBotId: string;
  sourceBotName?: string;
  sourceThreadId?: string;
  botId?: string;
}

/** Removing a bot takes the row, never the directory: its markdown memory
    outlives it, the same way forgetting a folder leaves the checkout alone. */
export interface CrewRemoveResult {
  botId: string;
  removed: boolean;
  /** Threads that lost their bot and kept everything else — their cwd,
      harness and runtime were stamped on them at spawn. */
  detachedThreads: number;
  memoryDir?: string;
}

export interface PermissionReplyParams {
  requestId: string;
  deviceId: string;
  optionId?: string;
  cancelled?: boolean;
}

export interface ResumeFromParams {
  threadId: string;
  seq: number;
}

export interface LoggedEvent {
  seq: number;
  method: string;
  params: unknown;
}

export interface ResumeFromResult {
  threadId: string;
  headSeq: number;
  events: LoggedEvent[];
}

export interface Envelope {
  hostId: string;
  threadId: string;
  seq: number;
}

export interface SessionUpdateParams extends Envelope {
  acp: unknown;
  /** Where this event landed in `transcript_events`. `seq` on the envelope
      orders notifications; this orders the durable log, and only this one can
      be compared with `thread/transcript`'s `headSeq`. Absent on a host with
      no store — which is also a host with nothing to hydrate from. */
  transcriptSeq?: number;
}

export interface PermissionAskParams extends Envelope {
  requestId: string;
  subject: unknown;
  options: unknown;
}

export interface PermissionResolvedParams extends Envelope {
  requestId: string;
  deviceId: string;
  optionId?: string;
  cancelled?: boolean;
}

/**
 * What sort of ask a pending record is (#298). `permission` is the only kind
 * `permission/pending` lists and the fold policy may answer; the other two
 * are Cursor's blocking extensions, listed by `interaction/pending`.
 */
export type AskKind = "permission" | "question" | "plan";

/**
 * How a question or plan was settled. The first five are a human's (or the
 * turn's, for `cancelled`); `expired` and `unavailable` are the host's, written
 * when nobody could answer — the turn ended, or the process that asked is gone.
 */
export type InteractionOutcome =
  | "answered"
  | "skipped"
  | "accepted"
  | "rejected"
  | "cancelled"
  | "expired"
  | "unavailable";

/** One question's answer, in the shape the agent reads back. */
export interface QuestionAnswer {
  questionId: string;
  selectedOptionIds: string[];
}

export interface InteractionReplyParams {
  requestId: string;
  deviceId: string;
  /** `answered` (with `answers`) or `skipped` for a question; `accepted` or
      `rejected` for a plan; `cancelled` for either. */
  outcome: InteractionOutcome;
  answers?: QuestionAnswer[];
  reason?: string;
}

/** Same contract as `PermissionReplyResult`: `delivered` says whether an
    agent heard it, `alreadyAnswered` that an earlier resolution stands. */
export interface InteractionReplyResult {
  requestId: string;
  delivered: boolean;
  alreadyAnswered: boolean;
  outcome: InteractionOutcome;
  state: string;
}

/** A question or plan nobody has settled, as a client draws it (#298). */
export interface InteractionView {
  requestId: string;
  threadId: string;
  ask: AskKind;
  /** The ACP method it arrived on. Diagnostics; never dispatched on. */
  method: string;
  title: string;
  /** The typed request — questions and options, or the plan and its todos —
      as the host read it. Only what the schema names. */
  request: unknown;
  createdAt: string;
  /** No live adapter call is waiting on this one. Unlike a permission, a
      stale question is not answerable — the host closes it as `unavailable`
      as soon as it knows. */
  stale: boolean;
}

export interface InteractionPendingParams {
  threadId?: string;
}

export interface InteractionPendingResult {
  requests: InteractionView[];
}

export interface InteractionAskParams extends Envelope {
  requestId: string;
  ask: AskKind;
  method: string;
  title: string;
  request: unknown;
}

export interface InteractionResolvedParams extends Envelope {
  requestId: string;
  /** The device that settled it, or `host` when nobody could. */
  deviceId: string;
  outcome: InteractionOutcome;
  answers?: QuestionAnswer[];
  reason?: string;
  delivered: boolean;
}

export interface InboxResurfaceParams extends Envelope {
  reason: ResurfaceReason;
  /** The card copy written in the same transaction (#15). Optional: the boot
      restate path re-announces a row it did not re-read, and a client written
      against the original three fields must keep parsing. */
  title?: string;
  summary?: string;
}

export interface InboxEventParams extends Envelope {
  /** `inbox_events.kind` — `done`, `failed`, and the rest of the closed list. */
  kind: string;
  title: string;
  summary: string;
}

// ---- Native notifications (#27) ---------------------------------------

/** `unsupported` is not a refusal: it is a Linux build or any host that is
    neither macOS nor Windows, none of which has a banner API to ask.
    Windows reports a real toast backend (#284), not this value. */
export type NotifyAuthorization =
  "granted" | "denied" | "notDetermined" | "unsupported";

/** What `notify/status` answers. Every field is informational — no answer here
    changes whether an Inbox card was written, because the card is written
    first and always (decision #5). */
export interface NotifyStatusResult {
  supported: boolean;
  authorization: NotifyAuthorization;
  /** The `inbox_events.kind` values that produce a banner — the noise budget,
      readable rather than buried in the host source. */
  kinds: string[];
}

/** The payload of {@link NOTIFICATION_ACTIVATED_EVENT}. */
export interface NotificationActivated {
  threadId: string;
  kind: string;
}

// ---- Schedules (#25) --------------------------------------------------
//
// A schedule belongs to a bot and runs on that bot's standing thread. `cron` is
// evaluated in the Mac's *local* time — "9am" has to keep meaning 9am after the
// clocks change — while every timestamp below is UTC, like every other
// timestamp this host emits.

/** What happens to an occurrence whose time passed while JaBot was closed.
    `once` runs the most recent one and drops the rest; `skip` runs none. There
    is deliberately no policy that replays a backlog. */
export type CatchUpPolicy = "once" | "skip";

/** `schedule_fires.state`. `dispatched` is the only non-final one. */
export type ScheduleFireState =
  "dispatched" | "skipped" | "failed" | "delivered";

export interface ScheduleFireView {
  fireId: string;
  scheduleId: string;
  threadId?: string;
  runId?: string;
  /** The occurrence this fire is for. */
  dueAt: string;
  /** When the host actually got to it. Hours later than `dueAt` if the Mac was
      shut in between — which is the only place catch-up is visible. */
  firedAt: string;
  state: ScheduleFireState;
  caughtUp: boolean;
  /** Occurrences dropped in favour of (or alongside) this one. */
  skippedCount: number;
  detail?: string;
  deliveredAt?: string;
}

export interface ScheduleView {
  scheduleId: string;
  botId: string;
  botName: string;
  name: string;
  cron: string;
  prompt: string;
  enabled: boolean;
  catchUp: CatchUpPolicy;
  /** Absent for a disabled schedule: it owes nothing. */
  nextRunAt?: string;
  lastRunAt?: string;
  /** The bot's standing thread, once a fire has opened one. */
  threadId?: string;
  lastFire?: ScheduleFireView;
  recentFires: ScheduleFireView[];
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleListResult {
  schedules: ScheduleView[];
}

export interface ScheduleCreateParams {
  botId: string;
  name: string;
  /** 5-field cron, 6 with a leading seconds field, or an `@daily` shorthand.
      Refused at the door if it does not parse. */
  cron: string;
  prompt: string;
  enabled?: boolean;
  catchUp?: CatchUpPolicy;
}

/** A patch: an omitted field is left alone, so flipping the switch cannot
    silently discard the prompt the user typed. */
export interface ScheduleUpdateParams {
  scheduleId: string;
  name?: string;
  cron?: string;
  prompt?: string;
  enabled?: boolean;
  catchUp?: CatchUpPolicy;
}

export interface ScheduleRefParams {
  scheduleId: string;
}

export interface ScheduleRemoveResult {
  scheduleId: string;
  removed: boolean;
}

export interface ScheduleRunResult {
  scheduleId: string;
  fire: ScheduleFireView;
}

export const RPC_ERROR = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  PROTOCOL_MISMATCH: -32000,
  UNIMPLEMENTED: -32001,
  HELLO_REQUIRED: -32002,
  UNPAIRED_DEVICE: -32003,
  HARNESS_UNAVAILABLE: -32004,
  ILLEGAL_TRANSITION: -32005,
  THREAD_NOT_FOUND: -32006,
  STORE_UNAVAILABLE: -32007,
  /** A prompt arrived while the thread's run was still in flight (#15). */
  RUN_IN_FLIGHT: -32008,
  /** This directory, or the checkout it belongs to, is already a folder (#16).
      `data.folderId` is the one that already has it. */
  FOLDER_EXISTS: -32009,
  /** Chief is the one crew seat the product assumes exists (#6, #17).
      `data.botId` is the bot that was refused. */
  CHIEF_REQUIRED: -32010,
  /** The thread's worktree could not be created (#23), so the thread was not
      opened at all. New Chat keeps the draft and shows the host's own sentence,
      which is the useful one — the repository is what has to change. */
  WORKTREE_FAILED: -32011,
  /** The thread's working directory is gone — unmounted, moved, or a worktree
      removed under a folded thread (#21). `session/prompt` refuses rather than
      spawning the agent in whatever directory JaBot itself was launched from.
      `data.cwd` is the path that is missing. */
  CWD_MISSING: -32012,
  /** The pairing handshake did not complete (#19). `data.reason` is coarse on
      purpose — `unknown`, `expired`-shaped, `credential`, `proof`, `claimed`,
      `sas`, `vault` — so the host cannot be used as an oracle while somebody
      grinds an eight-character code. `sas` is the one to draw loudly: the two
      safety numbers disagreed, which is what a man in the middle looks like. */
  PAIRING_FAILED: -32013,
  /** A paired device called something its role does not cover (#19). The role
      comes from the host's `paired_devices` row, checked on every request, so
      this can also appear mid-session after a device is narrowed or revoked.
      `data.role` and `data.method` say which. */
  DEVICE_SCOPE: -32014,
  /** A draft retry or Save raced another writer (#237). */
  DRAFT_CONFLICT: -32015,
} as const;

// ---- Device pairing (#19) --------------------------------------------
//
// The handshake lives in `src-tauri/src/host/pairing/`. Its module docs are
// the authority on what it guarantees; the derivations a client needs are on
// `PairingClaimParams` below and in `protocol/methods.rs`.

export const PAIRING_START = "pairing/start";
export const PAIRING_CLAIM = "pairing/claim";
export const PAIRING_CONFIRM = "pairing/confirm";
export const PAIRING_CANCEL = "pairing/cancel";
export const PAIRING_STATUS = "pairing/status";
export const DEVICE_LIST = "device/list";
export const DEVICE_REVOKE = "device/revoke";

/** Proof that a paired device holds the token its pairing derived.

    `mac = HMAC-SHA256(deviceToken, H["jabot/hello/v1", hostId, deviceId,
    protocolVersion, counter])`, hex. `counter` must be strictly greater than
    the last one the host accepted for this device — the replay guard, and the
    reason a captured frame is not a credential. Absent for the local console,
    which is implicitly paired because it spawned the host. */
export interface DeviceAuth {
  counter: number;
  mac: string;
}

/** Proof that the answering host holds the same token — the mirror of
    `DeviceAuth`, returned on `host/hello` to a device that has just proved
    itself.

    `mac = HMAC-SHA256(deviceToken, H["jabot/hello/host/v1", hostId, deviceId,
    protocolVersion, counter])`, hex, over the same framing and with the *same
    counter the device sent*, so the proof answers that one hello and cannot be
    lifted onto another.

    The separator differs from `DeviceAuth`'s deliberately. The token is
    shared, so a host answering under `jabot/hello/v1` would return a value the
    device could have computed itself — no proof at all, and replayable as a
    *device* proof by anyone who saw the reply.

    Absent for the local console, which is implicitly paired because it spawned
    the host and has no token to check one against. A device that expects a
    proof must therefore treat an absent `hostAuth` as a failure and not as
    consent. */
export interface HostAuth {
  counter: number;
  mac: string;
}

export interface PairingStartParams {
  /** Seconds the offer stays scannable. The host clamps it. */
  ttlSecs?: number;
}

/** Returned exactly once, by the call that creates the offer. No list method
    ever hands `secret` or `code` back — a live capability is not something to
    be able to re-read. */
export interface PairingStartResult {
  pairingId: string;
  hostId: string;
  hostName: string;
  hostFingerprint: string;
  hostNonce: string;
  secret: string;
  /** Eight Crockford characters, for a host with no screen to draw a QR on. */
  code: string;
  expiresAt: string;
  /** The exact string to encode in the QR. */
  qrPayload: string;
}

/** What `qrPayload` parses to. */
export interface PairingQr {
  v: number;
  hostId: string;
  hostName: string;
  hostFingerprint: string;
  pairingId: string;
  hostNonce: string;
  secret: string;
  addrs: string[];
}

export interface PairingDevice {
  deviceId: string;
  name: string;
  /** A commitment to the device's own long-term key material — the material
      itself is never sent, and the host never needs it. */
  fingerprint: string;
  nonce: string;
}

/** Claim an offer by proving possession of the out-of-band credential.

    The credential itself — the QR's `secret`, the spoken `code` — is
    deliberately not a field here. Every other field is transcript material and
    therefore public, and the durable device token is a pure function of the
    credential and that transcript, so one frame carrying both would hand an
    eavesdropper the safety number and the device's long-term token. `mac` is a
    complete possession proof on its own; the host tries the offer's QR secret
    and its typed code, keeps whichever one verifies, and answers with it in
    `via`. Normalizing what a human typed (case, dashes, `I`/`L`/`O` folding
    onto `1`/`1`/`0`) is therefore the device's job — see
    `tests/support/pairing.ts`.

    `H[a, b, …]` is SHA-256 over each field written as a 4-byte big-endian
    length followed by its UTF-8 bytes; the framing stops one field absorbing
    another's characters.

    ```text
    transcript = hex(H["jabot/pairing/v1", hostId, hostFingerprint, hostNonce,
                       pairingId, deviceId, deviceFingerprint, deviceNonce, via])
    key        = secret (via = "qr")  |  normalized code (via = "code")
    bind(d)    = HMAC-SHA256(key, H[d, transcript])
    mac        = hex(bind("jabot/pairing/claim/v1"))
    hostMac    = hex(bind("jabot/pairing/host/v1"))
    confirmMac = hex(bind("jabot/pairing/confirm/v1"))
    sas        = eight decimal digits of bind("jabot/pairing/sas/v1"), "NNNN-NNNN"
    token      = base64url(bind("jabot/pairing/device-token/v1"))
    ```

    A client MUST derive its own `sas` and show that. The host deliberately
    does not return one: a number only one side computed proves nothing about
    the other side. */
export interface PairingClaimParams {
  pairingId: string;
  device: PairingDevice;
  /** `hex(bind("jabot/pairing/claim/v1"))` under the credential this device
      holds. Which channel that was is whichever key it verifies under, so a
      device that scanned and a device that typed send the same shape of frame
      and neither says which. */
  mac: string;
}

export interface PairingClaimResult {
  pairingId: string;
  hostId: string;
  hostName: string;
  hostFingerprint: string;
  hostNonce: string;
  /** The host's own proof of holding the out-of-band credential. Verify it:
      it is what says the far end is the machine whose screen you scanned. */
  hostMac: string;
  via: string;
  expiresAt: string;
  state: string;
}

export type PairingSide = "host" | "device";

export interface PairingConfirmParams {
  pairingId: string;
  side: PairingSide;
  /** The number on *this* screen. The host refuses unless both sides' numbers
      agree with each other and with its own. */
  sas: string;
  /** Host side only: the scope granted. `approver` if unsaid. A device never
      chooses its own. */
  role?: DeviceRole;
  /** Host side only: rename the device as it is admitted. */
  name?: string;
  /** Device side only: `confirmMac`. */
  mac?: string;
}

export interface PairingConfirmResult {
  pairingId: string;
  /** `awaiting_device` | `awaiting_host` | `paired`. */
  state: string;
  device?: DeviceInfo;
}

export interface PairingRefParams {
  pairingId: string;
}

export interface PairingCancelResult {
  pairingId: string;
  cancelled: boolean;
}

export interface PairingOfferView {
  pairingId: string;
  state: string;
  expiresAt: string;
  attempts: number;
  hostConfirmed: boolean;
  deviceConfirmed: boolean;
  /** The number to put on the host's screen, once a device has claimed. */
  sas?: string;
  device?: PairingDevice;
  via?: string;
}

export interface PairingStatusResult {
  offers: PairingOfferView[];
}

export interface PairedDeviceView {
  deviceId: string;
  name: string;
  role: DeviceRole;
  fingerprint: string;
  pairedVia: string;
  sas: string;
  createdAt: string;
  lastSeenAt?: string;
  revokedAt?: string;
  /** The console that spawned this host. Implicitly paired, never revocable. */
  local: boolean;
  connected: boolean;
}

export interface DeviceListResult {
  devices: PairedDeviceView[];
}

export interface DeviceRefParams {
  deviceId: string;
}

export interface DeviceRevokeResult {
  deviceId: string;
  /** `false` when it was already revoked — the caller's intent still holds. */
  revoked: boolean;
  revokedAt?: string;
}

// ---- Pull Requests (#28) ----------------------------------------------
//
// Every row is a `thread_prs` row: a pull request one of this Mac's sessions
// opened. `threadId` is required and always present, because that is how a PR
// gets into the table — a coworker's pull request is deliberately never here.
//
// Two methods, and the split is the point. `pr/list` reads the store and is
// instant; `pr/refresh` shells out to `gh` and is a network round trip. Poll
// the second and open on the first, so a refresh that cannot happen costs
// freshness and never the board.

export interface PrListParams {
  /** Narrow to one thread's PRs. Omit for the whole board. */
  threadId?: string;
}

export interface PrRefreshParams {
  threadId?: string;
}

/** `thread_prs.status`. */
export type PrWireStatus = "open" | "draft" | "merged" | "closed";

/** The three words a checks rollup collapses to. `null` on the wire means no
    checks are configured, which is not the same as checks that have not
    started — a PR with none is not "passing". */
export type PrCheckStateWire = "passing" | "running" | "failing";

/** GitHub's `reviewDecision`, lowercased. */
export type PrReviewState =
  "approved" | "changes_requested" | "review_required";

export interface PrCheckView {
  label: string;
  state: PrCheckStateWire;
}

/** A pull request as the host knows it. Facts only: the row's copy — "from
    folded session", "2 of 3 checks done" — is composed in the renderer from
    these fields, because it is presentation. */
export interface PullRequestView {
  id: string;
  threadId: string;
  /** So a row can name the session that opened it without a second lookup. */
  threadTitle: string;
  threadState: ThreadOverlayState;
  provider: string;
  forgeHost?: string;
  /** `owner/name`. */
  repo: string;
  number: number;
  url: string;
  title: string;
  status: PrWireStatus;
  checkState?: PrCheckStateWire;
  reviewState?: PrReviewState;
  headRef?: string;
  baseRef?: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  checks: PrCheckView[];
  /** When GitHub last saw the PR change, falling back to when we linked it.
      Never when the host last wrote the row — a poll that found nothing new
      must not make the card read "just now". */
  updatedAt: string;
  /** `stdout` | `gh-pr-view` | `head-list` — how the link was established. */
  detectedVia?: string;
  /** Last successful refresh. Absent means "linked, never polled", which is
      every row on a machine with no `gh` login. */
  polledAt?: string;
}

/** Why a refresh did not reach GitHub. Not an error frame: a client polling
    every fifteen seconds must be able to draw its board anyway. */
export interface PrUnavailable {
  host: string;
  reason: "gh_missing" | "gh_failed" | "gh_timeout" | "gh_unparseable";
  detail: string;
  remedy?: string;
}

export interface PrListResult {
  pullRequests: PullRequestView[];
}

export interface PrRefreshResult {
  /** The board after the refresh, so a client never needs a second call. */
  pullRequests: PullRequestView[];
  checked: number;
  updated: number;
  /** Inbox cards written. Zero is the common answer and the healthy one. */
  cards: number;
  /** One entry per forge host that could not be reached. */
  unavailable: PrUnavailable[];
}

export interface PrMineParams {
  /** Defaults to `github.com`. */
  host?: string;
}

/** One of the signed-in user's own pull requests.
 *
 * Deliberately not a `PullRequestView`. That type's `threadId` is a promise —
 * every row on the linked board was opened by a session on this Mac, so
 * "Reopen thread" always has somewhere to go. These come from GitHub, and most
 * of them have no session here at all; the honest way to say so is a field
 * that can be absent. Where the PR *is* also linked, the thread travels with
 * it and the row gets its button back. */
export interface GithubPullRequestView {
  /** `github:owner/name#12`. Stable across polls, and never a store id. */
  id: string;
  /** The linked row's id, when a session here opened this PR. */
  linkedId?: string;
  provider: string;
  forgeHost: string;
  /** `owner/name`. */
  repo: string;
  number: number;
  url: string;
  title: string;
  status: PrWireStatus;
  checkState?: PrCheckStateWire;
  reviewState?: PrReviewState;
  headRef?: string;
  baseRef?: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  checks: PrCheckView[];
  updatedAt: string;
  /** The session that opened it, when one did. Absent for a PR written
      anywhere else — which is most of them, and the point of this method. */
  threadId?: string;
  threadTitle?: string;
  threadState?: ThreadOverlayState;
}

/** What GitHub says the signed-in user has open.
 *
 * Same contract as `pr/refresh`: never an error frame for "GitHub was not
 * reachable". A board that empties itself because a token expired is worse
 * than one that says so and keeps drawing what it had. */
export interface PrMineResult {
  /** Who GitHub answered as. Absent when it could not be asked. */
  account?: string;
  pullRequests: GithubPullRequestView[];
  /** Why GitHub could not be asked, if it could not. */
  unavailable?: PrUnavailable;
}

/** Mark one Inbox notification or all unread notifications read (JAB-012). */
export interface InboxMarkReadParams {
  eventId?: string;
  notificationId?: string;
  notificationIds?: string[];
  all?: boolean;
}

export interface InboxMarkReadResult {
  updated: number;
  unread: number;
}

export type BoardStatusWire =
  "backlog" | "ready" | "in_progress" | "in_review" | "done";

export type BoardPriorityWire = "P1" | "P2" | "P3";

export interface BoardCardView {
  id: string;
  title: string;
  description: string;
  status: BoardStatusWire;
  category: string;
  priority: BoardPriorityWire;
  linkedThreadId?: string;
  linkedPrId?: string;
  linkedPrLabel?: string;
  linkedPrUrl?: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface BoardListResult {
  cards: BoardCardView[];
}

export interface BoardCreateParams {
  title: string;
  description?: string;
  status?: BoardStatusWire;
  category?: string;
  priority?: BoardPriorityWire;
  linkedThreadId?: string;
  linkedPrId?: string;
  linkedPrLabel?: string;
  linkedPrUrl?: string;
  sortOrder?: number;
}

export interface BoardUpdateParams {
  cardId: string;
  title?: string;
  description?: string;
  status?: BoardStatusWire;
  category?: string;
  priority?: BoardPriorityWire;
  linkedThreadId?: string | null;
  linkedPrId?: string | null;
  linkedPrLabel?: string | null;
  linkedPrUrl?: string | null;
  sortOrder?: number;
}

export interface BoardDeleteParams {
  cardId: string;
}

export interface BoardDeleteResult {
  cardId: string;
  deleted: boolean;
}
