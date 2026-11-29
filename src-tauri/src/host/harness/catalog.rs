//! The three-tier harness catalog (#13, decision #6).
//!
//! Tier 1 (shipped) and tier 2 (presets) are compiled in. A user cannot edit
//! them and their ids are reserved, so a JSON file dropped into
//! `custom_harnesses/` cannot quietly replace `claude` with something else.
//! Tier 3 is that JSON.
//!
//! Presets are deliberately not second-class in the Doctor. PATH-only
//! readiness is exactly what makes OpenClaw claim to work while its Gateway is
//! down (`docs/research/setup-porting/buzz.md` §4), so every tier carries the
//! same [`Readiness`] description and goes through the same probe.
//!
//! A card lists *candidates*, not one command: Claude's adapter was renamed
//! from `@zed-industries/claude-code-acp` to
//! `@agentclientprotocol/claude-agent-acp` and both are the same zero-arg
//! runtime, and Pi is reachable as `pi-acp`, as `omp acp`, or through `npx`.
//! Resolution picks the first candidate that exists on the augmented PATH, so
//! a machine with only the older binary still gets a working card.
//!
//! The last candidate on a card can be the copy this build ships inside
//! JaBot.app (`bundled.rs`). It goes last on purpose: an adapter the user
//! installed themselves is a deliberate choice, and ours is the floor under it
//! — there so that having Claude Code installed is the only thing a person has
//! to do before New Chat works.

use std::collections::BTreeMap;

use super::super::protocol::methods::{
    HarnessCapabilitiesView, HarnessCardView, HarnessStatus, HarnessTier, RuntimeSpec, SessionScope,
};
use super::cursor;

/// One way to start a harness, tried in order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Launch {
    pub command: String,
    pub args: Vec<String>,
    /// `npx -y <pkg>` resolves because `npx` is installed, not because the
    /// harness is. Ready, but the first run pays for a download — the Doctor
    /// says so rather than pretending the package is already here.
    pub downloads_on_first_run: bool,
    /// This candidate is the copy shipped inside JaBot.app (`bundled.rs`), not
    /// something the user installed. It changes what the Doctor says — the
    /// resolved path is a Node, not an adapter, and "Ready — /opt/homebrew/bin/node"
    /// would tell a user nothing.
    pub bundled: bool,
    /// Env this candidate needs and the others do not. The bundled adapter
    /// carries `CLAUDE_CODE_EXECUTABLE`; a globally installed one ships its own
    /// Claude Code binary and must not be redirected at ours.
    pub env: BTreeMap<String, String>,
}

impl Launch {
    fn new(command: &str, args: &[&str], downloads_on_first_run: bool) -> Self {
        Self {
            command: command.to_string(),
            args: args.iter().map(|a| (*a).to_string()).collect(),
            downloads_on_first_run,
            bundled: false,
            env: BTreeMap::new(),
        }
    }

    /// A candidate resolved out of this build's own resources.
    pub fn bundled(command: &str, args: &[&str], env: BTreeMap<String, String>) -> Self {
        Self {
            bundled: true,
            env,
            ..Self::new(command, args, false)
        }
    }
}

/// What "installed" is not enough to prove.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Readiness {
    /// The binary being there is the whole story.
    Binary,
    /// Run a command and read its exit code. Non-zero means `on_failure`.
    Command {
        command: String,
        args: Vec<String>,
        on_failure: HarnessStatus,
        remedy: String,
    },
    /// A daemon must be listening before the adapter can do anything.
    Daemon { addr: String, remedy: String },
    /// The vendor CLI *is* the ACP adapter. Classify from `acp --help`,
    /// an auth-list command, and a models listing — three different fixes.
    AuthAndModels {
        acp_help_args: Vec<String>,
        auth_args: Vec<String>,
        models_args: Vec<String>,
        logged_out_remedy: String,
        model_remedy: String,
        outdated_remedy: String,
        env_auth_keys: Vec<String>,
    },
    /// Vendor-specific inspect after the CLI is known to be on PATH.
    Inspect { kind: InspectKind },
}

/// Extra classification a binary-on-PATH answer cannot give.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InspectKind {
    Copilot,
    Gemini,
    /// Cursor Agent CLI: version, login / API key, then models. The vendor
    /// CLI *is* the ACP adapter (`agent acp`), so a single `Command` probe
    /// cannot tell "old binary" from "logged out" from "no model".
    Cursor,
}

/// A catalog entry, whatever tier it came from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HarnessDescriptor {
    pub id: String,
    pub label: String,
    pub blurb: String,
    pub accent: String,
    pub tier: HarnessTier,
    pub launches: Vec<Launch>,
    /// Vendor CLI names, tried in order. Absence of every name is
    /// `CliMissing` — a different sentence than "the ACP adapter is missing".
    /// Cursor answers to both `agent` and the older `cursor-agent`.
    pub cli: Vec<String>,
    /// Floor, not override: a value the user already exported wins. Resolved
    /// in [`HarnessDescriptor::runtime_spec`], so what a thread snapshots is
    /// what the supervisor will apply.
    pub env: BTreeMap<String, String>,
    pub install_hint: Option<String>,
    pub install_url: Option<String>,
    /// What this harness advertises — and what it does not. Absent means the
    /// host negotiates capabilities at `initialize` and has nothing extra to
    /// say up front.
    pub capability_notes: Option<String>,
    pub readiness: Readiness,
    pub session_scope: SessionScope,
    /// New Chat / bot editor can offer a provider/model picker.
    pub supports_models: bool,
    /// What the catalog claims this harness can do over ACP. Resume is still
    /// negotiated per process; a name here is not a handshake.
    pub declared_capabilities: Vec<String>,
    /// Why this harness cannot isolate concurrent accounts (#218).
    pub account_isolation: Option<String>,
    /// What we are willing to advertise after reading upstream docs — not a
    /// guess from the binary being present. Absent means unverified.
    pub capabilities: Option<HarnessCapabilities>,
}

