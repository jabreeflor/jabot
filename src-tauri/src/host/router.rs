//! Dispatch JSON-RPC requests to typed host handlers.

use serde::de::DeserializeOwned;
use serde_json::Value;

use super::protocol::error::RpcError;
use super::protocol::jsonrpc::{JsonRpcRequest, JsonRpcResponse};
use super::protocol::methods::{
    BoardCreateParams, BoardDeleteParams, BoardUpdateParams, CrewCreateParams,
    CrewDraftDismissParams, CrewDraftGetParams, CrewDraftSaveParams, CrewRefParams,
    CrewUpdateParams, FolderRefParams, FolderRegisterParams, FolderUpdateParams, GithubLoginParams,
    GithubStatusParams, HarnessDoctorParams, HelloParams, InboxListParams, InboxMarkReadParams,
    PermissionPendingParams, PermissionReplyParams, PromptParams, ResumeFromParams,
    SessionCancelParams, ThreadBranchParams, ThreadFoldParams, ThreadGitCommitParams,
    ThreadGitParams, ThreadOpenParams, ThreadReactParams, ThreadRefParams, ThreadRepoParams,
    ThreadSetModelParams, ThreadSourceAddParams, ThreadSourceRefParams, ThreadTranscriptParams,
    ToolRefParams, BOARD_CREATE, BOARD_DELETE, BOARD_LIST, BOARD_UPDATE, CREW_CREATE, CREW_DRAFTS,
    CREW_DRAFT_DISMISS, CREW_DRAFT_GET, CREW_DRAFT_SAVE, CREW_LIST, CREW_REMOVE, CREW_THREAD,
    CREW_UPDATE, FOLDER_FORGET, FOLDER_LIST, FOLDER_REGISTER, FOLDER_SCRATCH, FOLDER_UPDATE,
    GITHUB_LOGIN, GITHUB_STATUS, HARNESS_DOCTOR, HARNESS_INSTALL, HARNESS_LIST, HOST_HEALTH,
    HOST_HELLO, INBOX_LIST, INBOX_MARK_READ, NOTIFY_STATUS, PERMISSION_PENDING, PERMISSION_REPLY,
    SESSION_CANCEL, SESSION_PROMPT, SUPERVISOR_STATUS, SYNC_RESUME_FROM, THREAD_ARCHIVE,
    THREAD_BRANCH, THREAD_DELETE, THREAD_FOLD, THREAD_GIT_COMMIT, THREAD_GIT_DIFF, THREAD_GIT_PUSH,
    THREAD_OPEN, THREAD_REACT, THREAD_REOPEN, THREAD_REPO_ATTACH, THREAD_REPO_DETACH,
    THREAD_RESUME, THREAD_SET_MODEL, THREAD_SOURCE_ADD, THREAD_SOURCE_OPEN, THREAD_SOURCE_REMOVE,
    THREAD_STATE, THREAD_SUMMARY, THREAD_TRANSCRIPT, TOOLS_CONNECT, TOOLS_DISCONNECT, TOOLS_LIST,
};
use super::protocol::methods::{
    BotMarkReadParams, CrewPinParams, CrewReplacePinParams, ThreadMarkReadParams,
    ThreadRenameParams, BOT_MARK_READ, CREW_PIN, CREW_REPLACE_PIN, THREAD_MARK_READ, THREAD_RENAME,
};
use super::protocol::methods::{
    DeviceRefParams, PairingClaimParams, PairingConfirmParams, PairingRefParams,
    PairingStartParams, DEVICE_LIST, DEVICE_REVOKE, PAIRING_CANCEL, PAIRING_CLAIM, PAIRING_CONFIRM,
    PAIRING_START, PAIRING_STATUS,
};
use super::protocol::methods::{
    InteractionPendingParams, InteractionReplyParams, INTERACTION_PENDING, INTERACTION_REPLY,
};
use super::protocol::methods::{
    PrListParams, PrMineParams, PrRefreshParams, PR_LIST, PR_MINE, PR_REFRESH,
};
use super::protocol::methods::{
    ScheduleCreateParams, ScheduleRefParams, ScheduleUpdateParams, SCHEDULE_CREATE, SCHEDULE_LIST,
    SCHEDULE_REMOVE, SCHEDULE_RUN, SCHEDULE_UPDATE,
};
use super::protocol::methods::{SettingsSetParams, SETTINGS_GET, SETTINGS_SET};
use super::HostSession;

