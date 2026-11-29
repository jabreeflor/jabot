//! Test-only ACP agent. Speaks ACP v1 JSON-RPC over newline-delimited stdio.
//!
//! Modes (first arg):
//! - `echo` (default): initialize, session/new, stream one agent chunk, return
//! - `cursor-login`: advertise `cursor_login` and require `authenticate`
//! - `cursor-auth-fail`: `authenticate` fails — startup must not look like success
//! - `cursor-ask`: send a blocking `cursor/ask_question`, wait for the answer,
//!   stream it back as `outcome=<json>` and end the turn — so a test can see
//!   exactly what reached the agent (#298)
//! - `cursor-plan`: the same with `cursor/create_plan`
//! - `cursor-ask-expire`: send the question and end the turn without waiting
//!   — an agent that stopped waiting, so the host must expire the ask
//! - `cursor-ask-exit`: send the question and exit — an adapter that died
//!   holding the ask, so the host must mark it unavailable
//! - `cursor-ask-bad`: send a `cursor/ask_question` with no questions in it;
//!   the host must refuse it (`-32601`) rather than draw it, and the agent
//!   streams `refused=<code>` and ends the turn
//! - `cursor-todos`: send `cursor/update_todos`, an extension the host does
//!   not render; the agent streams `refused=<code>` and ends the turn
//! - `permission`: request `session/request_permission` before completing
//! - `read-permission`: same, but a `read` tool call — the one kind Wait for
//!   Inbox is allowed to answer on the user's behalf
//! - `hang`: stream a chunk and then go silent forever, so the idle-timeout
//!   backstop has something real to fire on
//! - `fail`: return a non-`end_turn` stop reason
//! - `late-end`: stream a chunk, stay quiet long enough for the idle-timeout
//!   backstop to fire, and only then return `end_turn`
//! - `v2-idle`: report going idle with **no** stop reason before returning
//!   `end_turn` on the prompt response — the shape an ACP v2 adapter has, and
//!   the one where idleness alone must not be read as an outcome
//! - `tools`: stream a plan, a read tool call that completes, an edit with a
//!   diff, and a tool call whose `kind` is one nothing has ever heard of — the
//!   shapes #14's renderer has to map, including the one it must not die on
//! - `cancellable`: hold the turn open until `session/cancel`, then end it
//!   with `stopReason: cancelled` — what a real adapter does, and what an
//!   interrupt-then-redispatch depends on
//! - `grandchild`: spawn a `sleep` grandchild in the same process group
//! - `old-acp`: answer `initialize` with a protocol version older than the
//!   host speaks, so the Doctor's deep probe has a real outdated adapter
//! - `resumable`: advertise `sessionCapabilities.resume` + `close` and answer
//!   `session/resume` and `session/close` — an adapter the supervisor can hand
//!   a session back to instead of starting a new one (#21)
//! - `loadable`: advertise `loadSession` only, and answer `session/load` by
//!   replaying two messages the way a real agent replays its history
//! - `v2-cancel`: hold the turn open, and end it on `session/cancel` with an
//!   idle `state_update` carrying the stop reason and **no** prompt response —
//!   the ACP v2 completion shape, and the one where a turn ends without the
//!   response the v1 path hangs its bookkeeping on
//! - `orphan-stdout`: fork a grandchild that inherits stdout, then exit —
//!   a dead adapter whose stdout pipe never closes, so EOF never comes and
//!   only reaping the pid can tell the host the session is gone
//! - `gated`: hold the turn open until the test says what happens next, by
//!   writing the gate file named in the second argument. Fold is the one
//!   feature that cannot be proved against an agent that finishes on its own:
//!   the thread has to still be *running* at the moment it is folded, and then
//!   go on running, and only then end. A sleep would make that a race; a gate
//!   makes it an ordering. See [`wait_for_gate`] for the script it reads.
//!   A `chunk:…` step streams that text and continues, so a scroll test can
//!   grow the transcript without inventing a second agent.
//! - `pump`: like `gated`, but the gate file is consumed and can be written
//!   again. Each pulse is more `chunk:…` steps and/or a stop reason. Browser
//!   scroll and streaming tests use this so chunks arrive only when the
//!   test releases them.
//! - `empty-reply`: end the turn with `end_turn` and no agent text — the host
//!   must rewrite that as `empty_response`, not a silent success
//! - `auth-fail`: reject `session/new` with an authentication error
//! - `say`: stream the prompt back as an `agent_message_chunk` and end the
//!   turn — prose with no tool call and no URL. What an agent that only
//!   *claims* to have opened a pull request looks like, which is what arms the
//!   host's post-turn `gh` probe without proving anything (#28).
//! - `auth-fail`: refuse `initialize` the way Copilot CLI does when no GitHub
//!   credentials are present — a startup failure that must never look like a
//!   successful prompt (#221).
//! - `empty-reply-logged-out`: empty `end_turn` after writing a sign-in error
//!   to stderr — the Claude Code "failed: no reply" path with a known cause
//! - `empty-reply-model`: empty `end_turn` after writing an unsupported-model
//!   line to stderr
//! - `exit-before-reply`: exit on `session/prompt` with no ACP response, after
//!   writing a crash line to stderr — a harness process that dies mid-turn

