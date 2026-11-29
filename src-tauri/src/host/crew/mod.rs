//! The crew store: bots as data, and CRUD over the host API (#17).
//!
//! Decision #6 settled what a bot *is* — "every crew bot is an ACP harness
//! session", a scope (persona, tools, memory) over an engine from the harness
//! catalog. This module is that record made real: `bots` rows, four methods,
//! and a bot editor that **is** the record rather than a form that happens to
//! resemble one.
//!
//! Four rules run through everything here.
//!
//! **Chief is a seat, not a bot.** It is seeded, `bots_one_chief` allows
//! exactly one, and [`HostSession::crew_remove`] refuses it. Everything else
//! about Chief is editable — its persona, its tools, its harness — because the
//! thing that cannot go is the seat, not the user's ability to shape it.
//!
//! **Adding from a template is a snapshot.** The pack supplies the fields the
//! caller did not, the row keeps `template_id` as provenance, and nothing
//! reads back through it. Editing a bot afterwards is editing a bot; the pack
//! has no further say, and a pack that changes in a later release does not
//! reach into anybody's crew.
//!
//! **The vocabulary is closed.** A colour has to be one the UI can render and
//! a tool id has to be one of the catalogs, because a bot's chips are an
//! allowlist the session layer enforces (#18) — a tool id nothing recognises
//! is a capability that silently never arrives. The check is here, at the
//! write, so a bad value cannot reach the store at all. An uploaded icon is
//! the same rule applied to a bigger value: it goes into an `<img src>` on the
//! way back out, so the host takes only the three raster `data:` URLs its own
//! renderer produces and refuses anything that would fetch or execute —
//! however carefully the renderer already checked, a host does not trust its
//! caller.
//!
//! **Isolation is per bot, not per store.** One SQLite, one keychain, but each
//! bot gets its own memory directory ([`memory`]) and each bot's session is
//! its own ACP `sessionId` — harness session stores (`~/.claude`,
//! `HERMES_HOME`) are never shared between crew, and a credential never lands
//! in a bot directory.

pub(crate) mod draft;
mod memory;
pub(crate) mod standing;
pub(crate) mod templates;

use std::path::PathBuf;

use super::protocol::error::RpcError;
use super::protocol::methods::{
    BotMarkReadParams, BotTemplateView, BotView, CrewCreateParams, CrewHostToolView,
    CrewListResult, CrewPinParams, CrewPinResult, CrewRefParams, CrewRemoveResult,
    CrewReplacePinParams, CrewUpdateParams, InboxMarkReadResult,
};
use super::store::{BotPatch, BotRow, NewBot, Store, StoreError};
use super::tools::catalog::CATALOG;
use super::HostSession;

/// The appearance tokens a bot may have, one per open-bot-avatar character the
/// renderer draws (`BOT_COLORS` in `src/components/types.ts`, which a renderer
/// test keeps equal to this list). Closed on purpose: a value outside it has
/// no character and would draw as the fallback. The first eight are the
/// original slots; the rest are `oba-<avatar id>`. Append only.
pub const BOT_COLORS: &[&str] = &[
    "b-teal",
    "b-yellow",
    "b-purple",
    "b-violet",
    "b-blue",
    "b-orange",
    "b-pink",
    "b-green",
    "oba-barbell",
    "oba-mug",
    "oba-watering-can",
    "oba-book",
    "oba-bull",
    "oba-bunny",
    "oba-camera",
    "oba-cat",
    "oba-egg",
    "oba-paint-brush",
    "oba-palette",
    "oba-rocket",
    "oba-shield",
    "oba-star",
    "oba-witch-hat",
];

/// The media types an uploaded icon may claim to be — exactly the three the
/// renderer's canvas can encode.
///
/// `image/svg+xml` is deliberately not among them. An SVG is a document, it can
/// carry script and remote references, and this value is written to a row that
/// is later handed to an `<img src>`; the three below are pixels and nothing
/// else. A GIF the user picks is fine as *input* — it reaches the renderer's
/// canvas as pixels and leaves it as one of these.
const IMAGE_PREFIXES: &[&str] = &[
    "data:image/png;base64,",
    "data:image/jpeg;base64,",
    "data:image/webp;base64,",
];

/// The most an icon may weigh once decoded, matching the cap the renderer
/// applies before sending. 256 KiB is generous for a 256px square and small
/// enough that a crew of twelve is a couple of megabytes of SQLite in the
/// worst case.
const MAX_IMAGE_BYTES: usize = 256 * 1024;