/// Capabilities a catalog card is willing to claim.
///
/// Every flag is an opt-in. Advertising `resume` for an adapter whose
/// sessions die with the process is how a user gets told a thread was
/// restored when `session/resume` cannot work.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HarnessCapabilities {
    pub streaming: bool,
    pub tool_events: bool,
    pub permissions: bool,
    pub cancel: bool,
    pub resume: bool,
    pub notes: Option<String>,
}

pub fn fallback_models(id: &str) -> Option<Vec<String>> {
    let models: &[&str] = match id {
        "claude" => &[
            "opus",
            "sonnet",
            "haiku",
            "claude-opus-5-5",
            "claude-sonnet-5-5",
            "claude-haiku-4-5",
        ],
        "codex" => &[
            "gpt-6.2-sol",
            "gpt-6.2-astra",
            "gpt-6.1-sol",
            "gpt-6.1-terra",
            "gpt-6-astra",
            "gpt-6-sol",
        ],
        "aider" | "opencode" | "hermes" | "pi" => {
            &["anthropic/claude-sonnet-5-5", "openai/gpt-6.2-sol"]
        }
        "copilot" => &["claude-sonnet-5-5", "gpt-6.2-sol"],
        "cursor" => &["auto"],
        "gemini" => &[
            "gemini-3.1-pro-preview",
            "gemini-3.5-flash",
            "gemini-3.8-flash",
            "gemini-2.5-pro",
            "gemini-3.1-flash-lite",
        ],
        "agy" => &[
            "gemini-4-neon-high",
            "gemini-4-neon-xhigh",
            "gemini-4-neon-medium",
            "gemini-4-neon-low",
            "gemini-4-carbon-high",
            "gemini-4-argon-high",
            "gemini-3.8-flash-high",
            "claude-opus-5-5-high",
            "claude-sonnet-5-5-high",
        ],
        _ => return None,
    };
    Some(models.iter().map(|s| s.to_string()).collect())
}

pub fn effort_levels(id: &str) -> &[&str] {
    match id {
        "codex" | "claude" | "agy" => &["low", "medium", "high", "xhigh"],
        _ => &[],
    }
}
pub fn permission_modes(id: &str) -> &[&str] {
    match id {
        "claude" => &["default", "acceptEdits", "auto"],
        "agy" => &["default", "acceptEdits", "auto", "yolo"],
        "codex" => &["default", "auto", "yolo"],
        "gemini" => &["default", "acceptEdits", "yolo"],
        _ => &["default"],
    }
}
impl HarnessDescriptor {
    /// What `thread/open` snapshots and what the supervisor spawns, for one
    /// resolved candidate.
    ///
    /// The env floor is resolved *here*, because this is the one place where
    /// the env is purely the catalog's: a key the user already exported is
    /// left out of the snapshot so their value is the one the child inherits.
    /// Downstream the spec is indistinguishable from env a client passed to
    /// `thread/open`, and that env is not a default the environment may
    /// outvote — it is the runtime the thread recorded.
    ///
    /// A candidate's own env (`Launch::env`) is merged in first and floored
    /// the same way: `CLAUDE_CODE_EXECUTABLE` is how the bundled adapter is
    /// told which Claude Code to drive, and someone who exported their own
    /// still means it.
    pub fn runtime_spec(&self, launch: &Launch) -> RuntimeSpec {
        let mut catalog_env = self.env.clone();
        catalog_env.extend(launch.env.clone());
        let env: BTreeMap<String, String> =
            super::floor_env(&catalog_env, |key| std::env::var_os(key).is_some())
                .into_iter()
                .map(|(key, value)| (key.to_string(), value.to_string()))
                .collect();
        RuntimeSpec {
            effort: None,
            permission_mode: None,
            command: launch.command.clone(),
            args: Some(launch.args.clone()),
            env: (!env.is_empty()).then_some(env),
            install_hint: self.install_hint.clone(),
            model: None,
        }
    }

    pub fn primary(&self) -> &Launch {
        // Every descriptor is built with at least one launch: the compiled
        // tables below all have one, and `custom::parse` rejects a file with
        // an empty command.
        &self.launches[0]
    }