use std::io::{self, BufRead, Write};
use std::process::{Command, Stdio};

fn main() {
    let mode = std::env::args().nth(1).unwrap_or_else(|| "echo".into());
    if mode == "silent-launch" && std::env::args().any(|arg| arg == "--model") {
        std::process::exit(2);
    }
    if mode == "reject-launch-model" && std::env::args().any(|arg| arg == "--model") {
        eprintln!("Unsupported model passed to --model");
        std::process::exit(2);
    }
    if mode == "grandchild" {
        spawn_linger_grandchild(std::env::args().nth(2));
    }

    let stdin = io::stdin();
    let mut stdout = io::stdout();
    let mut session_id: Option<String> = None;
    let mut pending_prompt_id: Option<serde_json::Value> = None;
    // What a `gated` turn still has to do. Empty for every other mode, which
    // is what keeps their behaviour exactly as it was.
    let mut steps: Vec<String> = Vec::new();
    let mut ask_seq: i64 = 9001;
    // One process can carry several sessions: a `SessionScope::Profile`
    // harness multiplexes JaBot's chats onto one adapter (#13, #21). A fake
    // that answered every `session/new` with the same id could not tell
    // multiplexing from misrouting, which is the only thing such a test is
    // for. First is still `sess-fake-1`, so nothing that asserts on it moves.
    let mut sessions_minted: u32 = 0;
    let mut prompts_received: u32 = 0;
    let mut authenticated = !matches!(mode.as_str(), "cursor-login" | "cursor-auth-fail");

    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let Ok(msg) = serde_json::from_str::<serde_json::Value>(&line) else {
            eprintln!("fake-acp: bad json: {line}");
            continue;
        };

        if msg.get("method").is_none() {
            if pending_prompt_id.is_some() {
                eprintln!("permission_reply={msg}");
                // A Cursor-shaped mode streams what it was told, verbatim: the
                // test on the other side is about whether the human's choice
                // reached the agent unchanged, and "allowed" would hide a
                // reply that was silently turned into a cancel (#298).
                let text = if mode.starts_with("cursor-") {
                    match (msg.get("result"), msg.get("error")) {
                        (Some(result), _) => format!("outcome={}", result["outcome"]),
                        (None, Some(error)) => format!("refused={}", error["code"]),
                        (None, None) => "allowed".to_string(),
                    }
                } else {
                    "allowed".to_string()
                };
                notify(
                    &mut stdout,
                    "session/update",
                    serde_json::json!({
                        "sessionId": session_id,
                        "sessionUpdate": "agent_message_chunk",
                        "content": { "type": "text", "text": text }
                    }),
                );
                // A gated script can ask for more than one thing in a turn —
                // the read Wait for Inbox answers by itself, and then the
                // execute it must not. Only the last step ends the turn.
                match next_step(&mut steps) {
                    Some(step) if is_tool_kind(&step) => {
                        ask_permission(&mut stdout, &session_id, &step, &mut ask_seq);
                    }
                    step => {
                        if let Some(id) = pending_prompt_id.take() {
                            reply(
                                &mut stdout,
                                Some(id),
                                serde_json::json!({
                                    "stopReason": step.unwrap_or_else(|| "end_turn".into())
                                }),
                            );
                        }
                    }
                }
            }
            continue;
        }

        let method = msg["method"].as_str().unwrap_or("");
        let id = msg.get("id").cloned();
        match method {
            "initialize"
                if mode == "auth-with-model-warning"
                    && std::env::args().any(|arg| arg == "--model") =>
            {
                eprintln!("warning: unsupported model in an unrelated profile");
                reply_error(&mut stdout, id, -32000, "not authenticated");
            }
            "initialize" if mode == "auth-fail" => reply_error(
                &mut stdout,
                id,
                -32000,
                "not authenticated: no authentication information found",
            ),
            "initialize" => reply(
                &mut stdout,
                id,
                serde_json::json!({
                    "protocolVersion": if mode == "old-acp" { 0 } else { 1 },
                    "agentCapabilities": {
                        "loadSession": mode == "loadable",
                        "sessionCapabilities": {
                            "resume": mode == "resumable",
                            "close": mode == "resumable"
                        }
                    },
                    "agentInfo": { "name": "fake-acp-agent", "version": "0.0.0" },
                    "authMethods": if mode.starts_with("cursor-") {
                        serde_json::json!([{ "id": "cursor_login", "name": "Cursor" }])
                    } else {
                        serde_json::json!([])
                    }
                }),
            ),
            "authenticate" => {
                eprintln!("authenticate={}", msg["params"]);
                if mode == "cursor-auth-fail" {
                    error(
                        &mut stdout,
                        id,
                        -32000,
                        "Not authenticated. Run `agent login` or set CURSOR_API_KEY.",
                    );
                } else {
                    authenticated = true;
                    reply(&mut stdout, id, serde_json::json!({}));
                }
            }
            "session/new" => {
                // Echo the params the host sent. The host decides which MCP
                // servers a session sees (#18), and the only honest place to
                // check that from a test is the agent's side of the wire.
                if !authenticated {
                    error(
                        &mut stdout,
                        id,
                        -32000,
                        "Not authenticated. Run `agent login` or set CURSOR_API_KEY.",
                    );
                    continue;
                }
                eprintln!("session_new={}", msg["params"]);
                if mode == "model-with-auth-warning" && msg["params"]["model"].is_string() {
                    eprintln!("login required");
                    reply_error(&mut stdout, id, -32602, "unsupported model");
                    continue;
                }
                if mode == "auth-fail" {
                    error(
                        &mut stdout,
                        id,
                        -32000,
                        "Authentication required. Run `opencode auth login`.",
                    );
                    continue;
                }
                if mode == "reject-session-model" && msg["params"].get("model").is_some() {
                    error(&mut stdout, id, -32602, "Selected model is retired");
                    continue;
                }
                sessions_minted += 1;
                let minted = format!("sess-fake-{sessions_minted}");
                session_id = Some(minted.clone());
                let default_model = if mode == "retired-model" {
                    "replacement"
                } else {
                    "sonnet"
                };
                let current = msg["params"]
                    .get("model")
                    .and_then(|v| v.as_str())
                    .filter(|_| mode != "retired-model")
                    .unwrap_or(default_model);
                let mut info = serde_json::json!({
                    "sessionId": minted,
                    "modes": {"availableModes":[{"id":"agent"},{"id":"agent-full-access"}]},
                    "models": {
                        "availableModels": [
                            { "modelId": default_model, "name": default_model },
                            { "modelId": "opus", "name": "Opus" }
                        ],
                        "currentModelId": current
                    }
                });
                match mode.as_str() {
                    "empty-models" => info["models"] = serde_json::json!({"availableModels":[]}),
                    "old-model" => {
                        info["models"] =
                            serde_json::json!({"availableModels":[{"modelId":"old-model"}]})
                    }
                    "unlisted-models" => {
                        info.as_object_mut().unwrap().remove("models");
                    }
                    _ => {}
                }
                reply(&mut stdout, id, info);
            }
            "session/set_mode"
                if mode == "strict-codex"
                    && !matches!(
                        msg["params"]["modeId"].as_str(),
                        Some("agent" | "agent-full-access")
                    ) =>
            {
                error(&mut stdout, id, -32602, "Mode was not advertised");
            }
            "session/set_model" | "session/set_config" | "session/set_config_option"
                if mode == "retired-model"
                    && (msg["params"]["modelId"] == "gemini-4-neon-high"
                        || msg["params"]["value"] == "gemini-4-neon-high") =>
            {
                error(&mut stdout, id, -32602, "Model retired");
            }
            "session/set_mode" => {
                eprintln!("session_set_mode={}", msg["params"]);
                reply(&mut stdout, id, serde_json::json!({}));
            }
            "session/set_model" => {
                eprintln!("session_set_model={}", msg["params"]);
                reply(&mut stdout, id, serde_json::json!({}));
            }
            "session/set_config" => {
                eprintln!("session_set_config={}", msg["params"]);
                reply(&mut stdout, id, serde_json::json!({}));
            }
            "session/set_config_option" => {
                eprintln!("session_set_config_option={}", msg["params"]);
                reply(&mut stdout, id, serde_json::json!({}));
            }
            "session/resume" => {
                // The host must send back the session it stored, the same
                // absolute cwd, and the same MCP list; a test reads this line.
                eprintln!("session_resume={}", msg["params"]);
                session_id = msg["params"]["sessionId"].as_str().map(str::to_string);
                reply(&mut stdout, id, serde_json::json!({}));
            }
            "session/load" => {
                eprintln!("session_load={}", msg["params"]);
                session_id = msg["params"]["sessionId"].as_str().map(str::to_string);
                // A load replays history *before* the response lands. That
                // ordering is the whole reason the host has to decide what to
                // do with the replay rather than just persisting it.
                for text in ["replayed one", "replayed two"] {
                    notify(
                        &mut stdout,
                        "session/update",
                        serde_json::json!({
                            "sessionId": session_id,
                            "sessionUpdate": "agent_message_chunk",
                            "content": { "type": "text", "text": text }
                        }),
                    );
                }
                reply(&mut stdout, id, serde_json::json!({}));
            }
            "session/close" => {
                eprintln!("session_close={}", msg["params"]);
                reply(&mut stdout, id, serde_json::json!({}));
            }
            "session/prompt" => {
                prompts_received += 1;
                // Echo the prompt the host actually sent. Persona and Jabot
                // context are composed onto the wire (#237); a test that only
                // reads the transcript would miss them.
                eprintln!("session_prompt={}", msg["params"]);
                // Answer *this* prompt's session, not whichever was created
                // last. On a shared process those differ, and an agent that
                // stamped the wrong one would make a misrouting host look
                // correct.
                let session_id = msg["params"]["sessionId"]
                    .as_str()
                    .map(str::to_string)
                    .or_else(|| session_id.clone());
                // Silent when the mode says so, or on every prompt after the
                // first in `first-reply-only`.
                let silent = is_empty_reply_mode(&mode)
                    || (mode == "first-reply-only" && prompts_received > 1);
                if !silent {
                    notify(
                        &mut stdout,
                        "session/update",
                        serde_json::json!({
                            "sessionId": session_id,
                            "sessionUpdate": "agent_message_chunk",
                            "content": { "type": "text", "text": if mode == "whitespace-reply" { " \n " } else { "hello from fake-acp" } }
                        }),
                    );
                }
                match mode.as_str() {
                    "empty-reply-v2" => {
                        notify(
                            &mut stdout,
                            "session/update",
                            serde_json::json!({
                                "sessionId": session_id, "sessionUpdate": "state_update",
                                "sessionState": "idle", "stopReason": "end_turn"
                            }),
                        );
                        reply(
                            &mut stdout,
                            id,
                            serde_json::json!({ "stopReason": "end_turn" }),
                        );
                    }
                    "empty-reply-logged-out" => {
                        eprintln!(
                            "not logged in. Run `claude` once and sign in, or export ANTHROPIC_API_KEY."
                        );
                        reply(
                            &mut stdout,
                            id,
                            serde_json::json!({ "stopReason": "end_turn" }),
                        );
                    }
                    "empty-reply-model" => {
                        eprintln!("unsupported model: claude-opus-4-99 is not available");
                        reply(
                            &mut stdout,
                            id,
                            serde_json::json!({ "stopReason": "end_turn" }),
                        );
                    }
                    // The Claude Code failure that looks like "failed: no reply":
                    // the process ends on the prompt without a chunk or a
                    // `session/prompt` response. Stderr is the only evidence.
                    "exit-before-reply" => {
                        eprintln!("adapter panicked: boom");
                        std::process::exit(1);
                    }
                    // Prose, and nothing else: the agent *says* it opened a
                    // pull request and never prints a URL. `pr-linkage.md` §4
                    // is explicit that this proves nothing — it only raises
                    // the flag that sends the host to ask `gh` at turn end —
                    // so it is the only way to reach rungs 2 and 3 from a real
                    // turn rather than from a unit test's synthetic link.
                    "say" => {
                        let said = prompt_text(&msg["params"]["prompt"]);
                        notify(
                            &mut stdout,
                            "session/update",
                            serde_json::json!({
                                "sessionId": session_id,
                                "sessionUpdate": "agent_message_chunk",
                                "content": { "type": "text", "text": said }
                            }),
                        );
                        reply(
                            &mut stdout,
                            id,
                            serde_json::json!({ "stopReason": "end_turn" }),
                        );
                    }
                    // A shell call whose stdout is whatever the user typed.
                    // `gh pr create` prints the new PR's URL and nothing else,
                    // so a test can hand this agent that one line and exercise
                    // the real linkage path end to end (#28).
                    "execute" => {
                        let said = prompt_text(&msg["params"]["prompt"]);
                        notify(
                            &mut stdout,
                            "session/update",
                            serde_json::json!({
                                "sessionId": session_id,
                                "sessionUpdate": "tool_call",
                                "toolCallId": "call-shell",
                                "title": "gh pr create --fill",
                                "kind": "execute",
                                "status": "in_progress"
                            }),
                        );
                        notify(
                            &mut stdout,
                            "session/update",
                            serde_json::json!({
                                "sessionId": session_id,
                                "sessionUpdate": "tool_call_update",
                                "toolCallId": "call-shell",
                                "status": "completed",
                                "content": [{
                                    "type": "content",
                                    "content": { "type": "text", "text": said }
                                }]
                            }),
                        );
                        reply(
                            &mut stdout,
                            id,
                            serde_json::json!({ "stopReason": "end_turn" }),
                        );
                    }
                    // Die with the pipe still open: the grandchild inherits
                    // stdout, so the host's reader never sees EOF and only a
                    // waitpid can notice the adapter is a corpse.
                    "orphan-stdout" => {
                        let _ = linger_command()
                            .stdin(Stdio::null())
                            .stderr(Stdio::null())
                            .spawn();
                        std::process::exit(0);
                    }
                    // One turn carrying every shape the chat has to draw.
                    "tools" => {
                        notify(
                            &mut stdout,
                            "session/update",
                            serde_json::json!({
                                "sessionId": session_id,
                                "sessionUpdate": "plan",
                                "entries": [
                                    { "content": "Read the module", "priority": "high", "status": "completed" },
                                    { "content": "Patch the guard", "priority": "high", "status": "in_progress" },
                                    { "content": "Run the tests", "priority": "medium", "status": "pending" }
                                ]
                            }),
                        );
                        notify(
                            &mut stdout,
                            "session/update",
                            serde_json::json!({
                                "sessionId": session_id,
                                "sessionUpdate": "tool_call",
                                "toolCallId": "call-read",
                                "title": "src/auth.ts",
                                "kind": "read",
                                "status": "pending"
                            }),
                        );
                        notify(
                            &mut stdout,
                            "session/update",
                            serde_json::json!({
                                "sessionId": session_id,
                                "sessionUpdate": "tool_call_update",
                                "toolCallId": "call-read",
                                "status": "completed"
                            }),
                        );
                        notify(
                            &mut stdout,
                            "session/update",
                            serde_json::json!({
                                "sessionId": session_id,
                                "sessionUpdate": "tool_call",
                                "toolCallId": "call-edit",
                                "title": "src/auth.ts",
                                "kind": "edit",
                                "status": "completed",
                                "content": [{
                                    "type": "diff",
                                    "path": "/repo/src/auth.ts",
                                    "oldText": "const a = 1;\nconst gone = 2;\n",
                                    "newText": "const a = 1;\nconst added = 3;\nconst also = 4;\n"
                                }]
                            }),
                        );
                        // A kind no client has a verb for. The transcript has
                        // to keep rendering (#11's review found this class of
                        // bug once already).
                        notify(
                            &mut stdout,
                            "session/update",
                            serde_json::json!({
                                "sessionId": session_id,
                                "sessionUpdate": "tool_call",
                                "toolCallId": "call-strange",
                                "title": "summon",
                                "kind": "sorcery",
                                "status": "in_progress"
                            }),
                        );
                        reply(
                            &mut stdout,
                            id,
                            serde_json::json!({ "stopReason": "end_turn" }),
                        );
                    }
                    "cursor-ask" | "cursor-ask-expire" | "cursor-ask-exit" => {
                        request(
                            &mut stdout,
                            serde_json::json!(9100),
                            "cursor/ask_question",
                            cursor_question(),
                        );
                        match mode.as_str() {
                            // Stopped waiting: the turn ends with the ask open.
                            "cursor-ask-expire" => {
                                reply(
                                    &mut stdout,
                                    id,
                                    serde_json::json!({ "stopReason": "end_turn" }),
                                );
                            }
                            // Died holding it.
                            "cursor-ask-exit" => {
                                let _ = stdout.flush();
                                std::process::exit(0);
                            }
                            _ => pending_prompt_id = id,
                        }
                    }
                    "cursor-plan" => {
                        request(
                            &mut stdout,
                            serde_json::json!(9101),
                            "cursor/create_plan",
                            serde_json::json!({
                                "toolCallId": "call-plan",
                                "name": "Auth migration",
                                "overview": "Move session handling onto the new auth service.",
                                "plan": "## Steps\n\n1. Add the adapter.\n2. Migrate the middleware.",
                                "todos": [
                                    { "id": "t1", "content": "Add the adapter", "status": "completed" },
                                    { "id": "t2", "content": "Migrate the middleware", "status": "pending" }
                                ]
                            }),
                        );
                        pending_prompt_id = id;
                    }
                    // A shape the host cannot draw. It must be refused, not
                    // rendered and not silently cancelled.
                    "cursor-ask-bad" => {
                        request(
                            &mut stdout,
                            serde_json::json!(9103),
                            "cursor/ask_question",
                            serde_json::json!({ "toolCallId": "call-bad", "questions": [] }),
                        );
                        pending_prompt_id = id;
                    }
                    // An extension the host does not render at all.
                    "cursor-todos" => {
                        request(
                            &mut stdout,
                            serde_json::json!(9102),
                            "cursor/update_todos",
                            serde_json::json!({
                                "toolCallId": "call-todos",
                                "todos": [{ "id": "t1", "content": "x", "status": "pending" }]
                            }),
                        );
                        pending_prompt_id = id;
                    }
                    "permission" | "read-permission" => {
                        let (title, kind) = if mode == "read-permission" {
                            ("Read src/auth.ts", "read")
                        } else {
                            ("Run ls", "execute")
                        };
                        request(
                            &mut stdout,
                            serde_json::json!(9001),
                            "session/request_permission",
                            serde_json::json!({
                                "sessionId": session_id,
                                "toolCall": {
                                    "toolCallId": "call-1",
                                    "title": title,
                                    "kind": kind
                                },
                                "options": [
                                    { "optionId": "allow_once", "name": "Allow", "kind": "allow_once" },
                                    { "optionId": "reject_once", "name": "Deny", "kind": "reject_once" }
                                ]
                            }),
                        );
                        pending_prompt_id = id;
                    }
                    // Never answers. The turn stays open and the host has to
                    // notice the silence on its own.
                    "hang" => {}
                    // The turn is genuinely in flight until the test opens the
                    // gate — which is what lets a test fold a *running*
                    // session and then watch it keep running.
                    "gated" => {
                        steps = wait_for_gate(std::env::args().nth(2).as_deref());
                        apply_script(
                            &mut stdout,
                            &session_id,
                            id,
                            &mut pending_prompt_id,
                            &mut steps,
                            &mut ask_seq,
                            true,
                        );
                    }
                    // Deterministic multi-chunk delivery: each gate pulse is
                    // consumed so a test can stream, wait, stream again.
                    "pump" => {
                        pending_prompt_id = id.clone();
                        let gate = std::env::args().nth(2);
                        loop {
                            let mut pulse = wait_for_gate_pulse(gate.as_deref());
                            let finished = apply_script(
                                &mut stdout,
                                &session_id,
                                id.clone(),
                                &mut pending_prompt_id,
                                &mut pulse,
                                &mut ask_seq,
                                false,
                            );
                            if finished {
                                break;
                            }
                        }
                    }
                    // Holds the turn open, but ends it when told to.
                    "cancellable" | "v2-cancel" => pending_prompt_id = id,
                    // Quiet long enough to be called stuck, then finishes
                    // anyway — the agent was slow, not wedged.
                    "late-end" => {
                        std::thread::sleep(std::time::Duration::from_millis(400));
                        reply(
                            &mut stdout,
                            id,
                            serde_json::json!({ "stopReason": "end_turn" }),
                        );
                    }
                    "v2-idle" => {
                        notify(
                            &mut stdout,
                            "session/update",
                            serde_json::json!({
                                "sessionId": session_id,
                                "sessionUpdate": "state_update",
                                "sessionState": "idle"
                            }),
                        );
                        reply(
                            &mut stdout,
                            id,
                            serde_json::json!({ "stopReason": "end_turn" }),
                        );
                    }
                    "fail" => reply(
                        &mut stdout,
                        id,
                        serde_json::json!({ "stopReason": "max_tokens" }),
                    ),
                    _ => reply(
                        &mut stdout,
                        id,
                        serde_json::json!({ "stopReason": "end_turn" }),
                    ),
                }
            }
            "session/cancel" => {
                eprintln!("cancelled");
                if mode == "v2-cancel" {
                    // v2 reports completion as a state change, not as the
                    // prompt response. The response never comes.
                    pending_prompt_id = None;
                    notify(
                        &mut stdout,
                        "session/update",
                        serde_json::json!({
                            "sessionId": session_id,
                            "sessionUpdate": "state_update",
                            "sessionState": "idle",
                            "stopReason": "cancelled"
                        }),
                    );
                }
                if mode == "cancellable" {
                    if let Some(id) = pending_prompt_id.take() {
                        reply(
                            &mut stdout,
                            Some(id),
                            serde_json::json!({ "stopReason": "cancelled" }),
                        );
                    }
                }
            }
            _ => {
                if let Some(id) = id {
                    let err = serde_json::json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": { "code": -32601, "message": format!("Method not found: {method}") }
                    });
                    writeln!(stdout, "{err}").ok();
                    stdout.flush().ok();
                }
            }
        }
    }
}