/// Chief's host tools (decision #6). These are the host's own actions, not MCP
/// servers — routing a handoff is something JaBot does, not something a
/// provider does — so they are not in the `tools/list` catalog and no chip in
/// the editor offers them. They are here so the crew grid can name them
/// instead of printing `spawn_code_session` at the user. #24 implements them.
pub const HOST_TOOLS: &[CrewHostTool] = &[
    CrewHostTool {
        id: "handoff_to_bot",
        label: "Handoff",
        blurb: "Pass a job to another bot in the crew",
    },
    CrewHostTool {
        id: "spawn_code_session",
        label: "Spawn code session",
        blurb: "Start a coding thread in one of your folders",
    },
    CrewHostTool {
        id: "fold_thread",
        label: "Fold thread",
        blurb: "Put a long job to sleep until it has an answer",
    },
    CrewHostTool {
        id: "list_crew_status",
        label: "Crew status",
        blurb: "See what every bot is working on",
    },
    CrewHostTool {
        id: "draft_bot",
        label: "Draft bot",
        blurb: "Propose a new crew member for you to review and Save",
    },
    CrewHostTool {
        id: "get_bot_draft",
        label: "Draft status",
        blurb: "Check a proposed bot you submitted",
    },
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CrewHostTool {
    pub id: &'static str,
    pub label: &'static str,
    pub blurb: &'static str,
}

/// Whether an allowlist entry names something the host can actually resolve:
/// an MCP catalog id (#18) or one of Chief's host tools.
pub fn is_known_tool(id: &str) -> bool {
    CATALOG.iter().any(|entry| entry.id == id) || HOST_TOOLS.iter().any(|tool| tool.id == id)
}

impl HostSession {
    /// The whole Crew view in one answer: the crew, the shipped templates, and
    /// the host tools whose ids Chief's chips carry.
    ///
    /// Listing also materialises each bot's memory directory. That is a write
    /// on a read, and it is deliberate: the directory *is* a worker's `cwd`
    /// (decision #6), so a crew whose workspaces do not exist is a crew that
    /// cannot be prompted. Failures are reported to the log and do not fail the
    /// list — a read-only data directory should cost the user their memory
    /// files, not their crew.
    pub fn crew_list(&mut self) -> Result<CrewListResult, RpcError> {
        let rows = self.crew_store()?.list_bots().map_err(internal)?;
        // One query for the whole grid rather than one per bot. A crew of
        // twelve is twelve round trips to answer a question SQLite can group
        // in one, and the grid draws all of them at once or none.
        let unread = self
            .crew_store()?
            .count_unread_inbox_by_bot()
            .map_err(internal)?;
        // And one for every chat row's second line, for the same reason (#6:
        // a face is a conversation, and a conversation says what it is about).
        let previews = self.crew_store()?.bot_previews().map_err(internal)?;
        // "Mark all bot threads as read (N)" counts *threads*: two cards on one
        // thread are one, and an unread ask on a standing thread is one even
        // though `inbox_events` holds no card for it (JAB-007).
        let mut unread_threads = self
            .crew_store()?
            .unread_threads_by_bot()
            .map_err(internal)?;
        let owners = self.crew_store()?.thread_bot_owners().map_err(internal)?;
        let read: std::collections::HashSet<String> = self
            .crew_store()?
            .list_notification_reads()
            .map_err(internal)?
            .into_iter()
            .collect();
        for (request, thread) in self.open_asks()? {
            if read.contains(&request) {
                continue;
            }
            if let Some(bot) = owners.get(&thread) {
                unread_threads
                    .entry(bot.clone())
                    .or_default()
                    .insert(thread);
            }
        }
        let bots = rows
            .into_iter()
            .map(|row| {
                self.ensure_memory(&row);
                let waiting = unread.get(&row.id).copied().unwrap_or(0);
                let preview = previews.get(&row.id).cloned();
                let threads = unread_threads
                    .get(&row.id)
                    .map_or(0, |set| set.len() as i64);
                let mut view = self.bot_view(row, waiting, preview);
                view.unread_threads = threads;
                view
            })
            .collect();
        Ok(CrewListResult {
            bots,
            templates: templates::templates(),
            host_tools: host_tool_views(),
        })
    }

    /// Add a bot, optionally copying a template's fields into it.
    ///
    /// The copy happens here and only here. What lands in the row is a
    /// snapshot: the template id is kept so the UI can say where the bot came
    /// from, and nothing ever follows it back.
    pub fn crew_create(&mut self, params: CrewCreateParams) -> Result<BotView, RpcError> {
        let template = match params.template_id.as_deref() {
            Some(id) => Some(
                templates::find(id)
                    .ok_or_else(|| RpcError::InvalidParams(format!("no such template: {id}")))?,
            ),
            None => None,
        };
        let default =
            |from: fn(&BotTemplateView) -> String| template.as_ref().map(from).unwrap_or_default();

        let name = params
            .name
            .as_deref()
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| default(|t| t.name.clone()));
        if name.is_empty() {
            return Err(RpcError::InvalidParams("name is required".into()));
        }
        let color = match params.color {
            Some(color) => color,
            // A blank template-less bot still needs a face; green is the one
            // the seeded crew does not use.
            None if template.is_none() => "b-green".to_string(),
            None => default(|t| t.color.clone()),
        };
        let instructions = params
            .instructions
            .unwrap_or_else(|| default(|t| t.instructions.clone()));
        let tools = match params.tools {
            Some(tools) => tools,
            None => template
                .as_ref()
                .map(|t| t.tools.clone())
                .unwrap_or_default(),
        };
        let harness_id = params
            .harness_id
            .as_deref()
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| default(|t| t.harness_id.clone()));

        let color = self.checked_color(&color)?;
        let tools_json = checked_tools_json(&tools)?;
        let harness_id = self.checked_harness(&harness_id)?;
        // No three-way spelling on create: a bot that does not exist yet has no
        // picture to keep, so "none" and "leave it alone" are one instruction.
        let image = match params.image.as_deref() {
            Some(image) => checked_image(image)?,
            None => None,
        };

        let store = self.crew_store()?;
        let new = NewBot {
            name,
            color,
            instructions: instructions.trim().to_string(),
            tools_json,
            harness_id,
            template_id: params.template_id,
            sort_order: store.next_bot_sort_order().map_err(internal)?,
            image,
        };
        let row = store.insert_bot(&new).map_err(store_error)?;
        self.ensure_memory(&row);
        // Nothing can be waiting on a bot that was just written.
        Ok(self.bot_view(row, 0, None))
    }

    /// Save the editor. Every field is optional and an omitted one is left
    /// alone, so changing a harness cannot quietly discard the instructions
    /// the user spent ten minutes on.
    ///
    /// Chief is editable here — only removal is refused.
    pub fn crew_update(&mut self, params: CrewUpdateParams) -> Result<BotView, RpcError> {
        let color = match params.color.as_deref() {
            Some(color) => Some(self.checked_color(color)?),
            None => None,
        };
        let tools_json = match params.tools.as_deref() {
            Some(tools) => Some(checked_tools_json(tools)?),
            None => None,
        };
        let harness_id = match params.harness_id.as_deref() {
            Some(id) => Some(self.checked_harness(id)?),
            None => None,
        };
        // The three-way field: absent leaves the picture alone, `""` clears it,
        // anything else has to be an icon.
        let image = match params.image.as_deref() {
            Some(image) => Some(checked_image(image)?),
            None => None,
        };
        let patch = BotPatch {
            name: params.name.as_deref().map(str::trim).map(str::to_string),
            color,
            instructions: params
                .instructions
                .as_deref()
                .map(str::trim)
                .map(str::to_string),
            tools_json,
            harness_id,
            image,
        };
        let row = self
            .crew_store()?
            .update_bot(&params.bot_id, &patch)
            .map_err(|err| match err {
                StoreError::NotFound(_) => bot_not_found(&params.bot_id),
                other => store_error(other),
            })?;
        // The persona is what a session reads out of the memory directory, so
        // saving the record and refreshing the file are one action.
        self.ensure_memory(&row);
        // Nothing can be waiting on a bot that was just written.
        Ok(self.bot_view(row, 0, None))
    }

    /// Remove a bot from the crew.
    ///
    /// Chief is refused. Everything else goes, and what it leaves behind is
    /// deliberate: its threads survive with their own cwd and harness, and its
    /// memory directory stays on disk. Deleting a user's markdown notes as a
    /// side effect of tidying the crew grid is not a thing a Remove button
    /// should do, and the result says where they are.
    pub fn crew_remove(&mut self, params: CrewRefParams) -> Result<CrewRemoveResult, RpcError> {
        let store = self.crew_store()?;
        let row = store
            .get_bot(&params.bot_id)
            .map_err(internal)?
            .ok_or_else(|| bot_not_found(&params.bot_id))?;
        if row.is_chief {
            return Err(RpcError::ChiefRequired {
                bot_id: params.bot_id,
            });
        }
        let detached_threads = store.delete_bot(&params.bot_id).map_err(|err| match err {
            StoreError::NotFound(_) => bot_not_found(&params.bot_id),
            other => store_error(other),
        })?;
        Ok(CrewRemoveResult {
            bot_id: params.bot_id,
            removed: true,
            detached_threads,
            memory_dir: self.memory_dir(&row.id).map(display),
        })
    }

    /// Pin a bot under Chief, or unpin it (JAB-006). Touches nothing but the
    /// slot: the bot's configuration, threads and running sessions are
    /// exactly as they were.
    pub fn crew_pin(&mut self, params: CrewPinParams) -> Result<CrewPinResult, RpcError> {
        let pinned = self
            .crew_store()?
            .set_bot_pinned(&params.bot_id, params.pinned)
            .map_err(|err| pin_error(err, &params.bot_id))?;
        Ok(CrewPinResult { pinned })
    }

    /// Put `withBotId` in the slot `botId` holds (JAB-008). A replacement
    /// that was already pinned trades places; otherwise the replaced bot
    /// drops back to the unpinned list. Like `crew/pin`, only the slot moves.
    pub fn crew_replace_pin(
        &mut self,
        params: CrewReplacePinParams,
    ) -> Result<CrewPinResult, RpcError> {
        let store = self.crew_store()?;
        if store
            .get_bot(&params.with_bot_id)
            .map_err(internal)?
            .is_none()
        {
            return Err(bot_not_found(&params.with_bot_id));
        }
        let pinned = store
            .replace_pinned_bot(&params.bot_id, &params.with_bot_id)
            .map_err(|err| pin_error(err, &params.bot_id))?;
        Ok(CrewPinResult { pinned })
    }

    /// Mark every unread card on every thread this bot owns read, in one
    /// transaction (JAB-007). Answers with the Inbox's new badge count so the
    /// bell can redraw from the same reply.
    pub fn bot_mark_read(
        &mut self,
        params: BotMarkReadParams,
    ) -> Result<InboxMarkReadResult, RpcError> {
        if self
            .crew_store()?
            .get_bot(&params.bot_id)
            .map_err(internal)?
            .is_none()
        {
            return Err(bot_not_found(&params.bot_id));
        }
        // Open asks on this bot's threads are cleared on the host's word, not
        // the renderer's: a standing thread has no folder, so the renderer
        // may not know whose it is (JAB-007).
        let owners = self.crew_store()?.thread_bot_owners().map_err(internal)?;
        let asks: Vec<String> = self
            .open_asks()?
            .into_iter()
            .filter(|(_, thread)| owners.get(thread) == Some(&params.bot_id))
            .map(|(request, _)| request)
            .collect();
        let asks: Vec<&str> = asks.iter().map(String::as_str).collect();
        let extra: Vec<&str> = params
            .notification_ids
            .as_deref()
            .unwrap_or_default()
            .iter()
            .map(|id| id.trim())
            .collect();
        let store = self.crew_store()?;
        let updated = store
            .mark_bot_read(&params.bot_id, &extra, &asks)
            .map_err(store_error)?;
        let unread = store.count_unread_inbox(None).map_err(internal)?;
        Ok(InboxMarkReadResult { updated, unread })
    }

    /// Where this bot's markdown lives, or `None` on a host with no data
    /// directory — an ephemeral host has nowhere to put one, and saying so is
    /// better than naming a path that will never exist.
    pub(crate) fn memory_dir(&self, bot_id: &str) -> Option<PathBuf> {
        self.data_dir
            .as_deref()
            .map(|data_dir| memory::dir_for(data_dir, bot_id))
    }

    /// Best-effort: the crew is the record, the files are a projection of it.
    pub(crate) fn ensure_memory(&self, row: &BotRow) {
        let Some(dir) = self.memory_dir(&row.id) else {
            return;
        };
        if let Err(err) = memory::ensure(&dir, &row.name, &row.instructions) {
            eprintln!(
                "bot {}: could not write memory files in {}: {err}",
                row.id,
                dir.display()
            );
        }
    }

    /// `unread` and `preview` are passed in rather than looked up: this
    /// borrows `&self` for `memory_dir`, and a query per row would make the
    /// grid N+1.
    pub(crate) fn bot_view(&self, row: BotRow, unread: i64, preview: Option<String>) -> BotView {
        // A row whose `tools_json` will not parse is a row nothing wrote —
        // every write here validates it — so an empty allowlist is the safe
        // reading: the bot gets no tools rather than all of them.
        let tools = serde_json::from_str::<Vec<String>>(&row.tools_json).unwrap_or_default();
        BotView {
            memory_dir: self.memory_dir(&row.id).map(display),
            bot_id: row.id,
            name: row.name,
            color: row.color,
            instructions: row.instructions,
            tools,
            image: row.image,
            harness_id: row.harness_id,
            is_chief: row.is_chief,
            template_id: row.template_id,
            sort_order: row.sort_order,
            pinned_order: row.pinned_order,
            unread,
            // Filled in by `crew/list`, the one reader that draws the menu
            // count; a single-row answer has no business computing it.
            unread_threads: 0,
            preview,
            created_at: row.created_at,
            updated_at: row.updated_at,
        }
    }

    pub(crate) fn checked_color(&self, color: &str) -> Result<String, RpcError> {
        let color = color.trim();
        if BOT_COLORS.contains(&color) {
            return Ok(color.to_string());
        }
        Err(RpcError::InvalidParams(format!(
            "unknown colour {color}; expected one of {}",
            BOT_COLORS.join(", ")
        )))
    }

    /// A harness the store does not have is a bot whose first prompt cannot
    /// spawn. `bots.harness_id` is a foreign key, so this would fail anyway —
    /// but as a constraint violation the user cannot read.
    pub(crate) fn checked_harness(&self, harness_id: &str) -> Result<String, RpcError> {
        let harness_id = harness_id.trim();
        if harness_id.is_empty() {
            return Err(RpcError::InvalidParams("harnessId is required".into()));
        }
        match self
            .crew_store()?
            .get_harness(harness_id)
            .map_err(internal)?
        {
            Some(_) => Ok(harness_id.to_string()),
            None => Err(RpcError::InvalidParams(format!(
                "no such harness: {harness_id}"
            ))),
        }
    }

    pub(crate) fn crew_store(&self) -> Result<&Store, RpcError> {
        self.store.as_ref().ok_or(RpcError::StoreUnavailable)
    }
}