    pub fn card(&self) -> HarnessCardView {
        let launch = self.primary();
        HarnessCardView {
            id: self.id.clone(),
            label: self.label.clone(),
            blurb: self.blurb.clone(),
            accent: self.accent.clone(),
            tier: self.tier,
            command: launch.command.clone(),
            args: launch.args.clone(),
            install_hint: self.install_hint.clone(),
            install_url: self.install_url.clone(),
            capability_notes: self.capability_notes.clone(),
            session_scope: self.session_scope,
            reserved: is_reserved(&self.id),
            supports_models: self.supports_models,
            models: fallback_models(&self.id),
            effort_levels: effort_levels(&self.id)
                .iter()
                .map(|s| s.to_string())
                .collect(),
            permission_modes: permission_modes(&self.id)
                .iter()
                .map(|s| s.to_string())
                .collect(),
            declared_capabilities: self.declared_capabilities.clone(),
            account_isolation: self.account_isolation.clone(),
            capabilities: self.capabilities.clone().map(Into::into),
        }
    }

    /// Which adapter processes may be shared.
    ///
    /// Hermes wants one long-lived process per profile with JaBot chats
    /// multiplexed as ACP sessions (`setup-porting/hermes.md` §5), so two
    /// threads on the same profile key belong on the same process and two
    /// profiles never do. Threads are the key for everything else.
    pub fn profile_key(&self, thread_id: &str) -> String {
        match self.session_scope {
            SessionScope::Profile => {
                let launch = self.primary();
                format!("{}:{}", self.id, launch.args.join(" "))
            }
            SessionScope::Thread => format!("{}:{thread_id}", self.id),
        }
    }
}

struct Compiled {
    id: &'static str,
    label: &'static str,
    blurb: &'static str,
    accent: &'static str,
    tier: HarnessTier,
    launches: &'static [(&'static str, &'static [&'static str], bool)],
    cli: &'static [&'static str],
    env: &'static [(&'static str, &'static str)],
    install_hint: &'static str,
    install_url: &'static str,
    capability_notes: Option<&'static str>,
    readiness: CompiledReadiness,
    session_scope: SessionScope,
    supports_models: bool,
    declared_capabilities: &'static [&'static str],
    account_isolation: Option<&'static str>,
}

enum CompiledReadiness {
    Binary,
    Command(
        &'static str,
        &'static [&'static str],
        HarnessStatus,
        &'static str,
    ),
    Daemon(&'static str, &'static str),
    /// The CLI *is* the adapter. Classify from ACP help, auth list, and models.
    AuthAndModels {
        acp_help: &'static [&'static str],
        auth: &'static [&'static str],
        models: &'static [&'static str],
        logged_out: &'static str,
        no_model: &'static str,
        outdated: &'static str,
        env_keys: &'static [&'static str],
    },
    Inspect(InspectKind),
}