/// A request whose slow part runs after the session lock is released.
pub type Detached = Box<dyn FnOnce() -> JsonRpcResponse + Send>;

/// Methods that talk to GitHub and touch no session state past the checks.
///
/// `pr/detail` is several `gh api` round trips and `pr/action` is one or two.
/// Run under the session lock — the only way `dispatch` runs anything — they
/// froze every other request for as long as GitHub took to answer: the board,
/// the inbox, a chat turn's next frame. They need the lock only to check that
/// the caller may ask, so that is all they hold it for.
pub fn is_detached(method: &str) -> bool {
    matches!(method, "pr/detail" | "pr/action")
}

/// Do the checks for a detached method now, and hand back the rest.
///
/// `Err` gives the request back untouched for an ordinary method, so a caller
/// can try this first and fall through to [`dispatch`]. A request that fails
/// a check still comes back as a job, one that answers with the error, so the
/// caller has a single path to write the response down.
pub fn detach(
    session: &mut HostSession,
    request: JsonRpcRequest,
) -> Result<Detached, JsonRpcRequest> {
    if !is_detached(&request.method) {
        return Err(request);
    }
    let checked = (|| {
        request.validate()?;
        session.require_device_scope(&request.method)?;
        session.require_hello()?;
        parse_params::<super::pr::workspace::Params>(request.params.as_ref())
    })();
    let JsonRpcRequest { id, method, .. } = request;
    Ok(Box::new(move || {
        match checked.and_then(|params| super::pr::workspace::dispatch(&method, params)) {
            Ok(result) => JsonRpcResponse::success(id, result),
            Err(err) => JsonRpcResponse::from_rpc_error(id, err),
        }
    }))
}

pub fn dispatch(session: &mut HostSession, request: JsonRpcRequest) -> JsonRpcResponse {
    if let Err(err) = request.validate() {
        return JsonRpcResponse::from_rpc_error(request.id, err);
    }

    match handle(session, &request) {
        Ok(result) => JsonRpcResponse::success(request.id, result),
        Err(err) => JsonRpcResponse::from_rpc_error(request.id, err),
    }
}