/// Normalise and check an allowlist: trimmed, de-duplicated, order preserved,
/// and every id known to a catalog.
///
/// The order matters because it is the order the chips were pressed in and the
/// order the editor shows back. The duplicate check matters because a session's
/// `mcpServers` is built from this list and the same server twice is a server
/// the harness may or may not accept.
pub(crate) fn checked_tools_json(tools: &[String]) -> Result<String, RpcError> {
    let mut kept: Vec<String> = Vec::with_capacity(tools.len());
    for tool in tools {
        let tool = tool.trim();
        if tool.is_empty() {
            continue;
        }
        if !is_known_tool(tool) {
            return Err(RpcError::InvalidParams(format!(
                "unknown tool: {tool}; a bot can only be allowed tools the host has"
            )));
        }
        if !kept.iter().any(|kept| kept == tool) {
            kept.push(tool.to_string());
        }
    }
    serde_json::to_string(&kept).map_err(|err| RpcError::Internal(err.to_string()))
}

/// Check an uploaded icon, and read `""` as "take the picture away".
///
/// Three things have to hold and each has cost something somewhere before: the
/// media type has to be one that is only ever pixels, the payload has to be
/// base64 and nothing else (a `data:` URL whose body is a URL is how a fetch
/// gets smuggled into an `<img>`), and the whole thing has to be small enough
/// that a crew is a database rather than a photo album.
///
/// The renderer checks all three before it sends, and this checks them again,
/// because "the UI would never send that" is not a property of a JSON-RPC host
/// — anything on the socket is a caller.
fn checked_image(image: &str) -> Result<Option<String>, RpcError> {
    if image.is_empty() {
        return Ok(None);
    }
    let Some(payload) = IMAGE_PREFIXES
        .iter()
        .find_map(|prefix| image.strip_prefix(prefix))
    else {
        return Err(RpcError::InvalidParams(format!(
            "an icon must be a base64 data URL of type {}",
            IMAGE_PREFIXES.join(", ")
        )));
    };
    if !is_base64(payload) {
        return Err(RpcError::InvalidParams(
            "an icon's data URL must be base64".into(),
        ));
    }
    let bytes = decoded_len(payload);
    if bytes > MAX_IMAGE_BYTES {
        return Err(RpcError::InvalidParams(format!(
            "an icon may be at most {} KiB, and this one is {} KiB",
            MAX_IMAGE_BYTES / 1024,
            bytes / 1024
        )));
    }
    Ok(Some(image.to_string()))
}