/// Tier 1. Reserved ids, one New Chat card each.
const SHIPPED: &[Compiled] = &[
    Compiled {
        id: "claude",
        label: "Claude Code",
        blurb: "Anthropic's coding agent, wrapped in JaBot's UI",
        accent: "var(--h-claude)",
        tier: HarnessTier::Shipped,
        // `claude-code-acp` is the older name for the same zero-arg runtime.
        launches: &[
            ("claude-agent-acp", &[], false),
            ("claude-code-acp", &[], false),
        ],
        cli: &["claude"],
        env: &[],
        // JaBot ships the adapter, so the only install left is Claude Code
        // itself — and Node, which the bundled adapter runs on. The npm line
        // stays for the machine with no Node and for anyone who would rather
        // run their own.
        install_hint: "Install Claude Code (and Node 20+, which JaBot's bundled adapter runs on), or install the adapter yourself with `npm i -g @agentclientprotocol/claude-agent-acp`.",
        install_url: "https://github.com/agentclientprotocol/claude-agent-acp",
        capability_notes: None,
        readiness: CompiledReadiness::Command(
            "claude",
            &["auth", "status"],
            HarnessStatus::LoggedOut,
            "Run `claude` once and sign in, or export ANTHROPIC_API_KEY.",
        ),
        session_scope: SessionScope::Thread,
        // Models come from the adapter (ACP `availableModels` / a CLI listing),
        // never a hardcoded vendor menu. The chip is the New Chat / composer
        // control; an empty list still offers Harness default.
        supports_models: true,
        declared_capabilities: &[],
        account_isolation: None,
    },
    Compiled {
        id: "codex",
        label: "Codex",
        blurb: "OpenAI's coding agent",
        accent: "var(--h-codex)",
        tier: HarnessTier::Shipped,
        launches: &[("codex-acp", &[], false)],
        cli: &["codex"],
        env: &[],
        install_hint: "Install Codex, then `npm i -g @zed-industries/codex-acp`.",
        install_url: "https://github.com/agentclientprotocol/codex-acp",
        capability_notes: None,
        readiness: CompiledReadiness::Command(
            "codex",
            &["login", "status"],
            HarnessStatus::LoggedOut,
            "Run `codex login`.",
        ),
        session_scope: SessionScope::Thread,
        supports_models: true,
        declared_capabilities: &[],
        account_isolation: None,
    },
    Compiled {
        id: "pi",
        label: "Pi",
        blurb: "Mario Zechner's coding agent",
        accent: "var(--h-pi)",
        tier: HarnessTier::Shipped,
        launches: &[
            ("pi-acp", &[], false),
            ("omp", &["acp"], false),
            ("npx", &["-y", "pi-acp"], true),
        ],
        cli: &["pi"],
        env: &[],
        install_hint: "Install Pi (pi.dev), then `npm i -g pi-acp`.",
        install_url: "https://pi.dev/",
        capability_notes: None,
        // Pi resolves credentials per provider at run time and has no
        // login-status command to ask; claiming otherwise would be a guess.
        readiness: CompiledReadiness::Binary,
        session_scope: SessionScope::Thread,
        supports_models: true,
        declared_capabilities: &[],
        account_isolation: None,
    },
    Compiled {
        id: "opencode",
        label: "OpenCode",
        blurb: "The open-source AI coding agent",
        accent: "var(--h-opencode)",
        tier: HarnessTier::Shipped,
        // First-party ACP: the CLI *is* the adapter (`opencode acp`).
        launches: &[("opencode", &["acp"], false)],
        cli: &["opencode"],
        env: &[],
        install_hint: "Install OpenCode (`curl -fsSL https://opencode.ai/install | bash` or `npm i -g opencode-ai`), then run `opencode auth login`.",
        install_url: "https://opencode.ai/docs/acp/",
        capability_notes: None,
        // Auth is a global `~/.local/share/opencode/auth.json`. Empty list is
        // logged out; a provider with no usable model is a config problem.
        readiness: CompiledReadiness::AuthAndModels {
            acp_help: &["acp", "--help"],
            auth: &["auth", "list"],
            models: &["models"],
            logged_out: "Run `opencode auth login` to connect a provider, or export a provider API key (ANTHROPIC_API_KEY, OPENAI_API_KEY, OPENCODE_API_KEY).",
            no_model: "Set `model` in the project `opencode.json` (or `~/.config/opencode/opencode.json`) as `provider/model`, or pick a model in New Chat.",
            outdated: "Upgrade OpenCode (`opencode upgrade`) so the `acp` command is available.",
            env_keys: &[
                "ANTHROPIC_API_KEY",
                "OPENAI_API_KEY",
                "OPENCODE_API_KEY",
                "GOOGLE_GENERATIVE_AI_API_KEY",
                "GEMINI_API_KEY",
            ],
        },
        session_scope: SessionScope::Thread,
        supports_models: true,
        declared_capabilities: &["streaming", "tools", "permissions", "cancel", "resume"],
        account_isolation: Some(
            "OpenCode keeps one global ~/.local/share/opencode/auth.json. OPENCODE_CONFIG_DIR does not isolate credentials — concurrent accounts need a dedicated XDG_DATA_HOME (or OPENCODE_DATA_DIR / OPENCODE_APPNAME when the vendor ships them). JaBot will set those when the account-profile system (#218) is available.",
        ),
    },
    Compiled {
        id: "copilot",
        label: "GitHub Copilot",
        blurb: "GitHub's coding agent, over ACP",
        accent: "var(--h-copilot)",
        tier: HarnessTier::Shipped,
        // The vendor CLI *is* the adapter. `--acp` defaults to stdio; the
        // explicit flag is what older builds lack, and what the Doctor looks
        // for before it will call this ready.
        launches: &[("copilot", &["--acp"], false)],
        cli: &["copilot"],
        env: &[],
        install_hint: "Install GitHub Copilot CLI (`npm i -g @github/copilot`), then run `copilot login`. Requires a Copilot subscription with CLI enabled in your organization policy.",
        install_url: "https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli",
        capability_notes: None,
        readiness: CompiledReadiness::Inspect(InspectKind::Copilot),
        session_scope: SessionScope::Thread,
        supports_models: true,
        declared_capabilities: &[],
        account_isolation: None,
    },
    Compiled {
        id: "gemini",
        label: "Gemini CLI",
        blurb: "Google's Gemini CLI over its documented ACP mode",
        accent: "var(--h-gemini)",
        tier: HarnessTier::Shipped,
        // Current docs (`geminicli.com/docs/cli/acp-mode/`) start ACP with
        // `--acp`. Older builds only advertised `--experimental-acp`. Both
        // are the same stdio JSON-RPC agent; Doctor picks the flag `--help`
        // actually lists so a thread does not snapshot a name that will fail.
        launches: &[
            ("gemini", &["--acp"], false),
            ("gemini", &["--experimental-acp"], false),
        ],
        cli: &["gemini"],
        env: &[],
        install_hint: "Install Gemini CLI (`npm i -g @google/gemini-cli`), then run `gemini` once to sign in or export GEMINI_API_KEY.",
        install_url: "https://geminicli.com/docs/cli/acp-mode/",
        capability_notes: Some(
            "Streams, tools, permissions, cancel, and session/load. Does not advertise session/resume or session/close — JaBot falls back to load, then a new session.",
        ),
        readiness: CompiledReadiness::Inspect(InspectKind::Gemini),
        session_scope: SessionScope::Thread,
        supports_models: true,
        declared_capabilities: &[],
        account_isolation: None,
    },
    Compiled {
        id: "agy",
        label: "Antigravity CLI",
        blurb: "Google Antigravity over native ACP",
        accent: "var(--h-gemini)",
        tier: HarnessTier::Shipped,
        launches: &[("agy", &["acp", "--stdio"], false)],
        cli: &["agy"],
        env: &[],
        install_hint: "Install Antigravity CLI and sign in with agy.",
        install_url: "https://antigravity.google/",
        capability_notes: Some("Model variants include effort. Session restoration is negotiated over ACP."),
        readiness: CompiledReadiness::Command("agy", &["acp", "--help"], HarnessStatus::AdapterOutdated, "Update Antigravity CLI to a build with agy acp."),
        session_scope: SessionScope::Thread,
        supports_models: true,
        declared_capabilities: &[],
        account_isolation: None,
    },
];