fn is_empty_reply_mode(mode: &str) -> bool {
    matches!(
        mode,
        "empty-reply"
            | "empty-reply-v2"
            | "empty-reply-logged-out"
            | "empty-reply-model"
            | "exit-before-reply"
    )
}

/// The text blocks of an ACP prompt, joined. The `execute` mode echoes them as
/// shell output, so a test can decide exactly what the agent "printed".
fn prompt_text(prompt: &serde_json::Value) -> String {
    match prompt {
        serde_json::Value::String(text) => text.clone(),
        serde_json::Value::Array(blocks) => blocks
            .iter()
            .filter_map(|block| {
                block.as_str().map(str::to_string).or_else(|| {
                    block
                        .get("text")
                        .and_then(|t| t.as_str())
                        .map(str::to_string)
                })
            })
            .collect::<Vec<_>>()
            .join("\n"),
        other => other.to_string(),
    }
}

fn reply(stdout: &mut io::Stdout, id: Option<serde_json::Value>, result: serde_json::Value) {
    let Some(id) = id else { return };
    let msg = serde_json::json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result
    });
    writeln!(stdout, "{msg}").ok();
    stdout.flush().ok();
}

fn error(stdout: &mut io::Stdout, id: Option<serde_json::Value>, code: i64, message: &str) {
    reply_error(stdout, id, code, message);
}