/// Standard base64, padded, and nothing else — no whitespace, no URL-safe
/// alphabet, no `=` anywhere but the end.
fn is_base64(payload: &str) -> bool {
    let body = payload.trim_end_matches('=');
    let padding = payload.len() - body.len();
    !body.is_empty()
        && padding <= 2
        && payload.len() % 4 == 0
        && body
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
}

/// What the base64 decodes to, without decoding it: four characters carry
/// three bytes, less one per `=` of padding.
fn decoded_len(payload: &str) -> usize {
    payload.len() / 4 * 3 - payload.bytes().filter(|&b| b == b'=').count()
}

fn host_tool_views() -> Vec<CrewHostToolView> {
    HOST_TOOLS
        .iter()
        .map(|tool| CrewHostToolView {
            id: tool.id.to_string(),
            label: tool.label.to_string(),
            blurb: tool.blurb.to_string(),
        })
        .collect()
}

fn display(path: PathBuf) -> String {
    path.display().to_string()
}

fn bot_not_found(bot_id: &str) -> RpcError {
    RpcError::InvalidParams(format!("no such bot: {bot_id}"))
}

fn store_error(err: StoreError) -> RpcError {
    match err {
        StoreError::Invalid(detail) => RpcError::InvalidParams(detail),
        other => internal(other),
    }
}

/// A pin aimed at a bot that is not there is `botId`'s not-found; anything
/// the store refused on shape (Chief, self-replace, not pinned) is the
/// caller's mistake.
fn pin_error(err: StoreError, bot_id: &str) -> RpcError {
    match err {
        StoreError::NotFound(_) => bot_not_found(bot_id),
        other => store_error(other),
    }
}