/// Tier 2. PATH-probed, not user-editable, ids still reserved.
const PRESETS: &[Compiled] = &[
    Compiled {
        id: "hermes",
        label: "Hermes",
        blurb: "Nous Research's agent runtime",
        accent: "var(--h-hermes)",
        tier: HarnessTier::Preset,
        launches: &[("hermes", &["acp"], false), ("hermes-acp", &[], false)],
        cli: &["hermes"],
        // Host-selected MCP has to win over Hermes' own config.yaml servers
        // (decision #6: skip ambient harness MCP as a general rule).
        env: &[("HERMES_ACP_SKIP_CONFIGURED_MCP", "1")],
        install_hint: "Install Hermes Agent, then run `hermes setup`.",
        install_url: "https://hermes-agent.nousresearch.com/docs/user-guide/features/acp",
        capability_notes: None,
        // `hermes acp --check` is the vendor's own readiness answer: it fails
        // when no provider or model is configured, which is a different fix
        // from "log in".
        readiness: CompiledReadiness::Command(
            "hermes",
            &["acp", "--check"],
            HarnessStatus::InvalidConfig,
            "Run `hermes acp --setup` to choose a provider and model.",
        ),
        session_scope: SessionScope::Profile,
        supports_models: true,
        declared_capabilities: &[],
        account_isolation: None,
    },
    // Honest: Aider does not speak ACP. JaBot wraps the scripting CLI.
    Compiled {
        id: "aider",
        label: "Aider",
        blurb: "Paired programming via Aider's scripting CLI — not native ACP",
        accent: "var(--h-aider)",
        tier: HarnessTier::Preset,
        launches: &[("jabot-aider-acp", &[], false)],
        cli: &["aider"],
        env: &[
            ("AIDER_AUTO_COMMITS", "false"),
            ("AIDER_DIRTY_COMMITS", "false"),
            ("AIDER_YES", "true"),
        ],
        install_hint: "Install Aider (`python -m pip install aider-chat`), then set AIDER_MODEL and a provider key (OPENAI_API_KEY, ANTHROPIC_API_KEY, OPENROUTER_API_KEY, …).",
        install_url: "https://aider.chat/docs/install.html",
        capability_notes: Some(
            "JaBot scripting wrapper, not native ACP. No session/request_permission or interactive approvals — `--yes` auto-accepts so a turn cannot hang on a TTY.",
        ),
        // Version / auth / model are classified in `aider.rs` after `aider` is
        // found. Binary here is only the last-resort "it is on PATH" answer.
        readiness: CompiledReadiness::Binary,
        session_scope: SessionScope::Thread,
        supports_models: true,
        declared_capabilities: &[],
        account_isolation: None,
    },
    Compiled {
        id: "openclaw",
        label: "OpenClaw",
        blurb: "Your self-hosted OpenClaw Gateway",
        accent: "var(--h-openclaw)",
        tier: HarnessTier::Preset,
        launches: &[("openclaw", &["acp"], false)],
        cli: &["openclaw"],
        env: &[],
        install_hint: "Install OpenClaw and run `openclaw onboard --install-daemon`.",
        install_url: "https://docs.openclaw.ai/tools/acp-agents",
        capability_notes: Some("Model selection belongs to the remote Gateway agent profile."),
        // `openclaw acp` is a bridge to a long-lived Gateway. On PATH and
        // Gateway down, it is a false ready: the binary answers and every
        // session fails. The daemon socket is the honest question.
        readiness: CompiledReadiness::Daemon(
            "127.0.0.1:18789",
            "Start the Gateway (`openclaw gateway status` shows whether it is up).",
        ),
        session_scope: SessionScope::Profile,
        supports_models: false,
        declared_capabilities: &[],
        account_isolation: None,
    },
    Compiled {
        id: "cursor",
        label: "Cursor Agent",
        blurb: "Cursor's coding agent. Permissions stay in JaBot — no --force.",
        accent: "var(--h-cursor)",
        tier: HarnessTier::Preset,
        // Official current name is `agent`; Buzz and older installs still
        // ship `cursor-agent`. Both speak `acp` over stdio. Never `--force`,
        // `--yolo`, `--approve-mcps`, or `--trust` — those skip the permission
        // broker this card exists to use (#222).
        launches: &[
            ("agent", &["acp"], false),
            ("cursor-agent", &["acp"], false),
        ],
        cli: &["agent", "cursor-agent"],
        env: &[],
        install_hint: cursor::INSTALL_HINT,
        install_url: cursor::INSTALL_URL,
        capability_notes: Some(
            "Permissions stay in JaBot (no --force). Auth uses this machine's Cursor account or CURSOR_API_KEY — not isolated per bot. Resume only if the CLI advertises loadSession. cursor/ask_question and cursor/create_plan are declined so a turn cannot hang.",
        ),
        readiness: CompiledReadiness::Inspect(InspectKind::Cursor),
        session_scope: SessionScope::Thread,
        // `agent models` is the vendor listing; we parse what it printed and
        // never invent ids. Empty stdout still leaves the default option.
        supports_models: true,
        declared_capabilities: &[],
        account_isolation: None,
    },
];