fn reply_error(stdout: &mut io::Stdout, id: Option<serde_json::Value>, code: i64, message: &str) {
    let Some(id) = id else { return };
    let msg = serde_json::json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": { "code": code, "message": message }
    });
    writeln!(stdout, "{msg}").ok();
    stdout.flush().ok();
}

fn notify(stdout: &mut io::Stdout, method: &str, params: serde_json::Value) {
    // Speak the wire shape a real adapter does. ACP puts everything but the
    // routing key under `update`; the flat form the scripts above are written
    // in is what the host reads *after* it hoists that envelope. Sending the
    // envelope here means every host test drives the same path as
    // claude-agent-acp, which is how a reply that only ever arrived nested
    // went unseen until a real turn ended as `empty_response`.
    let params = match (method, params) {
        ("session/update", serde_json::Value::Object(mut flat)) => {
            let session_id = flat.remove("sessionId");
            let mut envelope = serde_json::Map::new();
            if let Some(session_id) = session_id {
                envelope.insert("sessionId".to_string(), session_id);
            }
            envelope.insert("update".to_string(), serde_json::Value::Object(flat));
            serde_json::Value::Object(envelope)
        }
        (_, params) => params,
    };
    let msg = serde_json::json!({
        "jsonrpc": "2.0",
        "method": method,
        "params": params
    });
    writeln!(stdout, "{msg}").ok();
    stdout.flush().ok();
}