fn handle(session: &mut HostSession, request: &JsonRpcRequest) -> Result<Value, RpcError> {
    // Scope, before anything else and for *every* method (#19). A paired
    // device's role is read from its row here rather than trusted from the
    // client or cached at hello, so revoking or narrowing a device lands on
    // its next request. It is an allowlist, so a method added below is closed
    // to an `approver` until somebody decides otherwise.
    session.require_device_scope(&request.method)?;

    match request.method.as_str() {
        HOST_HELLO => {
            let params: HelloParams = parse_params_or_default(request.params.as_ref())?;
            to_value(session.hello(params)?)
        }
        HOST_HEALTH => to_value(session.health()),
        SESSION_PROMPT => {
            session.require_hello()?;
            let params: PromptParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.session_prompt(params)?)
        }
        SESSION_CANCEL => {
            session.require_hello()?;
            let params: SessionCancelParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.session_cancel(params)?)
        }
        PERMISSION_REPLY => {
            session.require_hello()?;
            let params: PermissionReplyParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.permission_reply(params)?)
        }
        PERMISSION_PENDING => {
            session.require_hello()?;
            let params: PermissionPendingParams = parse_params_or_default(request.params.as_ref())?;
            to_value(session.permission_pending(params)?)
        }
        INTERACTION_REPLY => {
            session.require_hello()?;
            let params: InteractionReplyParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.interaction_reply(params)?)
        }
        INTERACTION_PENDING => {
            session.require_hello()?;
            let params: InteractionPendingParams =
                parse_params_or_default(request.params.as_ref())?;
            to_value(session.interaction_pending(params)?)
        }
        THREAD_FOLD => {
            session.require_hello()?;
            let params: ThreadFoldParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_fold(params)?)
        }
        THREAD_OPEN => {
            session.require_hello()?;
            let params: ThreadOpenParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_open(params)?)
        }
        THREAD_REOPEN => {
            session.require_hello()?;
            let params: ThreadRefParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_reopen(params)?)
        }
        THREAD_ARCHIVE => {
            session.require_hello()?;
            let params: ThreadRefParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_archive(params)?)
        }
        THREAD_DELETE => {
            session.require_hello()?;
            let params: ThreadRefParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_delete(params)?)
        }
        THREAD_RENAME => {
            session.require_hello()?;
            let params: ThreadRenameParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_rename(params)?)
        }
        THREAD_MARK_READ => {
            session.require_hello()?;
            let params: ThreadMarkReadParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_mark_read(params)?)
        }
        BOT_MARK_READ => {
            session.require_hello()?;
            let params: BotMarkReadParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.bot_mark_read(params)?)
        }
        THREAD_STATE => {
            session.require_hello()?;
            let params: ThreadRefParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_state(params)?)
        }
        THREAD_SET_MODEL => {
            session.require_hello()?;
            let params: ThreadSetModelParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_set_model(params)?)
        }
        THREAD_RESUME => {
            session.require_hello()?;
            let params: ThreadRefParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_resume(params)?)
        }
        THREAD_SUMMARY => {
            session.require_hello()?;
            let params: ThreadRefParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_summary(&params.thread_id)?)
        }
        THREAD_REPO_ATTACH => {
            session.require_hello()?;
            let params: ThreadRepoParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_repo_attach(params)?)
        }
        THREAD_REPO_DETACH => {
            session.require_hello()?;
            let params: ThreadRepoParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_repo_detach(params)?)
        }
        THREAD_SOURCE_ADD => {
            session.require_hello()?;
            let params: ThreadSourceAddParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_source_add(params)?)
        }
        THREAD_SOURCE_REMOVE => {
            session.require_hello()?;
            let params: ThreadSourceRefParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_source_remove(params)?)
        }
        THREAD_SOURCE_OPEN => {
            session.require_hello()?;
            let params: ThreadSourceRefParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_source_open(params)?)
        }
        THREAD_GIT_DIFF => {
            session.require_hello()?;
            let params: ThreadGitParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_git_diff(params)?)
        }
        THREAD_GIT_COMMIT => {
            session.require_hello()?;
            let params: ThreadGitCommitParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_git_commit(params)?)
        }
        THREAD_GIT_PUSH => {
            session.require_hello()?;
            let params: ThreadGitParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_git_push(params)?)
        }
        THREAD_BRANCH => {
            session.require_hello()?;
            let params: ThreadBranchParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_branch(params)?)
        }
        SUPERVISOR_STATUS => {
            session.require_hello()?;
            to_value(session.supervisor_status()?)
        }
        THREAD_TRANSCRIPT => {
            session.require_hello()?;
            let params: ThreadTranscriptParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_transcript(params)?)
        }
        THREAD_REACT => {
            session.require_hello()?;
            let params: ThreadReactParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.thread_react(params)?)
        }
        INBOX_LIST => {
            session.require_hello()?;
            let params: InboxListParams = parse_params_or_default(request.params.as_ref())?;
            to_value(session.inbox_list(params)?)
        }
        INBOX_MARK_READ => {
            session.require_hello()?;
            let params: InboxMarkReadParams = parse_params_or_default(request.params.as_ref())?;
            to_value(session.inbox_mark_read(params)?)
        }
        BOARD_LIST => {
            session.require_hello()?;
            to_value(session.board_list()?)
        }
        BOARD_CREATE => {
            session.require_hello()?;
            let params: BoardCreateParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.board_create(params)?)
        }
        BOARD_UPDATE => {
            session.require_hello()?;
            let params: BoardUpdateParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.board_update(params)?)
        }
        BOARD_DELETE => {
            session.require_hello()?;
            let params: BoardDeleteParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.board_delete(params)?)
        }
        // #27. No params: "can you ring me, and for what" is a property of the
        // machine, not of a thread.
        NOTIFY_STATUS => {
            session.require_hello()?;
            to_value(session.notify_status())
        }
        super::protocol::methods::HOST_TARGETS => {
            session.require_hello()?;
            let params: super::targets::TargetsParams =
                parse_params_or_default(request.params.as_ref())?;
            to_value(session.host_targets(params)?)
        }
        HARNESS_LIST => {
            session.require_hello()?;
            to_value(session.harness_list()?)
        }
        HARNESS_INSTALL => {
            session.require_hello()?;
            let params = parse_params(request.params.as_ref())?;
            to_value(super::harness::install::install(params)?)
        }
        HARNESS_DOCTOR => {
            session.require_hello()?;
            let params: HarnessDoctorParams = parse_params_or_default(request.params.as_ref())?;
            to_value(session.harness_doctor(params)?)
        }
        TOOLS_LIST => {
            session.require_hello()?;
            to_value(session.tools_list()?)
        }
        TOOLS_CONNECT => {
            session.require_hello()?;
            let params: ToolRefParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.tools_connect(params)?)
        }
        TOOLS_DISCONNECT => {
            session.require_hello()?;
            let params: ToolRefParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.tools_disconnect(params)?)
        }
        FOLDER_LIST => {
            session.require_hello()?;
            to_value(session.folder_list()?)
        }
        FOLDER_SCRATCH => {
            session.require_hello()?;
            to_value(session.folder_scratch()?)
        }
        FOLDER_REGISTER => {
            session.require_hello()?;
            let params: FolderRegisterParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.folder_register(params)?)
        }
        SETTINGS_GET => {
            session.require_hello()?;
            to_value(session.settings_get()?)
        }
        SETTINGS_SET => {
            session.require_hello()?;
            let params: SettingsSetParams = parse_params(request.params.as_ref())?;
            to_value(session.settings_set(params)?)
        }
        FOLDER_UPDATE => {
            session.require_hello()?;
            let params: FolderUpdateParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.folder_update(params)?)
        }
        FOLDER_FORGET => {
            session.require_hello()?;
            let params: FolderRefParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.folder_forget(params)?)
        }
        CREW_LIST => {
            session.require_hello()?;
            to_value(session.crew_list()?)
        }
        CREW_CREATE => {
            session.require_hello()?;
            let params: CrewCreateParams = parse_params_or_default(request.params.as_ref())?;
            params.validate()?;
            to_value(session.crew_create(params)?)
        }
        CREW_UPDATE => {
            session.require_hello()?;
            let params: CrewUpdateParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.crew_update(params)?)
        }
        CREW_REMOVE => {
            session.require_hello()?;
            let params: CrewRefParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.crew_remove(params)?)
        }
        CREW_PIN => {
            session.require_hello()?;
            let params: CrewPinParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.crew_pin(params)?)
        }
        CREW_REPLACE_PIN => {
            session.require_hello()?;
            let params: CrewReplacePinParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.crew_replace_pin(params)?)
        }
        CREW_THREAD => {
            session.require_hello()?;
            let params: CrewRefParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.crew_thread(params)?)
        }
        CREW_DRAFTS => {
            session.require_hello()?;
            to_value(session.crew_drafts()?)
        }
        CREW_DRAFT_GET => {
            session.require_hello()?;
            let params: CrewDraftGetParams = parse_params_or_default(request.params.as_ref())?;
            params.validate()?;
            to_value(session.crew_draft_get(params)?)
        }
        CREW_DRAFT_SAVE => {
            session.require_hello()?;
            let params: CrewDraftSaveParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.crew_draft_save(params)?)
        }
        CREW_DRAFT_DISMISS => {
            session.require_hello()?;
            let params: CrewDraftDismissParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.crew_draft_dismiss(params)?)
        }
        GITHUB_STATUS => {
            session.require_hello()?;
            let params: GithubStatusParams = parse_params_or_default(request.params.as_ref())?;
            to_value(session.github_status(params)?)
        }
        // The only request frame that carries a secret. `GithubLoginParams`
        // redacts its own `Debug`, so a traced or logged frame cannot print
        // the token even by accident.
        GITHUB_LOGIN => {
            session.require_hello()?;
            let params: GithubLoginParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.github_login(params)?)
        }
        SCHEDULE_LIST => {
            session.require_hello()?;
            to_value(session.schedule_list()?)
        }
        SCHEDULE_CREATE => {
            session.require_hello()?;
            let params: ScheduleCreateParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.schedule_create(params)?)
        }
        SCHEDULE_UPDATE => {
            session.require_hello()?;
            let params: ScheduleUpdateParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.schedule_update(params)?)
        }
        SCHEDULE_REMOVE => {
            session.require_hello()?;
            let params: ScheduleRefParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.schedule_remove(params)?)
        }
        SCHEDULE_RUN => {
            session.require_hello()?;
            let params: ScheduleRefParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.schedule_run(params)?)
        }
        // Both take an optional `threadId`, so both accept no params at all:
        // "the whole board" is the ordinary call.
        PR_LIST => {
            session.require_hello()?;
            let params: PrListParams = parse_params_or_default(request.params.as_ref())?;
            to_value(session.pr_list(params)?)
        }
        PR_REFRESH => {
            session.require_hello()?;
            let params: PrRefreshParams = parse_params_or_default(request.params.as_ref())?;
            to_value(session.pr_refresh(params)?)
        }
        "pr/detail" | "pr/action" => {
            session.require_hello()?;
            let params = parse_params(request.params.as_ref())?;
            super::pr::workspace::dispatch(&request.method, params)
        }
        PR_MINE => {
            session.require_hello()?;
            let params: PrMineParams = parse_params_or_default(request.params.as_ref())?;
            to_value(session.pr_mine(params)?)
        }
        SYNC_RESUME_FROM => {
            session.require_hello()?;
            let params: ResumeFromParams = parse_params(request.params.as_ref())?;
            params.validate()?;
            to_value(session.resume_from(params))
        }
        PAIRING_START => {
            session.require_hello()?;
            let params: PairingStartParams = parse_params_or_default(request.params.as_ref())?;
            to_value(session.pairing_start(params)?)
        }
        // No `require_hello`: the device claiming an offer is by definition
        // not paired yet, so it cannot have said hello. The out-of-band secret
        // is what stands in for one — see `host/pairing/scope.rs`.
        PAIRING_CLAIM => {
            let params: PairingClaimParams = parse_params(request.params.as_ref())?;
            to_value(session.pairing_claim(params)?)
        }
        // Likewise for the device half; the host half checks `require_hello`
        // itself, because only one of the two sides is a console.
        PAIRING_CONFIRM => {
            let params: PairingConfirmParams = parse_params(request.params.as_ref())?;
            to_value(session.pairing_confirm(params)?)
        }
        PAIRING_CANCEL => {
            session.require_hello()?;
            let params: PairingRefParams = parse_params(request.params.as_ref())?;
            to_value(session.pairing_cancel(params)?)
        }
        PAIRING_STATUS => {
            session.require_hello()?;
            to_value(session.pairing_status()?)
        }
        DEVICE_LIST => {
            session.require_hello()?;
            to_value(session.device_list()?)
        }
        DEVICE_REVOKE => {
            session.require_hello()?;
            let params: DeviceRefParams = parse_params(request.params.as_ref())?;
            to_value(session.device_revoke(params)?)
        }
        _ => Err(RpcError::MethodNotFound),
    }
}

fn parse_params<T: DeserializeOwned>(params: Option<&Value>) -> Result<T, RpcError> {
    let value = params.cloned().unwrap_or(Value::Null);
    serde_json::from_value(value).map_err(|e| RpcError::InvalidParams(e.to_string()))
}

fn parse_params_or_default<T: DeserializeOwned + Default>(
    params: Option<&Value>,
) -> Result<T, RpcError> {
    match params {
        None => Ok(T::default()),
        Some(Value::Null) => Ok(T::default()),
        Some(value) => serde_json::from_value(value.clone())
            .map_err(|e| RpcError::InvalidParams(e.to_string())),
    }
}

fn to_value<T: serde::Serialize>(value: T) -> Result<Value, RpcError> {
    serde_json::to_value(value).map_err(|e| RpcError::Internal(e.to_string()))
}