fn build(compiled: &Compiled) -> HarnessDescriptor {
    HarnessDescriptor {
        id: compiled.id.to_string(),
        label: compiled.label.to_string(),
        blurb: compiled.blurb.to_string(),
        accent: compiled.accent.to_string(),
        tier: compiled.tier,
        // The user's own installs first, this build's copy after them
        // (module docs above). A card with nothing bundled is unchanged.
        launches: compiled
            .launches
            .iter()
            .map(|(command, args, downloads)| Launch::new(command, args, *downloads))
            .chain(super::bundled::launches_for(compiled.id))
            .collect(),
        cli: compiled
            .cli
            .iter()
            .map(|name| (*name).to_string())
            .collect(),
        env: compiled
            .env
            .iter()
            .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
            .collect(),
        install_hint: Some(compiled.install_hint.to_string()),
        install_url: Some(compiled.install_url.to_string()),
        capability_notes: compiled.capability_notes.map(str::to_string),
        readiness: match &compiled.readiness {
            CompiledReadiness::Binary => Readiness::Binary,
            CompiledReadiness::Command(command, args, on_failure, remedy) => Readiness::Command {
                command: (*command).to_string(),
                args: args.iter().map(|a| (*a).to_string()).collect(),
                on_failure: *on_failure,
                remedy: (*remedy).to_string(),
            },
            CompiledReadiness::Daemon(addr, remedy) => Readiness::Daemon {
                addr: (*addr).to_string(),
                remedy: (*remedy).to_string(),
            },
            CompiledReadiness::AuthAndModels {
                acp_help,
                auth,
                models,
                logged_out,
                no_model,
                outdated,
                env_keys,
            } => Readiness::AuthAndModels {
                acp_help_args: acp_help.iter().map(|a| (*a).to_string()).collect(),
                auth_args: auth.iter().map(|a| (*a).to_string()).collect(),
                models_args: models.iter().map(|a| (*a).to_string()).collect(),
                logged_out_remedy: (*logged_out).to_string(),
                model_remedy: (*no_model).to_string(),
                outdated_remedy: (*outdated).to_string(),
                env_auth_keys: env_keys.iter().map(|k| (*k).to_string()).collect(),
            },
            CompiledReadiness::Inspect(kind) => Readiness::Inspect { kind: kind.clone() },
        },
        session_scope: compiled.session_scope,
        supports_models: compiled.supports_models,
        declared_capabilities: compiled
            .declared_capabilities
            .iter()
            .map(|c| (*c).to_string())
            .collect(),
        account_isolation: compiled.account_isolation.map(str::to_string),
        capabilities: capabilities_for(compiled.id),
    }
}

impl From<HarnessCapabilities> for HarnessCapabilitiesView {
    fn from(caps: HarnessCapabilities) -> Self {
        Self {
            streaming: caps.streaming,
            tool_events: caps.tool_events,
            permissions: caps.permissions,
            cancel: caps.cancel,
            resume: caps.resume,
            notes: caps.notes,
        }
    }
}

fn capabilities_for(id: &str) -> Option<HarnessCapabilities> {
    match id {
        "agy" => Some(HarnessCapabilities { streaming:true, tool_events:true, permissions:true, cancel:true, resume:false, notes:Some("Restoration depends on the installed ACP version.".into()) }),
        "copilot" => Some(HarnessCapabilities {
            streaming: true,
            tool_events: true,
            permissions: true,
            cancel: true,
            // Sessions are process-local. `loadSession` is advertised but a
            // new `copilot --acp` cannot see the previous process's sessions
            // (github/copilot-cli#1767). Advertising resume would lie.
            resume: false,
            notes: Some(
                "Streaming, tool events, permission prompts, and cancel work over `copilot --acp`. Resume after the Copilot process exits is not supported — sessions are process-local, and `session/close` is unimplemented upstream. JaBot starts a new ACP session instead of claiming a restore.".into(),
            ),
        }),
        "cursor" => Some(cursor::capabilities()),
        _ => None,
    }
}

/// Tiers 1 and 2, in New Chat order: shipped cards first, then presets.
pub fn compiled_in() -> Vec<HarnessDescriptor> {
    SHIPPED.iter().chain(PRESETS).map(build).collect()
}

/// Ids tier 3 may not take. Shadowing `claude` with a user file would make the
/// crew's default harness mean whatever the file says.
pub fn is_reserved(id: &str) -> bool {
    SHIPPED
        .iter()
        .chain(PRESETS)
        .any(|compiled| compiled.id == id)
}