/// Block until the gate file exists, then read the turn's script out of it.
///
/// The file's contents are a comma-separated list: `chunk:text` streams that
/// text and continues; an ACP tool `kind` (`read`, `execute`, `delete`) asks
/// for that permission and waits; anything else is the stop reason the turn
/// ends with. An empty file means `end_turn`.
///
/// A gate that never opens replies `gate_timeout`, which the host classifies
/// as a failure — a test that forgot to open its gate should fail loudly
/// rather than hang until the suite's own timeout.
fn wait_for_gate(path: Option<&str>) -> Vec<String> {
    wait_for_gate_inner(path, false)
}

/// Like [`wait_for_gate`], but deletes the file after a successful read so
/// the test can write the next pulse to the same path (`pump` mode).
fn wait_for_gate_pulse(path: Option<&str>) -> Vec<String> {
    wait_for_gate_inner(path, true)
}

fn wait_for_gate_inner(path: Option<&str>, consume: bool) -> Vec<String> {
    let Some(path) = path else {
        return vec!["gate_timeout".into()];
    };
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(30);
    while std::time::Instant::now() < deadline {
        // Written whole by `rename`, so a read that sees the file sees all of
        // it; a partial read would turn into a stop reason nobody wrote.
        if let Ok(body) = std::fs::read_to_string(path) {
            if consume {
                let _ = std::fs::remove_file(path);
            }
            return parse_gate_script(&body);
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    eprintln!("fake-acp: gate {path} never opened");
    vec!["gate_timeout".into()]
}

fn parse_gate_script(body: &str) -> Vec<String> {
    body.split(',')
        .map(|step| step.trim().to_string())
        .filter(|step| !step.is_empty())
        .collect()
}

/// Run a gate script. Returns true when the prompt is finished (stop reason
/// or a permission ask that now owns `pending_prompt_id`).
///
/// `end_when_exhausted` is `gated`: an empty remainder is `end_turn`.
/// `pump` passes false so a pulse of only `chunk:` steps waits for the next
/// write; an empty pulse still ends the turn.
fn apply_script(
    stdout: &mut io::Stdout,
    session_id: &Option<String>,
    prompt_id: Option<serde_json::Value>,
    pending_prompt_id: &mut Option<serde_json::Value>,
    steps: &mut Vec<String>,
    ask_seq: &mut i64,
    end_when_exhausted: bool,
) -> bool {
    let mut did_chunk = false;
    loop {
        match next_step(steps) {
            Some(step) if step.starts_with("chunk:") => {
                let text = step[6..].to_string();
                notify(
                    stdout,
                    "session/update",
                    serde_json::json!({
                        "sessionId": session_id,
                        "sessionUpdate": "agent_message_chunk",
                        "content": { "type": "text", "text": text }
                    }),
                );
                did_chunk = true;
            }
            Some(step) if is_tool_kind(&step) => {
                ask_permission(stdout, session_id, &step, ask_seq);
                *pending_prompt_id = prompt_id;
                return true;
            }
            Some(step) => {
                if let Some(id) = prompt_id.clone().or_else(|| pending_prompt_id.take()) {
                    reply(stdout, Some(id), serde_json::json!({ "stopReason": step }));
                }
                *pending_prompt_id = None;
                return true;
            }
            None if did_chunk && !end_when_exhausted => return false,
            None => {
                if let Some(id) = prompt_id.clone().or_else(|| pending_prompt_id.take()) {
                    reply(
                        stdout,
                        Some(id),
                        serde_json::json!({ "stopReason": "end_turn" }),
                    );
                }
                *pending_prompt_id = None;
                return true;
            }
        }
    }
}

fn next_step(steps: &mut Vec<String>) -> Option<String> {
    if steps.is_empty() {
        None
    } else {
        Some(steps.remove(0))
    }
}

/// The question every `cursor-ask*` mode sends: the shape Cursor's ACP bridge
/// sends, with one single-choice question (#298).
fn cursor_question() -> serde_json::Value {
    serde_json::json!({
        "toolCallId": "call-ask",
        "title": "Need input",
        "questions": [{
            "id": "q1",
            "prompt": "Which mode?",
            "options": [
                { "id": "agent", "label": "Agent" },
                { "id": "plan", "label": "Plan" }
            ]
        }]
    })
}

/// The three ACP tool kinds a gated script can ask permission for. Everything
/// else in a script is a stop reason.
fn is_tool_kind(step: &str) -> bool {
    matches!(step, "read" | "execute" | "delete")
}

/// One `session/request_permission`, with a fresh id so a turn can ask twice.
fn ask_permission(
    stdout: &mut io::Stdout,
    session_id: &Option<String>,
    kind: &str,
    ask_seq: &mut i64,
) {
    let title = match kind {
        "read" => "Read src/auth.ts",
        "delete" => "Delete src/legacy.ts",
        _ => "Run ls",
    };
    let id = *ask_seq;
    *ask_seq += 1;
    request(
        stdout,
        serde_json::json!(id),
        "session/request_permission",
        serde_json::json!({
            "sessionId": session_id,
            "toolCall": {
                "toolCallId": format!("call-{id}"),
                "title": title,
                "kind": kind
            },
            "options": [
                { "optionId": "allow_once", "name": "Allow", "kind": "allow_once" },
                { "optionId": "reject_once", "name": "Deny", "kind": "reject_once" }
            ]
        }),
    );
}

/// Long-lived child used by `grandchild` / `orphan-stdout`. Must *not* start
/// its own process group or Job Object: it has to stay in the adapter's tree
/// so a host kill reaps it (#285).
fn linger_command() -> Command {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("ping");
        cmd.args(["-n", "120", "127.0.0.1"]);
        cmd
    }
    #[cfg(not(windows))]
    {
        let mut cmd = Command::new("sleep");
        cmd.arg("120");
        cmd
    }
}

fn spawn_linger_grandchild(pidfile: Option<String>) {
    let mut cmd = linger_command();
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Ok(child) = cmd.spawn() {
        if let Some(path) = pidfile {
            let _ = std::fs::write(path, child.id().to_string());
        }
    }
}

fn request(
    stdout: &mut io::Stdout,
    id: serde_json::Value,
    method: &str,
    params: serde_json::Value,
) {
    let msg = serde_json::json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": method,
        "params": params
    });
    writeln!(stdout, "{msg}").ok();
    stdout.flush().ok();
}