fn internal(err: StoreError) -> RpcError {
    RpcError::Internal(err.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::protocol::error::{CHIEF_REQUIRED, INVALID_PARAMS};
    use crate::host::protocol::jsonrpc::{JsonRpcRequest, RequestId};
    use crate::host::protocol::{
        BOT_MARK_READ, CREW_CREATE, CREW_LIST, CREW_PIN, CREW_REMOVE, CREW_REPLACE_PIN,
        CREW_THREAD, CREW_UPDATE, HOST_HELLO, INBOX_LIST, THREAD_OPEN, THREAD_STATE,
    };
    use serde_json::{json, Value};

    fn host() -> (HostSession, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let mut session = HostSession::load(&dir.path().join("data"));
        session
            .handle_request(req(1, HOST_HELLO, None))
            .result
            .expect("hello");
        (session, dir)
    }

    fn req(id: i64, method: &str, params: Option<Value>) -> JsonRpcRequest {
        JsonRpcRequest::new(RequestId::Number(id), method, params)
    }

    fn ok(session: &mut HostSession, method: &str, params: Value) -> Value {
        let response = session.handle_request(req(7, method, Some(params)));
        assert!(response.error.is_none(), "{method}: {:?}", response.error);
        response.result.expect("result")
    }

    fn err(session: &mut HostSession, method: &str, params: Value) -> crate::host::JsonRpcError {
        session
            .handle_request(req(8, method, Some(params)))
            .error
            .unwrap_or_else(|| panic!("{method} was expected to fail"))
    }

    fn bots(session: &mut HostSession) -> Vec<Value> {
        ok(session, CREW_LIST, json!({}))["bots"]
            .as_array()
            .expect("bots")
            .clone()
    }

    fn find<'a>(bots: &'a [Value], name: &str) -> &'a Value {
        bots.iter()
            .find(|bot| bot["name"] == name)
            .unwrap_or_else(|| panic!("no bot named {name}"))
    }

    fn add_bot(session: &mut HostSession, name: &str) -> Value {
        ok(
            session,
            CREW_CREATE,
            json!({
                "name": name,
                "harnessId": "claude",
                "instructions": format!("Draft in my voice as {name}."),
            }),
        )
    }

    /// The red dot on a crew blob (#22, #24).
    ///
    /// `Bot.unread` has been a prop since the prototype and `Avatar` has drawn
    /// the dot for it just as long, but `BotView` had no such field — so in
    /// the shipped app the dot could not appear however much was waiting, and
    /// the only `true` anywhere was a fixture.
    #[test]
    fn a_bot_with_cards_waiting_comes_back_with_a_count() {
        let (mut session, _dir) = host();
        let writer = add_bot(&mut session, "Writer")["botId"]
            .as_str()
            .unwrap()
            .to_string();
        let thread = ok(&mut session, CREW_THREAD, json!({ "botId": writer }))["threadId"]
            .as_str()
            .unwrap()
            .to_string();

        // Everyone starts at zero, including the bot whose thread now exists:
        // a thread is not a card.
        for bot in bots(&mut session) {
            assert_eq!(bot["unread"], json!(0), "{}", bot["name"]);
        }

        let store = session.store.as_ref().expect("store");
        store.set_thread_state(&thread, "folded").unwrap();
        store
            .resurface_thread(
                &thread,
                "folded",
                "done",
                "done",
                "Overnight mail summarised",
                "18 read, 3 need a reply",
                None,
                None,
            )
            .unwrap();

        let crew = bots(&mut session);
        assert_eq!(find(&crew, "Writer")["unread"], json!(1));
        // And nobody else's blob lights up for it.
        for bot in &crew {
            if bot["name"] != json!("Writer") {
                assert_eq!(bot["unread"], json!(0), "{}", bot["name"]);
            }
        }
    }

    /// The second line of a bot's sidebar chat row (`BotStrip.tsx`).
    ///
    /// The whole path in one test: chunks land in the transcript, the preview
    /// is maintained as they land, and `crew/list` reads it back grouped by
    /// bot. A bot nobody has talked to answers no preview at all — the row
    /// then shows what the bot is *for*, which is a different sentence from a
    /// blank one.
    #[test]
    fn a_bot_that_has_been_talked_to_comes_back_with_its_last_line() {
        let (mut session, _dir) = host();
        let writer = add_bot(&mut session, "Writer")["botId"]
            .as_str()
            .unwrap()
            .to_string();
        let thread = ok(&mut session, CREW_THREAD, json!({ "botId": writer }))["threadId"]
            .as_str()
            .unwrap()
            .to_string();

        for bot in bots(&mut session) {
            assert_eq!(bot["preview"], Value::Null, "{}", bot["name"]);
        }

        // As an adapter streams it: one message, several chunks.
        for piece in ["Digest is", " parked until", " you read it."] {
            session.observe_preview(
                &thread,
                &json!({
                    "sessionUpdate": "agent_message_chunk",
                    "content": { "type": "text", "text": piece },
                }),
            );
        }

        let crew = bots(&mut session);
        assert_eq!(
            find(&crew, "Writer")["preview"],
            json!("Digest is parked until you read it.")
        );
        for bot in &crew {
            if bot["name"] != json!("Writer") {
                assert_eq!(bot["preview"], Value::Null, "{}", bot["name"]);
            }
        }
    }

    #[test]
    fn an_empty_crew_starts_with_only_chief_and_bot_recruiter() {
        let (mut session, _dir) = host();
        let crew = bots(&mut session);

        let names: Vec<&str> = crew
            .iter()
            .map(|bot| bot["name"].as_str().unwrap())
            .collect();
        assert_eq!(names, vec!["Chief", "Bot Recruiter"]);
        // Chief first, and the only one of them.
        assert_eq!(crew[0]["isChief"], true);
        assert_eq!(crew.iter().filter(|bot| bot["isChief"] == true).count(), 1);
        // Every bot names an engine — after #6 that is part of who it is.
        assert!(crew.iter().all(|bot| bot["harnessId"] == "claude"));
    }

    #[test]
    fn every_bot_gets_its_own_memory_directory_with_its_persona_in_it() {
        let (mut session, _dir) = host();
        add_bot(&mut session, "Writer");
        let crew = bots(&mut session);

        let mut dirs: Vec<&str> = crew
            .iter()
            .map(|bot| bot["memoryDir"].as_str().expect("memoryDir"))
            .collect();
        let count = dirs.len();
        dirs.sort_unstable();
        dirs.dedup();
        assert_eq!(dirs.len(), count, "two bots shared a memory directory");

        let writer = find(&crew, "Writer");
        let dir = std::path::Path::new(writer["memoryDir"].as_str().unwrap());
        let instructions = std::fs::read_to_string(dir.join(memory::INSTRUCTIONS_FILE)).unwrap();
        assert!(instructions.contains("Draft in my voice"));
        assert!(dir.join(memory::MEMORY_FILE).exists());
    }

    #[test]
    fn adding_from_a_template_copies_it_and_then_forgets_it() {
        let (mut session, _dir) = host();

        let expense = ok(
            &mut session,
            CREW_CREATE,
            json!({ "templateId": "expense" }),
        );
        assert_eq!(expense["name"], "Expense Manager");
        assert_eq!(expense["color"], "b-green");
        assert_eq!(expense["tools"], json!(["gmail", "drive"]));
        assert_eq!(expense["templateId"], "expense");
        assert_eq!(expense["isChief"], false);

        // Edit the instance...
        let bot_id = expense["botId"].as_str().unwrap().to_string();
        let edited = ok(
            &mut session,
            CREW_UPDATE,
            json!({ "botId": bot_id, "name": "Receipts", "tools": ["gmail"] }),
        );
        assert_eq!(edited["name"], "Receipts");
        assert_eq!(edited["tools"], json!(["gmail"]));
        // ...and the pack is untouched, so a second copy is the original.
        let again = ok(
            &mut session,
            CREW_CREATE,
            json!({ "templateId": "expense" }),
        );
        assert_eq!(again["name"], "Expense Manager");
        assert_eq!(again["tools"], json!(["gmail", "drive"]));
        assert_ne!(again["botId"], edited["botId"]);
        assert_ne!(again["memoryDir"], edited["memoryDir"]);

        let listed = ok(&mut session, CREW_LIST, json!({}));
        assert_eq!(listed["templates"].as_array().unwrap().len(), 4);
        assert_eq!(listed["templates"][0]["templateId"], "expense");
    }

    /// The editor sends the whole form, so a save has to be able to override
    /// every field the template would have supplied.
    #[test]
    fn an_explicit_field_beats_the_template_it_came_from() {
        let (mut session, _dir) = host();

        let bot = ok(
            &mut session,
            CREW_CREATE,
            json!({
                "templateId": "ops",
                "name": "Night Watch",
                "harnessId": "claude",
            }),
        );
        assert_eq!(bot["name"], "Night Watch");
        assert_eq!(bot["harnessId"], "claude");
        // Untouched fields still come from the pack.
        assert_eq!(bot["color"], "b-orange");
        assert_eq!(bot["tools"], json!(["terminal", "slack"]));
    }

    #[test]
    fn a_blank_bot_needs_a_name_and_a_real_harness() {
        let (mut session, _dir) = host();

        let nameless = err(&mut session, CREW_CREATE, json!({}));
        assert_eq!(nameless.code, INVALID_PARAMS);

        let bad_harness = err(
            &mut session,
            CREW_CREATE,
            json!({ "name": "Ghost", "harnessId": "not-installed" }),
        );
        assert_eq!(bad_harness.code, INVALID_PARAMS);
        assert!(bad_harness.message.contains("no such harness"));

        // Nothing was written by either attempt.
        assert_eq!(bots(&mut session).len(), 2);
    }

    /// A chip the host cannot resolve is a capability that silently never
    /// arrives in the session (#18). Refuse it at the write.
    #[test]
    fn a_tool_no_catalog_knows_is_refused_and_duplicates_collapse() {
        let (mut session, _dir) = host();

        let unknown = err(
            &mut session,
            CREW_CREATE,
            json!({ "name": "Curious", "harnessId": "claude", "tools": ["telepathy"] }),
        );
        assert_eq!(unknown.code, INVALID_PARAMS);
        assert!(unknown.message.contains("telepathy"), "{}", unknown.message);

        let bot = ok(
            &mut session,
            CREW_CREATE,
            json!({
                "name": "Curious",
                "harnessId": "claude",
                "tools": ["gmail", " gmail ", "", "browser"],
            }),
        );
        assert_eq!(bot["tools"], json!(["gmail", "browser"]));

        // Chief's host tools are not MCP, and they are still legal ids.
        let chief = find(&bots(&mut session), "Chief").clone();
        let kept = ok(
            &mut session,
            CREW_UPDATE,
            json!({ "botId": chief["botId"], "tools": ["handoff_to_bot", "fold_thread"] }),
        );
        assert_eq!(kept["tools"], json!(["handoff_to_bot", "fold_thread"]));
    }

    #[test]
    fn an_unrenderable_colour_is_refused() {
        let (mut session, _dir) = host();
        let bad = err(
            &mut session,
            CREW_CREATE,
            json!({ "name": "Beige", "harnessId": "claude", "color": "beige" }),
        );
        assert_eq!(bad.code, INVALID_PARAMS);
        assert!(bad.message.contains("b-teal"), "{}", bad.message);
    }

    /// A patch moves the columns it names and nothing else — the bug this
    /// guards is a harness change wiping the persona.
    #[test]
    fn a_partial_save_leaves_the_rest_of_the_record_alone() {
        let (mut session, _dir) = host();
        let writer = add_bot(&mut session, "Writer");

        let after = ok(
            &mut session,
            CREW_UPDATE,
            json!({ "botId": writer["botId"], "harnessId": "codex" }),
        );
        assert_eq!(after["harnessId"], "codex");
        assert_eq!(after["instructions"], writer["instructions"]);
        assert_eq!(after["tools"], writer["tools"]);
        assert_eq!(after["color"], writer["color"]);
        assert_eq!(after["createdAt"], writer["createdAt"]);
    }

    #[test]
    fn saving_a_persona_rewrites_instructions_md_and_never_memory_md() {
        let (mut session, _dir) = host();
        let writer = add_bot(&mut session, "Writer");
        let dir = std::path::PathBuf::from(writer["memoryDir"].as_str().unwrap());

        let learned = "# Writer — memory\n\nJabree hates exclamation marks.\n";
        std::fs::write(dir.join(memory::MEMORY_FILE), learned).unwrap();

        ok(
            &mut session,
            CREW_UPDATE,
            json!({ "botId": writer["botId"], "instructions": "Short and plain." }),
        );

        let instructions = std::fs::read_to_string(dir.join(memory::INSTRUCTIONS_FILE)).unwrap();
        assert!(instructions.contains("Short and plain."));
        assert_eq!(
            std::fs::read_to_string(dir.join(memory::MEMORY_FILE)).unwrap(),
            learned
        );
    }

    #[test]
    fn chief_can_be_edited_but_never_removed() {
        let (mut session, _dir) = host();
        let chief = find(&bots(&mut session), "Chief").clone();

        let edited = ok(
            &mut session,
            CREW_UPDATE,
            json!({ "botId": chief["botId"], "instructions": "Route work. Ask before spending." }),
        );
        assert_eq!(edited["instructions"], "Route work. Ask before spending.");
        assert_eq!(edited["isChief"], true);

        let refused = err(
            &mut session,
            CREW_REMOVE,
            json!({ "botId": chief["botId"] }),
        );
        assert_eq!(refused.code, CHIEF_REQUIRED);
        assert_eq!(refused.data.unwrap()["botId"], chief["botId"]);
        assert_eq!(
            bots(&mut session)
                .iter()
                .filter(|bot| bot["isChief"] == true)
                .count(),
            1
        );
    }

    /// Removing a bot must not remove the work it started: `threads.bot_id` is
    /// `ON DELETE SET NULL` and every thread carries its own cwd and harness.
    #[test]
    fn removing_a_bot_detaches_its_threads_and_keeps_its_notes() {
        let (mut session, _dir) = host();
        let research = add_bot(&mut session, "Research");
        let bot_id = research["botId"].as_str().unwrap().to_string();
        let dir = std::path::PathBuf::from(research["memoryDir"].as_str().unwrap());

        ok(
            &mut session,
            THREAD_OPEN,
            json!({
                "threadId": "t-brief",
                "title": "Brief me on ACP",
                "cwd": std::env::temp_dir().to_string_lossy(),
                "harnessId": "claude",
                "botId": bot_id,
            }),
        );

        let removed = ok(&mut session, CREW_REMOVE, json!({ "botId": bot_id }));
        assert_eq!(removed["removed"], true);
        assert_eq!(removed["detachedThreads"], 1);
        assert_eq!(removed["memoryDir"], research["memoryDir"]);

        assert!(bots(&mut session)
            .iter()
            .all(|bot| bot["name"] != json!("Research")));

        // The thread is still there, still knows where it works.
        let thread = ok(&mut session, THREAD_STATE, json!({ "threadId": "t-brief" }));
        assert!(thread["botId"].is_null());
        assert_eq!(thread["title"], "Brief me on ACP");
        // And the notes are where the result said they are.
        assert!(dir.join(memory::MEMORY_FILE).exists());
    }

    #[test]
    fn removing_a_bot_that_is_not_there_says_so() {
        let (mut session, _dir) = host();
        let missing = err(&mut session, CREW_REMOVE, json!({ "botId": "nobody" }));
        assert_eq!(missing.code, INVALID_PARAMS);
        assert!(missing.message.contains("nobody"));
    }

    /// A real 1x1 PNG, base64 and padded — the smallest thing that is
    /// genuinely an icon rather than a string that looks like one.
    const PIXEL: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

    #[test]
    fn a_bot_can_be_given_a_picture_replace_it_and_take_it_away() {
        let (mut session, _dir) = host();

        // Created with one: the field comes back on the record the editor is.
        let made = ok(
            &mut session,
            CREW_CREATE,
            json!({ "name": "Mira", "harnessId": "claude", "image": PIXEL }),
        );
        assert_eq!(made["image"], PIXEL);
        let bot_id = made["botId"].as_str().unwrap().to_string();

        // A patch that does not mention the icon leaves it alone. This is the
        // case the nested `Option` in `BotPatch` exists for: renaming a bot
        // used to be the only way to lose its picture.
        let renamed = ok(
            &mut session,
            CREW_UPDATE,
            json!({ "botId": bot_id, "name": "Mira Ops" }),
        );
        assert_eq!(renamed["name"], "Mira Ops");
        assert_eq!(renamed["image"], PIXEL);

        // The empty string is how the editor says "take it away", and what
        // comes back has no icon at all rather than an icon of nothing.
        let cleared = ok(
            &mut session,
            CREW_UPDATE,
            json!({ "botId": bot_id, "image": "" }),
        );
        assert!(cleared.get("image").is_none(), "{cleared}");

        // And it is gone from the store, not just from the answer.
        let listed = bots(&mut session);
        assert!(find(&listed, "Mira Ops").get("image").is_none());
    }

    #[test]
    fn a_bot_without_a_picture_simply_has_no_icon_field() {
        let (mut session, _dir) = host();
        // The shipped crew wears colours and initials, so nothing seeded
        // carries an icon — `image: null` on every row would be six lies the
        // renderer has to unpick.
        for bot in bots(&mut session) {
            assert!(bot.get("image").is_none(), "{bot}");
        }
    }

    #[test]
    fn an_icon_that_could_fetch_or_execute_is_refused() {
        let (mut session, _dir) = host();

        // Each of these is a way to get something that is not pixels into an
        // `<img src>` the renderer builds from a host row. The renderer checks
        // them too; this is the check that holds when the caller is not the
        // renderer.
        for bad in [
            "javascript:alert(1)",
            "http://example.com/avatar.png",
            "data:image/svg+xml;base64,PHN2Zy8+",
            "data:text/html;base64,PGI+",
            "data:image/png;base64,not base64!",
            "data:image/png;base64,abcde",
        ] {
            let refused = err(
                &mut session,
                CREW_CREATE,
                json!({ "name": "Bad", "harnessId": "claude", "image": bad }),
            );
            assert_eq!(refused.code, INVALID_PARAMS, "{bad} was accepted");
        }

        // Nothing was written on the way past any of them.
        assert!(bots(&mut session).iter().all(|bot| bot["name"] != "Bad"));
    }

    #[test]
    fn an_icon_bigger_than_the_cap_is_refused_with_its_size() {
        let (mut session, _dir) = host();
        // Valid base64 of one byte over the cap, so the only thing wrong with
        // it is that it is too big.
        let oversize = format!(
            "data:image/png;base64,{}",
            "A".repeat((MAX_IMAGE_BYTES + 1).div_ceil(3) * 4)
        );

        let refused = err(
            &mut session,
            CREW_CREATE,
            json!({ "name": "Huge", "harnessId": "claude", "image": oversize }),
        );
        assert_eq!(refused.code, INVALID_PARAMS);
        assert!(refused.message.contains("256 KiB"), "{}", refused.message);
    }

    #[test]
    fn the_cap_is_measured_in_decoded_bytes_not_characters() {
        // Base64 is a third bigger than what it carries, so measuring the
        // string would refuse icons a third smaller than the cap says.
        let at_cap = "A".repeat(MAX_IMAGE_BYTES.div_ceil(3) * 4);
        assert_eq!(decoded_len(&at_cap), MAX_IMAGE_BYTES.div_ceil(3) * 3);
        assert_eq!(decoded_len("AAAA"), 3);
        assert_eq!(decoded_len("AAA="), 2);
        assert_eq!(decoded_len("AA=="), 1);
    }

    #[test]
    fn the_host_tools_the_grid_needs_to_name_come_with_the_crew() {
        let (mut session, _dir) = host();
        let listed = ok(&mut session, CREW_LIST, json!({}));

        let host_tools = listed["hostTools"].as_array().unwrap();
        let handoff = host_tools
            .iter()
            .find(|tool| tool["id"] == "handoff_to_bot")
            .expect("handoff_to_bot");
        assert_eq!(handoff["label"], "Handoff");
        // Chief's seeded chips are exactly ids this list can name.
        let chief = find(listed["bots"].as_array().unwrap(), "Chief");
        for tool in chief["tools"].as_array().unwrap() {
            assert!(
                host_tools.iter().any(|known| known["id"] == *tool),
                "Chief carries {tool}, which nothing can label"
            );
        }
    }

    fn bot_id(bot: &Value) -> String {
        bot["botId"].as_str().unwrap().to_string()
    }

    /// The crew list's names in the order it answers them.
    fn order(session: &mut HostSession) -> Vec<String> {
        bots(session)
            .iter()
            .map(|bot| bot["name"].as_str().unwrap().to_string())
            .collect()
    }

    fn pinned(result: &Value) -> Vec<String> {
        result["pinned"]
            .as_array()
            .unwrap()
            .iter()
            .map(|id| id.as_str().unwrap().to_string())
            .collect()
    }

    /// JAB-006: pinned bots come straight after Chief, in the order they
    /// were pinned, and the order outlives the process.
    #[test]
    fn pinned_bots_list_after_chief_in_pin_order_and_survive_a_reload() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        let (writer, scout) = {
            let mut session = HostSession::load(&data);
            session.handle_request(req(1, HOST_HELLO, None));
            let writer = bot_id(&add_bot(&mut session, "Writer"));
            let scout = bot_id(&add_bot(&mut session, "Scout"));
            let before = order(&mut session);

            let first = ok(
                &mut session,
                CREW_PIN,
                json!({ "botId": scout, "pinned": true }),
            );
            assert_eq!(pinned(&first), vec![scout.clone()]);
            let second = ok(
                &mut session,
                CREW_PIN,
                json!({ "botId": writer, "pinned": true }),
            );
            assert_eq!(pinned(&second), vec![scout.clone(), writer.clone()]);
            // Pinning twice keeps the slot: a double click cannot reshuffle.
            let again = ok(
                &mut session,
                CREW_PIN,
                json!({ "botId": scout, "pinned": true }),
            );
            assert_eq!(pinned(&again), vec![scout.clone(), writer.clone()]);

            let listed = bots(&mut session);
            assert!(listed[0]["isChief"].as_bool().unwrap());
            assert_eq!(listed[1]["name"], "Scout");
            assert_eq!(listed[1]["pinnedOrder"], json!(0));
            assert_eq!(listed[2]["name"], "Writer");
            assert_eq!(listed[2]["pinnedOrder"], json!(1));
            // Everyone else keeps the order they had, and no pin field.
            let rest: Vec<&Value> = listed[3..].iter().collect();
            assert!(rest.iter().all(|bot| bot.get("pinnedOrder").is_none()));
            assert_eq!(listed.len(), before.len());
            (writer, scout)
        };

        let mut reloaded = HostSession::load(&data);
        reloaded.handle_request(req(1, HOST_HELLO, None));
        let names = order(&mut reloaded);
        assert_eq!(&names[1..3], ["Scout", "Writer"]);

        // Unpinning closes the gap rather than leaving slot 0 empty.
        let after = ok(
            &mut reloaded,
            CREW_PIN,
            json!({ "botId": scout, "pinned": false }),
        );
        assert_eq!(pinned(&after), vec![writer.clone()]);
        let listed = bots(&mut reloaded);
        assert_eq!(find(&listed, "Writer")["pinnedOrder"], json!(0));
        assert!(find(&listed, "Scout").get("pinnedOrder").is_none());
    }

    /// Chief is first by construction; a pin would be a second idea of "top".
    #[test]
    fn chief_cannot_be_pinned_and_an_unknown_bot_is_not_found() {
        let (mut session, _dir) = host();
        let chief = bot_id(
            bots(&mut session)
                .iter()
                .find(|bot| bot["isChief"] == json!(true))
                .unwrap(),
        );
        let refused = err(
            &mut session,
            CREW_PIN,
            json!({ "botId": chief, "pinned": true }),
        );
        assert_eq!(refused.code, INVALID_PARAMS);
        let missing = err(
            &mut session,
            CREW_PIN,
            json!({ "botId": "nobody", "pinned": true }),
        );
        assert!(missing.message.contains("no such bot"), "{:?}", missing);
        let blank = err(
            &mut session,
            CREW_PIN,
            json!({ "botId": " ", "pinned": true }),
        );
        assert_eq!(blank.code, INVALID_PARAMS);
    }

    /// JAB-008: replace swaps who sits in a slot and nothing else — config,
    /// standing thread and its cards are untouched for both bots.
    #[test]
    fn replacing_a_pinned_bot_moves_only_the_slot() {
        let (mut session, _dir) = host();
        let writer = bot_id(&add_bot(&mut session, "Writer"));
        let scout = bot_id(&add_bot(&mut session, "Scout"));
        let critic = bot_id(&add_bot(&mut session, "Critic"));
        let writer_thread = ok(&mut session, CREW_THREAD, json!({ "botId": writer }))["threadId"]
            .as_str()
            .unwrap()
            .to_string();
        ok(
            &mut session,
            CREW_PIN,
            json!({ "botId": writer, "pinned": true }),
        );
        ok(
            &mut session,
            CREW_PIN,
            json!({ "botId": scout, "pinned": true }),
        );
        let before = find(&bots(&mut session), "Writer").clone();

        // An unpinned replacement takes the slot; the replaced bot drops out.
        let swapped = ok(
            &mut session,
            CREW_REPLACE_PIN,
            json!({ "botId": writer, "withBotId": critic }),
        );
        assert_eq!(pinned(&swapped), vec![critic.clone(), scout.clone()]);
        let listed = bots(&mut session);
        let after = find(&listed, "Writer");
        assert!(after.get("pinnedOrder").is_none());
        for field in ["instructions", "harnessId", "tools", "color", "name"] {
            assert_eq!(after[field], before[field], "{field}");
        }
        // The standing thread is the same row it was.
        let state = ok(
            &mut session,
            THREAD_STATE,
            json!({ "threadId": writer_thread }),
        );
        assert_eq!(state["botId"], json!(writer));
        let again = ok(&mut session, CREW_THREAD, json!({ "botId": writer }));
        assert_eq!(again["threadId"], json!(writer_thread));

        // A pinned replacement trades places, so nobody falls off the top.
        let traded = ok(
            &mut session,
            CREW_REPLACE_PIN,
            json!({ "botId": critic, "withBotId": scout }),
        );
        assert_eq!(pinned(&traded), vec![scout.clone(), critic.clone()]);

        // The refusals: not pinned, self, unknown.
        let unpinned = err(
            &mut session,
            CREW_REPLACE_PIN,
            json!({ "botId": writer, "withBotId": scout }),
        );
        assert_eq!(unpinned.code, INVALID_PARAMS);
        let itself = err(
            &mut session,
            CREW_REPLACE_PIN,
            json!({ "botId": scout, "withBotId": scout }),
        );
        assert_eq!(itself.code, INVALID_PARAMS);
        let unknown = err(
            &mut session,
            CREW_REPLACE_PIN,
            json!({ "botId": scout, "withBotId": "nobody" }),
        );
        assert!(unknown.message.contains("no such bot"), "{:?}", unknown);
        assert_eq!(
            pinned(&ok(
                &mut session,
                CREW_PIN,
                json!({ "botId": scout, "pinned": true })
            )),
            vec![scout.clone(), critic.clone()]
        );
    }

    /// Removing a pinned bot closes its slot.
    #[test]
    fn removing_a_pinned_bot_closes_up_the_slots() {
        let (mut session, _dir) = host();
        let writer = bot_id(&add_bot(&mut session, "Writer"));
        let scout = bot_id(&add_bot(&mut session, "Scout"));
        ok(
            &mut session,
            CREW_PIN,
            json!({ "botId": writer, "pinned": true }),
        );
        ok(
            &mut session,
            CREW_PIN,
            json!({ "botId": scout, "pinned": true }),
        );
        ok(&mut session, CREW_REMOVE, json!({ "botId": writer }));
        assert_eq!(find(&bots(&mut session), "Scout")["pinnedOrder"], json!(0));
    }

    /// JAB-007: one call clears every card on every thread this bot owns,
    /// and only this bot's.
    #[test]
    fn bot_mark_read_clears_every_thread_the_bot_owns_and_nobody_elses() {
        let (mut session, _dir) = host();
        let writer = bot_id(&add_bot(&mut session, "Writer"));
        let scout = bot_id(&add_bot(&mut session, "Scout"));
        let mut threads = Vec::new();
        for bot in [&writer, &scout] {
            let thread = ok(&mut session, CREW_THREAD, json!({ "botId": bot }))["threadId"]
                .as_str()
                .unwrap()
                .to_string();
            threads.push(thread);
        }
        // A code thread Writer also owns.
        ok(
            &mut session,
            THREAD_OPEN,
            json!({
                "threadId": "t-writer-code",
                "title": "Polish copy",
                "cwd": std::env::temp_dir().to_string_lossy(),
                "harnessId": "claude",
                "botId": writer,
            }),
        );
        threads.push("t-writer-code".into());
        let store = session.store.as_ref().expect("store");
        for thread in &threads {
            store.set_thread_state(thread, "folded").unwrap();
            store
                .resurface_thread(
                    thread, "folded", "done", "done", "Finished", "finished", None, None,
                )
                .unwrap();
        }
        // A second card on Writer's code thread: still one *thread*.
        store
            .insert_inbox_event("t-writer-code", None, "pr", "PR #4", "Red", None)
            .unwrap();
        // An ask on Writer's folderless standing thread — the renderer has no
        // folder row to learn the owner from, so it will not name it — and
        // one on Scout's, which it names by mistake.
        let ask = |id: &str, thread: &str| crate::host::store::NewPermissionRequest {
            id: id.into(),
            thread_id: thread.into(),
            run_id: None,
            kind: Some("execute".into()),
            title: "Run a command".into(),
            subject_json: "{}".into(),
            options_json: "[]".into(),
            ask: "permission".into(),
            method: None,
        };
        store
            .insert_permission_request(&ask("req-writer-ask", &threads[0]))
            .unwrap();
        store
            .insert_permission_request(&ask("req-scout-ask", &threads[1]))
            .unwrap();
        let crew = bots(&mut session);
        assert_eq!(find(&crew, "Writer")["unread"], json!(3));
        // Cards: 3 on two threads; the ask's thread is one of them.
        assert_eq!(find(&crew, "Writer")["unreadThreads"], json!(2));
        assert_eq!(find(&crew, "Scout")["unread"], json!(1));
        assert_eq!(find(&crew, "Scout")["unreadThreads"], json!(1));

        let result = ok(
            &mut session,
            BOT_MARK_READ,
            json!({ "botId": writer, "notificationIds": ["req-scout-ask"] }),
        );
        // Three cards plus Writer's own ask; Scout's ask is refused.
        assert_eq!(result["updated"], json!(4));
        assert_eq!(result["unread"], json!(1));
        let crew = bots(&mut session);
        assert_eq!(find(&crew, "Writer")["unread"], json!(0));
        assert_eq!(find(&crew, "Writer")["unreadThreads"], json!(0));
        assert_eq!(find(&crew, "Scout")["unread"], json!(1));
        let inbox = ok(&mut session, INBOX_LIST, json!({}));
        let read_ids = inbox["readIds"].as_array().unwrap();
        assert!(read_ids.contains(&json!("req-writer-ask")));
        assert!(!read_ids.contains(&json!("req-scout-ask")));
        assert_eq!(inbox["threadBots"][&threads[0]], json!(writer));

        let missing = err(&mut session, BOT_MARK_READ, json!({ "botId": "nobody" }));
        assert!(missing.message.contains("no such bot"), "{:?}", missing);
        let blank = err(
            &mut session,
            BOT_MARK_READ,
            json!({ "botId": writer, "notificationIds": [" "] }),
        );
        assert_eq!(blank.code, INVALID_PARAMS);
    }
}