/// The accent every tier-3 card shares (`--h-custom` in the design tokens).
pub const CUSTOM_ACCENT: &str = "var(--h-custom)";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shipped_ids_are_the_reserved_cards() {
        let ids: Vec<_> = SHIPPED.iter().map(|c| c.id).collect();
        assert_eq!(
            ids,
            ["claude", "codex", "pi", "opencode", "copilot", "gemini", "agy"]
        );
        for id in ids {
            assert!(is_reserved(id), "{id} must be reserved");
        }
        assert!(is_reserved("hermes"), "presets are reserved too");
        assert!(is_reserved("aider"), "presets are reserved too");
        assert!(is_reserved("cursor"), "Cursor is a reserved preset");
        assert!(!is_reserved("my-agent"));
    }

    #[test]
    fn claude_offers_a_model_chip_without_inventing_ids() {
        let claude = compiled_in()
            .into_iter()
            .find(|d| d.id == "claude")
            .unwrap();
        assert!(claude.supports_models);
        let card = claude.card();
        assert!(card.supports_models);
    }

    #[test]
    fn cursor_offers_a_model_chip_from_the_vendor_listing() {
        let cursor = compiled_in()
            .into_iter()
            .find(|d| d.id == "cursor")
            .unwrap();
        assert!(cursor.supports_models);
    }

    #[test]
    fn opencode_is_first_party_acp_with_model_selection() {
        let opencode = compiled_in()
            .into_iter()
            .find(|d| d.id == "opencode")
            .unwrap();
        assert_eq!(opencode.tier, HarnessTier::Shipped);
        assert_eq!(opencode.primary().command, "opencode");
        assert_eq!(opencode.primary().args, ["acp"]);
        assert!(opencode.supports_models);
        assert!(opencode.declared_capabilities.contains(&"resume".into()));
        assert!(opencode.account_isolation.unwrap().contains("auth.json"));
        assert!(matches!(
            opencode.readiness,
            Readiness::AuthAndModels { .. }
        ));
    }

    #[test]
    fn gemini_speaks_acp_on_the_vendor_cli_itself() {
        let gemini = compiled_in()
            .into_iter()
            .find(|d| d.id == "gemini")
            .unwrap();
        assert_eq!(gemini.tier, HarnessTier::Shipped);
        assert_eq!(gemini.session_scope, SessionScope::Thread);
        assert_eq!(gemini.cli, ["gemini"]);
        assert_eq!(gemini.primary().command, "gemini");
        assert_eq!(gemini.primary().args, ["--acp"]);
        assert!(gemini
            .launches
            .iter()
            .any(|l| l.args == ["--experimental-acp"]));
        assert!(gemini
            .capability_notes
            .as_deref()
            .unwrap()
            .contains("session/load"));
        assert!(matches!(
            gemini.readiness,
            Readiness::Inspect {
                kind: InspectKind::Gemini
            }
        ));
    }

    #[test]
    fn cursor_is_acp_without_force_flags() {
        let cursor = compiled_in()
            .into_iter()
            .find(|d| d.id == "cursor")
            .unwrap();
        assert_eq!(cursor.tier, HarnessTier::Preset);
        assert_eq!(cursor.session_scope, SessionScope::Thread);
        assert_eq!(cursor.cli, ["agent", "cursor-agent"]);
        assert_eq!(cursor.primary().command, "agent");
        assert_eq!(cursor.primary().args, ["acp"]);
        for launch in &cursor.launches {
            for flag in super::cursor::forbidden_launch_flags() {
                assert!(
                    !launch.args.iter().any(|arg| arg == flag),
                    "{} must not pass {flag}",
                    launch.command
                );
            }
        }
        assert!(matches!(
            cursor.readiness,
            Readiness::Inspect {
                kind: InspectKind::Cursor
            }
        ));
        let caps = cursor
            .capabilities
            .as_ref()
            .expect("declared after reading ACP docs");
        assert!(caps.streaming && caps.tool_events && caps.permissions && caps.cancel);
        assert!(!caps.resume, "resume is only if initialize advertises it");
        assert!(caps.notes.as_deref().unwrap().contains("--force"));
        assert!(caps.notes.as_deref().unwrap().contains("CURSOR_API_KEY"));
    }

    /// Both adapter names are tried, current one first, and whatever this
    /// build bundles comes after them — never instead of them. Filtered by
    /// `bundled` rather than asserted on the whole list because the bundled
    /// candidate only exists on a machine that has Node, `claude`, and a
    /// staged tree, and this test has to say the same thing on all of them.
    #[test]
    fn claude_tries_both_adapter_names_before_anything_bundled() {
        let claude = compiled_in()
            .into_iter()
            .find(|d| d.id == "claude")
            .unwrap();
        let installed: Vec<_> = claude
            .launches
            .iter()
            .take_while(|l| !l.bundled)
            .map(|l| l.command.clone())
            .collect();
        assert_eq!(installed, ["claude-agent-acp", "claude-code-acp"]);
        assert!(
            claude.launches[installed.len()..].iter().all(|l| l.bundled),
            "a bundled candidate may only follow the user's own installs"
        );
    }

    /// The bundled candidate is the app's, not the user's, so it carries the
    /// env that makes it work and the other candidates do not inherit it.
    #[test]
    fn a_bundled_launch_contributes_its_env_to_the_snapshot() {
        let claude = compiled_in()
            .into_iter()
            .find(|d| d.id == "claude")
            .unwrap();
        let bundled = Launch::bundled(
            "/usr/bin/node",
            &["/Applications/JaBot.app/adapter.js"],
            BTreeMap::from([("CLAUDE_CODE_EXECUTABLE".into(), "/opt/bin/claude".into())]),
        );
        let spec = claude.runtime_spec(&bundled);
        assert_eq!(spec.command, "/usr/bin/node");
        // Skipped for whoever is debugging with their own export: the floor
        // hands them theirs, which is the documented behaviour and not this
        // test's subject.
        if std::env::var_os("CLAUDE_CODE_EXECUTABLE").is_none() {
            assert_eq!(
                spec.env
                    .as_ref()
                    .and_then(|env| env.get("CLAUDE_CODE_EXECUTABLE"))
                    .map(String::as_str),
                Some("/opt/bin/claude")
            );
        }
        assert!(
            claude.runtime_spec(claude.primary()).env.is_none(),
            "a candidate the user installed is not redirected at our Claude Code"
        );
    }

    /// The floor is the snapshot's, not the spawner's: a key the environment
    /// already answers is omitted so the exported value survives, and
    /// everything else is recorded verbatim for the supervisor to apply.
    #[test]
    fn runtime_spec_drops_env_the_environment_already_answers() {
        let mut hermes = compiled_in()
            .into_iter()
            .find(|d| d.id == "hermes")
            .unwrap();
        let spec = hermes.runtime_spec(hermes.primary());
        assert_eq!(
            spec.env
                .as_ref()
                .and_then(|env| env.get("HERMES_ACP_SKIP_CONFIGURED_MCP"))
                .map(String::as_str),
            Some("1"),
            "an unexported switch belongs in the snapshot"
        );

        // `HOME` stands in for "the user exported this already" — it is the one
        // key every machine running this test has set.
        if std::env::var_os("HOME").is_some() {
            hermes.env.insert("HOME".into(), "/jabot/floor".into());
            let spec = hermes.runtime_spec(hermes.primary());
            assert!(!spec.env.expect("catalog env").contains_key("HOME"));
        }
    }

    #[test]
    fn hermes_carries_the_skip_ambient_mcp_floor() {
        let hermes = compiled_in()
            .into_iter()
            .find(|d| d.id == "hermes")
            .unwrap();
        assert_eq!(
            hermes
                .env
                .get("HERMES_ACP_SKIP_CONFIGURED_MCP")
                .map(String::as_str),
            Some("1")
        );
    }

    /// Hermes multiplexes chats onto one process per profile; two chats on the
    /// same profile must land on the same key and two profiles must not.
    #[test]
    fn profile_scope_shares_a_process_and_thread_scope_does_not() {
        let mut hermes = compiled_in()
            .into_iter()
            .find(|d| d.id == "hermes")
            .unwrap();
        assert_eq!(hermes.profile_key("t1"), hermes.profile_key("t2"));

        let researcher = Launch::new("hermes", &["-p", "researcher", "acp"], false);
        hermes.launches.insert(0, researcher);
        assert_ne!(
            hermes.profile_key("t1"),
            compiled_in()
                .into_iter()
                .find(|d| d.id == "hermes")
                .unwrap()
                .profile_key("t1")
        );

        let claude = compiled_in()
            .into_iter()
            .find(|d| d.id == "claude")
            .unwrap();
        assert_ne!(claude.profile_key("t1"), claude.profile_key("t2"));
    }

    #[test]
    fn aider_is_a_preset_that_disables_auto_commits() {
        let aider = compiled_in().into_iter().find(|d| d.id == "aider").unwrap();
        assert_eq!(aider.tier, HarnessTier::Preset);
        assert_eq!(aider.session_scope, SessionScope::Thread);
        assert_eq!(aider.cli, ["aider"]);
        assert_eq!(
            aider.env.get("AIDER_AUTO_COMMITS").map(String::as_str),
            Some("false")
        );
        assert_eq!(
            aider.env.get("AIDER_DIRTY_COMMITS").map(String::as_str),
            Some("false")
        );
        assert!(aider.blurb.contains("not native ACP"), "{}", aider.blurb);
        assert!(
            aider
                .capability_notes
                .as_deref()
                .unwrap()
                .contains("session/request_permission"),
            "{}",
            aider.capability_notes.as_deref().unwrap_or("")
        );
    }

    #[test]
    fn openclaw_readiness_is_the_gateway_not_the_binary() {
        let openclaw = compiled_in()
            .into_iter()
            .find(|d| d.id == "openclaw")
            .unwrap();
        assert!(matches!(openclaw.readiness, Readiness::Daemon { .. }));
    }

    /// Copilot's CLI is the ACP server. Advertising a second adapter package
    /// would send people to install something that does not exist.
    #[test]
    fn copilot_is_a_shipped_card_that_launches_acp_and_does_not_claim_resume() {
        let copilot = compiled_in()
            .into_iter()
            .find(|d| d.id == "copilot")
            .unwrap();
        assert!(is_reserved("copilot"));
        assert_eq!(copilot.primary().command, "copilot");
        assert_eq!(copilot.primary().args, ["--acp"]);
        assert!(matches!(
            copilot.readiness,
            Readiness::Inspect {
                kind: InspectKind::Copilot
            }
        ));
        let caps = copilot
            .capabilities
            .as_ref()
            .expect("declared after reading ACP docs");
        assert!(caps.streaming && caps.tool_events && caps.permissions && caps.cancel);
        assert!(!caps.resume, "sessions die with the process");
        assert!(caps.notes.as_deref().unwrap().contains("process-local"));
        let card = copilot.card();
        assert!(!card.capabilities.as_ref().unwrap().resume);
    }
}
