//! Harness catalog and Doctor (#13).
//!
//! Every bot is an ACP harness session (decision #6), so this is the list the
//! New Chat picker, the crew editor, and the thread spawner all read from. It
//! has three tiers — compiled-in cards, compiled-in presets, and user JSON —
//! and one readiness story that applies to all of them, because the interesting
//! failures (logged out, daemon down, adapter missing) are not tier-specific.
//!
//! Catalog cards never install anything. A card can say how to install a harness
//! and link to instructions; it cannot run an installer, from any tier. What
//! it can do is *find* an adapter the build already shipped — `bundled.rs`,
//! staged by `scripts/bundle-adapters.sh` and copied into JaBot.app by
//! `bundle.resources` — so that installing JaBot is one install rather than
//! two. Onboarding separately offers explicit, pinned adapter installs (`install.rs`).

pub mod aider;
pub mod aider_acp;
pub mod bundled;
pub mod catalog;
pub mod copilot;
pub mod cursor;
pub mod custom;
pub mod doctor;
pub mod gemini;
pub mod install;
pub mod path;

use std::collections::BTreeMap;
use std::path::PathBuf;

use super::protocol::error::RpcError;
use super::protocol::methods::{
    CatalogIssue, HarnessDoctorParams, HarnessDoctorResult, HarnessListResult, HarnessReport,
    HarnessStatus, HarnessTier, RuntimeSpec,
};
use super::HostSession;
use catalog::{HarnessDescriptor, Launch};
use doctor::{Diagnosis, SystemProbe};

/// The ACP major version the host speaks (`initialize` in `acp/connection.rs`).
/// An adapter that answers with less than this cannot run a JaBot session.
const REQUIRED_ACP_VERSION: u64 = 1;

/// Resolve a command against the augmented PATH.
///
/// Everything that asks "is this harness here?" goes through one function, so
/// the Doctor and the spawner can never disagree about what is installed.
///
/// On Windows this walks `PATHEXT` (`.exe`, `.cmd`, `.bat`, …) rather than
/// appending `.exe` only: npm-shipped adapters are `.cmd` shims, and a probe
/// that cannot see them reports "not installed" for a binary `CreateProcess`
/// would have found. A name that already has a `PATHEXT` suffix is not
/// double-extended (`node.exe` does not become `node.exe.exe`). Separators
/// (`\` or `/`) mean "this is a path", not a PATH search — `Path::join` is
/// the only concatenation, so we never invent a slash style.
pub fn resolve_command(command: &str) -> Option<PathBuf> {
    let command = command.trim();
    if command.is_empty() {
        return None;
    }
    let as_path = std::path::Path::new(command);
    if looks_like_path(as_path) {
        return resolve_path_candidate(as_path, &pathext());
    }
    for dir in path::search_path() {
        if let Some(found) = resolve_in_dir(dir, command, &pathext()) {
            return Some(found);
        }
    }
    None
}

/// A slash or a drive-absolute path — not a bare command name to look up.
fn looks_like_path(command: &std::path::Path) -> bool {
    command.is_absolute() || command.components().count() > 1
}

/// `PATHEXT` entries, each starting with a dot, in the order Windows would try.
///
/// Injected in tests so Linux CI can prove the Windows walk without a Windows
/// kernel. An empty / missing value still yields the four extensions every
/// Windows box has had since `cmd.exe`.
#[cfg(any(test, windows))]
pub(crate) fn pathext_from(raw: Option<&str>) -> Vec<String> {
    let raw = raw
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(".COM;.EXE;.BAT;.CMD");
    raw.split(';')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .map(|part| {
            if part.starts_with('.') {
                part.to_string()
            } else {
                format!(".{part}")
            }
        })
        .collect()
}

fn pathext() -> Vec<String> {
    #[cfg(windows)]
    {
        pathext_from(std::env::var("PATHEXT").ok().as_deref())
    }
    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

fn has_pathext_suffix(name: &str, extensions: &[String]) -> bool {
    let Some(ext) = std::path::Path::new(name)
        .extension()
        .and_then(|ext| ext.to_str())
    else {
        return false;
    };
    let dotted = format!(".{ext}");
    extensions
        .iter()
        .any(|known| known.eq_ignore_ascii_case(&dotted))
}

/// Look for `command` (and each `PATHEXT` variant) inside `dir`.
pub(crate) fn resolve_in_dir(
    dir: &std::path::Path,
    command: &str,
    extensions: &[String],
) -> Option<PathBuf> {
    let candidate = dir.join(command);
    if is_executable(&candidate) {
        return Some(candidate);
    }
    if has_pathext_suffix(command, extensions) {
        return None;
    }
    for ext in extensions {
        for name in pathext_names(command, ext) {
            let candidate = dir.join(name);
            if is_executable(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

/// PATHEXT is usually `.CMD`; npm writes `claude-agent-acp.cmd`. Windows
/// does not care. A case-sensitive volume (WSL, this test) does, so try both.
fn pathext_names(command: &str, ext: &str) -> Vec<String> {
    pathext_suffixes(ext)
        .into_iter()
        .map(|suffix| format!("{command}{suffix}"))
        .collect()
}

fn resolve_path_candidate(path: &std::path::Path, extensions: &[String]) -> Option<PathBuf> {
    if is_executable(path) {
        return Some(path.to_path_buf());
    }
    let name = path.file_name().and_then(|name| name.to_str())?;
    if has_pathext_suffix(name, extensions) {
        return None;
    }
    for ext in extensions {
        for suffix in pathext_suffixes(ext) {
            let mut with_ext = path.as_os_str().to_os_string();
            with_ext.push(&suffix);
            let candidate = PathBuf::from(with_ext);
            if is_executable(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

fn pathext_suffixes(ext: &str) -> Vec<String> {
    let lower = ext.to_ascii_lowercase();
    if ext == lower {
        vec![ext.to_string()]
    } else {
        vec![ext.to_string(), lower]
    }
}

fn is_executable(path: &std::path::Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.is_file()
            && path
                .metadata()
                .map(|m| m.permissions().mode() & 0o111 != 0)
                .unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        path.is_file()
    }
}

/// Catalog env is a **floor**, not an override: a value the user already
/// exported wins, so someone debugging Hermes can set
/// `HERMES_ACP_SKIP_CONFIGURED_MCP=0` in their shell and have it stick. `PATH`
/// is the exception — a harness that names its own PATH means it, and ours is
/// only a default for the GUI-launch case.
pub(crate) fn floor_env(
    env: &BTreeMap<String, String>,
    already_set: impl Fn(&str) -> bool,
) -> Vec<(&str, &str)> {
    env.iter()
        .filter(|(key, _)| key.as_str() == "PATH" || !already_set(key))
        .map(|(key, value)| (key.as_str(), value.as_str()))
        .collect()
}

impl HostSession {
    /// Where tier-3 JSON lives. `None` for an ephemeral host: without a data
    /// directory there is nowhere for a user file to have been put.
    pub(crate) fn custom_harness_dir(&self) -> Option<&std::path::Path> {
        self.custom_harness_dir.as_deref()
    }

    /// Mirror the catalog into `harnesses` so a thread can reference any of it.
    ///
    /// `threads.harness_id` is a foreign key, so a custom harness has to exist
    /// as a row before New Chat can open a thread on it. Rows are never
    /// deleted here: a file the user removed still has threads pointing at it,
    /// and dropping the row would take their history with it. It simply stops
    /// appearing in the catalog.
    pub(crate) fn sync_harness_catalog(&mut self) {
        let (descriptors, _) = self.harness_catalog_with_issues();
        self.register_custom_harnesses(&descriptors);
    }

    fn register_custom_harnesses(&self, descriptors: &[HarnessDescriptor]) {
        let Some(store) = &self.store else { return };
        for descriptor in descriptors.iter().filter(|d| d.tier == HarnessTier::Custom) {
            let launch = descriptor.primary();
            if let Err(err) = store.upsert_custom_harness(
                &descriptor.id,
                &descriptor.label,
                &launch.command,
                &launch.args,
                &descriptor.env,
                descriptor.install_hint.as_deref(),
            ) {
                eprintln!("failed to register custom harness {}: {err}", descriptor.id);
            }
        }
    }

    /// Compiled-in tiers plus whatever tier-3 files parse today, and what was
    /// wrong with the ones that did not.
    ///
    /// Re-read on every call rather than cached: dropping a file in
    /// `custom_harnesses/` and hitting refresh is the whole tier-3 workflow,
    /// and the read is a handful of small files.
    pub(crate) fn harness_catalog_with_issues(
        &self,
    ) -> (Vec<HarnessDescriptor>, Vec<CatalogIssue>) {
        let mut descriptors = catalog::compiled_in();
        let mut issues = Vec::new();
        if let Some(dir) = self.custom_harness_dir() {
            let (loaded, found) = custom::load_dir(dir);
            issues = found;
            descriptors.extend(loaded);
        }
        (descriptors, issues)
    }

    /// The runtime the catalog would spawn for an id today, if it knows the id.
    ///
    /// Used by `thread/open` to snapshot `runtime_json`, so a thread records
    /// the launch that resolves on this machine rather than the first name in
    /// the catalog table.
    pub(crate) fn catalog_runtime_spec(&self, harness_id: &str) -> Option<RuntimeSpec> {
        let (descriptors, _) = self.harness_catalog_with_issues();
        resolved_runtime_spec(&descriptors, harness_id)
    }

    /// A second chance for a thread whose snapshotted command is not here.
    ///
    /// `thread/open` snapshots the candidate that resolved *then*, and when
    /// none did it snapshots the card's first name as a guess
    /// ([`resolved_runtime_spec`]). Either way the snapshot can be wrong by the
    /// time the thread runs, and until now nothing re-resolved it.
    pub(crate) fn recover_runtime(
        &self,
        harness_id: &str,
        command: &str,
        args: &[String],
    ) -> Option<RuntimeSpec> {
        let (descriptors, _) = self.harness_catalog_with_issues();
        let descriptor = descriptors.iter().find(|d| d.id == harness_id)?;
        let launch = recovered_launch(descriptor, command, args, |candidate| {
            resolve_command(candidate).is_some()
        })?;
        Some(descriptor.runtime_spec(launch))
    }

    /// The picker's list. Cheap on purpose — no probing, so opening New Chat
    /// never waits on a vendor CLI. Readiness is `harness/doctor`.
    pub fn harness_list(&mut self) -> Result<HarnessListResult, RpcError> {
        let (descriptors, issues) = self.harness_catalog_with_issues();
        // Listing is also the refresh: a file dropped in since the last call
        // becomes a row here, so the id the picker just offered is an id
        // `thread/open` can accept.
        self.register_custom_harnesses(&descriptors);
        Ok(HarnessListResult {
            harnesses: descriptors
                .iter()
                .map(|d| {
                    let mut card = d.card();
                    if let Some(models) = self.cached_advertised_models(&d.id) {
                        card.models = models;
                    }
                    card
                })
                .collect(),
            issues,
        })
    }

    /// Why each harness is or is not ready.
    pub fn harness_doctor(
        &mut self,
        params: HarnessDoctorParams,
    ) -> Result<HarnessDoctorResult, RpcError> {
        let (all, issues) = self.harness_catalog_with_issues();
        let descriptors: Vec<HarnessDescriptor> = match params.harness_id.as_deref() {
            None => all,
            Some(id) => {
                let found: Vec<_> = all.into_iter().filter(|d| d.id == id).collect();
                if found.is_empty() {
                    return Err(RpcError::InvalidParams(format!("unknown harness {id}")));
                }
                found
            }
        };

        let probe = SystemProbe;
        let mut diagnoses = doctor::diagnose_all(&descriptors, &probe);
        if params.deep.unwrap_or(false) {
            self.deep_probe(&descriptors, &mut diagnoses);
        }

        let mut reports: Vec<HarnessReport> = descriptors
            .iter()
            .zip(diagnoses)
            .map(|(descriptor, diagnosis)| report(descriptor, diagnosis))
            .collect();
        self.enrich_model_reports(
            &descriptors,
            &mut reports,
            params.harness_id.is_some() || params.deep.unwrap_or(false),
        );
        Ok(HarnessDoctorResult {
            reports,
            issues,
            // The PATH is part of the diagnosis: "works in my terminal" is
            // usually a PATH the app never inherited, and the only way for a
            // user to see ours is for us to show it.
            path: path::search_path()
                .iter()
                .map(|dir| dir.display().to_string())
                .collect(),
        })
    }

    /// Fill advertised models from cache / a bounded ACP probe, and stamp
    /// the last model this machine picked for each harness.
    fn enrich_model_reports(
        &self,
        descriptors: &[HarnessDescriptor],
        reports: &mut [HarnessReport],
        probe_selected: bool,
    ) {
        for (descriptor, report) in descriptors.iter().zip(reports.iter_mut()) {
            let cached = self.cached_advertised_models(&descriptor.id);
            // A vendor listing from this scan is fresh. If the CLI has no listing,
            // an explicit refresh asks the ACP session even when SQLite has a copy.
            if report.models.is_empty()
                && report.ready
                && descriptor.supports_models
                && (probe_selected
                    || (cached.is_none()
                        && (catalog::fallback_models(&descriptor.id).is_empty()
                            || descriptor.id == "claude")))
            {
                if let Some(models) = self.probe_advertised_models(descriptor, report) {
                    report.models = models;
                }
            }
            if report.models.is_empty() {
                report.models = cached.unwrap_or_else(|| catalog::fallback_models(&descriptor.id));
            } else {
                self.persist_advertised_models(&descriptor.id, &report.models);
            }
            let saved = self
                .harness_default(&descriptor.id)
                .ok()
                .and_then(|prefs| prefs.model);
            report.last_model = saved.or_else(|| self.last_model_for(&descriptor.id));
        }
    }

    pub(crate) fn persist_last_model(&self, harness_id: &str, model: Option<&str>) {
        let Some(store) = self.store.as_ref() else {
            return;
        };
        let _ = store.set_setting(
            &super::store::last_model_key(harness_id),
            model.unwrap_or(""),
        );
    }

    pub(crate) fn last_model_for(&self, harness_id: &str) -> Option<String> {
        let store = self.store.as_ref()?;
        store
            .get_setting(&super::store::last_model_key(harness_id))
            .ok()
            .flatten()
            .filter(|value| !value.is_empty())
    }

    pub(crate) fn persist_advertised_models(&self, harness_id: &str, models: &[String]) {
        if models.is_empty() {
            return;
        }
        let Some(store) = self.store.as_ref() else {
            return;
        };
        if let Ok(raw) = serde_json::to_string(models) {
            let _ = store.set_setting(&super::store::advertised_models_key(harness_id), &raw);
        }
    }

    pub(crate) fn cached_advertised_models(&self, harness_id: &str) -> Option<Vec<String>> {
        self.store
            .as_ref()
            .and_then(|store| {
                store
                    .get_setting(&super::store::advertised_models_key(harness_id))
                    .ok()
                    .flatten()
            })
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .or_else(|| {
                (harness_id == "codex")
                    .then(|| doctor::codex_models(&SystemProbe))
                    .flatten()
            })
    }

    fn probe_advertised_models(
        &self,
        descriptor: &HarnessDescriptor,
        report: &HarnessReport,
    ) -> Option<Vec<String>> {
        let command = report.command.as_ref()?;
        let mut spec = descriptor.runtime_spec(descriptor.primary());
        spec.command = command.clone();
        spec.args = Some(report.args.clone());
        let log_path = self
            .log_dir
            .join(format!("doctor-models-{}.stderr.log", descriptor.id));
        let cwd = self
            .data_dir
            .as_ref()
            .map(|dir| {
                dir.join("tmp")
                    .join(format!("model-probe-{}", descriptor.id))
            })
            .unwrap_or_else(|| {
                std::env::temp_dir().join(format!("jabot-model-probe-{}", descriptor.id))
            });
        let _ = std::fs::create_dir_all(&cwd);
        probe_session_models(&spec, &cwd, &log_path, self.adapter_wake())
    }

    /// Spawn each ready adapter and run the ACP handshake.
    ///
    /// This is the only honest source of "adapter outdated": a binary being
    /// present says nothing about which protocol it speaks, and the version it
    /// prints is its own, not ACP's. `initialize` is the question, and the
    /// answer is the number the session would have to run on.
    fn deep_probe(&self, descriptors: &[HarnessDescriptor], diagnoses: &mut [Diagnosis]) {
        let targets: Vec<(usize, RuntimeSpec, PathBuf)> = descriptors
            .iter()
            .zip(diagnoses.iter())
            .enumerate()
            .filter(|(_, (_, diagnosis))| diagnosis.ready())
            .filter_map(|(index, (descriptor, diagnosis))| {
                let launch = diagnosis.launch.as_ref()?;
                let mut spec = descriptor.runtime_spec(launch);
                // Spawn the binary the probe resolved, not the bare name: the
                // child gets our PATH anyway, but this keeps the thing we
                // tested and the thing we ran identical.
                if let Some(resolved) = &diagnosis.resolved_path {
                    spec.command = resolved.display().to_string();
                }
                Some((
                    index,
                    spec,
                    self.log_dir
                        .join(format!("doctor-{}.stderr.log", descriptor.id)),
                ))
            })
            .collect();
        if targets.is_empty() {
            return;
        }

        let wake = self.adapter_wake();
        let outcomes: Vec<(usize, Result<u64, String>)> = std::thread::scope(|scope| {
            let handles: Vec<_> = targets
                .iter()
                .map(|(index, spec, log_path)| {
                    let wake = std::sync::Arc::clone(&wake);
                    scope.spawn(move || (*index, handshake(spec, log_path, wake)))
                })
                .collect();
            handles
                .into_iter()
                .filter_map(|handle| handle.join().ok())
                .collect()
        });

        for (index, outcome) in outcomes {
            let Some(diagnosis) = diagnoses.get_mut(index) else {
                continue;
            };
            match outcome {
                Ok(version) if version >= REQUIRED_ACP_VERSION => {
                    diagnosis.detail = format!("{} Speaks ACP v{version}.", diagnosis.detail);
                }
                Ok(version) => {
                    diagnosis.status = HarnessStatus::AdapterOutdated;
                    diagnosis.detail = format!(
                        "the adapter answered ACP v{version}; JaBot needs v{REQUIRED_ACP_VERSION}."
                    );
                    diagnosis.remedy = Some("Update the ACP adapter.".into());
                }
                Err(err) => {
                    if descriptors.get(index).is_some_and(|d| d.id == "copilot") {
                        if let Some(classified) =
                            crate::host::harness::copilot::classify_handshake_error(&err)
                        {
                            diagnosis.status = classified.status;
                            diagnosis.detail = classified.detail;
                            diagnosis.remedy = classified.remedy;
                            continue;
                        }
                    }
                    diagnosis.status = HarnessStatus::Unknown;
                    diagnosis.detail = format!("the adapter did not complete a handshake: {err}");
                }
            }
        }
    }
}

/// One `initialize` round trip against a throwaway adapter process.
fn handshake(
    spec: &RuntimeSpec,
    log_path: &std::path::Path,
    wake: std::sync::Arc<super::acp::AdapterWake>,
) -> Result<u64, String> {
    let runtime = super::acp::HarnessRuntime::from_spec("doctor", spec)?;
    let mut connection = super::acp::AcpConnection::spawn(&runtime, None, log_path, wake)
        .map_err(|err| err.to_string())?;
    let result = connection.initialize().map_err(|err| err.to_string());
    // Always reap: a Doctor that leaves five agents running would be worse
    // than one that reports nothing.
    connection.kill();
    let value = result?;
    Ok(value
        .get("protocolVersion")
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0))
}

/// `initialize` + `session/new` so New Chat can list models the adapter
/// actually advertises, without inventing ids. Bounded by the same timeouts
/// as a real handshake; failure leaves the list empty.
fn probe_session_models(
    spec: &RuntimeSpec,
    cwd: &std::path::Path,
    log_path: &std::path::Path,
    wake: std::sync::Arc<super::acp::AdapterWake>,
) -> Option<Vec<String>> {
    let runtime = super::acp::HarnessRuntime::from_spec("doctor-models", spec).ok()?;
    let mut connection =
        super::acp::AcpConnection::spawn(&runtime, Some(cwd), log_path, wake).ok()?;
    if connection.initialize().is_err() {
        connection.kill();
        return None;
    }
    let models = match connection.new_session(
        "probe",
        &cwd.to_string_lossy(),
        serde_json::json!([]),
        None,
    ) {
        Ok((_, result)) => doctor::advertised_models(&result).unwrap_or_default(),
        Err(_) => Vec::new(),
    };
    connection.kill();
    (!models.is_empty()).then_some(models)
}

fn report(descriptor: &HarnessDescriptor, diagnosis: Diagnosis) -> HarnessReport {
    HarnessReport {
        id: descriptor.id.clone(),
        label: descriptor.label.clone(),
        tier: descriptor.tier,
        status: diagnosis.status,
        ready: diagnosis.status == HarnessStatus::Ready,
        detail: diagnosis.detail,
        remedy: diagnosis.remedy,
        command: diagnosis
            .resolved_path
            .map(|path| path.display().to_string()),
        args: diagnosis
            .launch
            .map(|launch| launch.args)
            .unwrap_or_default(),
        install_hint: descriptor.install_hint.clone(),
        install_url: descriptor.install_url.clone(),
        elapsed_ms: diagnosis.elapsed_ms,
        models: diagnosis.models,
        last_model: None,
    }
}

/// The candidate to fall forward to when a thread's recorded command is gone.
///
/// A card lists candidates (`catalog.rs`), and the Claude card's install hint
/// names `@zed-industries/claude-code-acp` — whose binary is the *second* of
/// them. A thread opened before anything was installed recorded the first,
/// `claude-agent-acp`, so a user who did exactly what the app told them kept
/// getting `Harness unavailable: claude-agent-acp`, for ever, with the working
/// adapter sitting on their PATH.
///
/// Only a snapshot that is one of this card's own candidates is recovered,
/// args and all. A runtime a client passed to `thread/open` is the caller's
/// choice rather than a cached resolution, and swapping that for a different
/// binary would be the host quietly running something else.
pub fn recovered_launch<'a>(
    descriptor: &'a HarnessDescriptor,
    command: &str,
    args: &[String],
    resolves: impl Fn(&str) -> bool,
) -> Option<&'a Launch> {
    descriptor
        .launches
        .iter()
        .any(|launch| launch.command == command && launch.args == args)
        .then(|| {
            descriptor.launches.iter().find(|launch| {
                (launch.command != command || launch.args != args) && resolves(&launch.command)
            })
        })
        .flatten()
}

/// What `thread/open` should snapshot for a catalog id: the first launch that
/// actually resolves on this machine, with the catalog's env floor.
pub fn resolved_runtime_spec(
    descriptors: &[HarnessDescriptor],
    harness_id: &str,
) -> Option<RuntimeSpec> {
    let descriptor = descriptors.iter().find(|d| d.id == harness_id)?;
    let launch = match &descriptor.readiness {
        catalog::Readiness::Inspect {
            kind: catalog::InspectKind::Gemini,
        } => gemini::select_launch(&descriptor.launches, &doctor::SystemProbe)
            .or_else(|| {
                descriptor
                    .launches
                    .iter()
                    .find(|launch| resolve_command(&launch.command).is_some())
                    .cloned()
            })
            .unwrap_or_else(|| descriptor.primary().clone()),
        _ => descriptor
            .launches
            .iter()
            .find(|launch| resolve_command(&launch.command).is_some())
            .cloned()
            .unwrap_or_else(|| descriptor.primary().clone()),
    };
    Some(descriptor.runtime_spec(&launch))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::protocol::jsonrpc::{JsonRpcRequest, RequestId};
    use crate::host::protocol::{HARNESS_DOCTOR, HARNESS_LIST, HOST_HELLO};
    use crate::host::HostSession;
    use serde_json::json;

    fn host_with_custom(files: &[(&str, serde_json::Value)]) -> (HostSession, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let custom = dir.path().join("custom_harnesses");
        std::fs::create_dir_all(&custom).unwrap();
        for (name, body) in files {
            std::fs::write(custom.join(name), body.to_string()).unwrap();
        }
        let mut session = HostSession::load(dir.path());
        session
            .handle_request(JsonRpcRequest::new(RequestId::Number(1), HOST_HELLO, None))
            .result
            .expect("hello");
        (session, dir)
    }

    fn call(
        session: &mut HostSession,
        method: &str,
        params: Option<serde_json::Value>,
    ) -> serde_json::Value {
        let response =
            session.handle_request(JsonRpcRequest::new(RequestId::Number(2), method, params));
        response
            .result
            .unwrap_or_else(|| panic!("{method} failed: {:?}", response.error))
    }

    fn claude_card() -> HarnessDescriptor {
        catalog::compiled_in()
            .into_iter()
            .find(|d| d.id == "claude")
            .expect("the Claude card is compiled in")
    }

    /// The bug this exists for. A thread opened before any adapter was
    /// installed recorded `claude-agent-acp`, the card's first name; the card's
    /// install hint then installs `claude-code-acp`, its second. Without this
    /// the thread spawns the name it recorded for ever and the user is told the
    /// adapter is unavailable while it sits on their PATH.
    #[test]
    fn a_pinned_command_falls_forward_to_the_candidate_that_is_installed() {
        let claude = claude_card();
        let launch = recovered_launch(&claude, "claude-agent-acp", &[], |candidate| {
            candidate == "claude-code-acp"
        })
        .expect("the other candidate is here");
        assert_eq!(launch.command, "claude-code-acp");
    }

    /// Nothing to fall forward to is still an error — the caller reports
    /// `HarnessUnavailable` with the install hint rather than spawning a
    /// command it has not resolved.
    #[test]
    fn nothing_installed_recovers_nothing() {
        let claude = claude_card();
        assert!(recovered_launch(&claude, "claude-agent-acp", &[], |_| false).is_none());
    }

    /// A runtime the client chose is not a cached resolution. `thread/open`
    /// takes an explicit `runtime`, and a host that swapped it for a catalog
    /// binary would be running something the caller never asked for.
    #[test]
    fn a_command_the_card_does_not_list_is_left_alone() {
        let claude = claude_card();
        assert!(recovered_launch(&claude, "my-own-claude", &[], |_| true).is_none());
    }

    /// Same command, different args: the args are half of what a launch *is*
    /// (`npx -y pi-acp` is not `pi-acp`), so a snapshot that matches only the
    /// binary is a caller's runtime too.
    #[test]
    fn args_are_part_of_matching_a_candidate() {
        let pi = catalog::compiled_in()
            .into_iter()
            .find(|d| d.id == "pi")
            .expect("the Pi card is compiled in");
        assert!(
            recovered_launch(&pi, "npx", &["pi-acp".into()], |_| true).is_none(),
            "the card's npx launch is `npx -y pi-acp`"
        );
        assert!(recovered_launch(
            &pi,
            "npx",
            &["-y".into(), "pi-acp".into()],
            |candidate| candidate == "pi-acp"
        )
        .is_some());
    }

    #[test]
    fn gemini_falls_forward_to_the_experimental_acp_flag() {
        let gemini = catalog::compiled_in()
            .into_iter()
            .find(|d| d.id == "gemini")
            .expect("the Gemini card is compiled in");
        let launch = recovered_launch(&gemini, "gemini", &["--acp".into()], |_| true)
            .expect("the older flag is still a candidate");
        assert_eq!(launch.args, ["--experimental-acp"]);
    }

    #[test]
    fn the_catalog_carries_all_three_tiers() {
        let (mut session, _dir) = host_with_custom(&[(
            "my-agent.json",
            json!({
                "id": "my-agent",
                "label": "My Agent",
                "command": "my-agent-bin",
                "args": ["acp"],
                "installHint": "Download from example.com"
            }),
        )]);

        let result = call(&mut session, HARNESS_LIST, None);
        let tiers: Vec<(&str, &str)> = result["harnesses"]
            .as_array()
            .unwrap()
            .iter()
            .map(|card| (card["id"].as_str().unwrap(), card["tier"].as_str().unwrap()))
            .collect();
        assert!(tiers.contains(&("claude", "shipped")));
        assert!(tiers.contains(&("hermes", "preset")));
        assert!(tiers.contains(&("my-agent", "custom")));
        assert!(result["issues"].as_array().unwrap().is_empty());

        // A custom card is only usable if a thread can name it, and
        // `threads.harness_id` is a foreign key — so the row has to exist.
        let row = session
            .store()
            .unwrap()
            .get_harness("my-agent")
            .unwrap()
            .expect("custom harness row");
        assert_eq!(row.command, "my-agent-bin");
        assert!(!row.is_builtin);
    }

    #[test]
    fn a_broken_custom_file_is_reported_not_swallowed() {
        let (mut session, _dir) = host_with_custom(&[
            (
                "shadow.json",
                json!({ "id": "claude", "label": "Not Claude", "command": "nope" }),
            ),
            (
                "good.json",
                json!({ "id": "good", "label": "Good", "command": "good-acp" }),
            ),
        ]);

        let result = call(&mut session, HARNESS_LIST, None);
        let issues = result["issues"].as_array().unwrap();
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0]["file"], "shadow.json");
        assert!(issues[0]["reason"].as_str().unwrap().contains("reserved"));

        let ids: Vec<&str> = result["harnesses"]
            .as_array()
            .unwrap()
            .iter()
            .map(|card| card["id"].as_str().unwrap())
            .collect();
        assert!(ids.contains(&"good"), "one bad file must not hide the rest");
        // The reserved card is still the real one.
        let claude = result["harnesses"]
            .as_array()
            .unwrap()
            .iter()
            .find(|card| card["id"] == "claude")
            .unwrap();
        assert_eq!(claude["label"], "Claude Code");
        assert_eq!(claude["reserved"], true);
    }

    #[test]
    fn the_doctor_answers_for_every_card_and_shows_the_path_it_searched() {
        let (mut session, _dir) = host_with_custom(&[]);
        let result = call(&mut session, HARNESS_DOCTOR, None);

        let reports = result["reports"].as_array().unwrap();
        assert_eq!(reports.len(), catalog::compiled_in().len());
        for report in reports {
            // Every card gets a reason, whatever the answer was. A blank
            // detail is the "not installed" non-answer this issue exists to
            // replace.
            assert!(!report["detail"].as_str().unwrap().is_empty(), "{report}");
            assert!(report["status"].is_string());
        }
        assert!(!result["path"].as_array().unwrap().is_empty());
    }

    #[test]
    fn the_doctor_can_be_asked_about_one_card() {
        let (mut session, _dir) = host_with_custom(&[]);
        let result = call(
            &mut session,
            HARNESS_DOCTOR,
            Some(json!({ "harnessId": "codex" })),
        );
        assert_eq!(result["reports"].as_array().unwrap().len(), 1);
        assert_eq!(result["reports"][0]["id"], "codex");

        let unknown = session.handle_request(JsonRpcRequest::new(
            RequestId::Number(3),
            HARNESS_DOCTOR,
            Some(json!({ "harnessId": "nope" })),
        ));
        assert!(unknown.error.is_some());
    }

    #[test]
    fn resolve_finds_a_binary_on_the_augmented_path() {
        #[cfg(unix)]
        assert!(resolve_command("sh").is_some());
        #[cfg(windows)]
        assert!(resolve_command("cmd").is_some());
        assert!(resolve_command("jabot-definitely-not-on-path-xyz").is_none());
        assert!(resolve_command("  ").is_none());
    }

    #[test]
    fn an_absolute_path_is_taken_at_its_word() {
        #[cfg(unix)]
        {
            assert!(resolve_command("/bin/sh").is_some());
            assert!(resolve_command("/bin/definitely-not-here").is_none());
        }
        #[cfg(windows)]
        {
            let windir = std::env::var("WINDIR").expect("WINDIR");
            let cmd = format!("{windir}\\System32\\cmd.exe");
            assert!(resolve_command(&cmd).is_some(), "{cmd}");
            assert!(resolve_command(&format!("{windir}\\definitely-not-here.exe")).is_none());
        }
    }

    #[test]
    fn pathext_from_normalizes_dots_and_skips_empties() {
        assert_eq!(
            pathext_from(Some(".COM;.EXE;;BAT;.CMD")),
            [".COM", ".EXE", ".BAT", ".CMD"]
        );
        assert_eq!(
            pathext_from(None)[0],
            ".COM",
            "missing PATHEXT still has the Windows floor"
        );
    }

    /// npm's Windows shims are `.cmd`, not `.exe`. A walk that only appends
    /// `.exe` would miss the adapter `CreateProcess` is about to find.
    #[test]
    fn resolve_in_dir_walks_pathext_and_does_not_double_extend() {
        let dir = tempfile::tempdir().unwrap();
        // npm writes `.cmd`; PATHEXT is usually `.CMD`. The walk has to
        // find the file on a case-sensitive volume the way Windows would.
        let cmd = dir.path().join("claude-agent-acp.cmd");
        let exe = dir.path().join("node.exe");
        std::fs::write(&cmd, b"@echo off\r\n").unwrap();
        std::fs::write(&exe, b"").unwrap();
        mark_executable(&cmd);
        mark_executable(&exe);
        let extensions = [".EXE".to_string(), ".CMD".to_string()];
        let found_cmd = resolve_in_dir(dir.path(), "claude-agent-acp", &extensions).unwrap();
        assert!(
            found_cmd
                .file_name()
                .unwrap()
                .eq_ignore_ascii_case("claude-agent-acp.cmd"),
            "{found_cmd:?}"
        );
        let found_exe = resolve_in_dir(dir.path(), "node", &extensions).unwrap();
        assert!(
            found_exe
                .file_name()
                .unwrap()
                .eq_ignore_ascii_case("node.exe"),
            "{found_exe:?}"
        );
    }

    #[test]
    fn a_name_with_separators_is_a_path_not_a_path_search() {
        assert!(looks_like_path(std::path::Path::new("foo/bar")));
        assert!(!looks_like_path(std::path::Path::new("node")));
        assert!(!looks_like_path(std::path::Path::new("claude-agent-acp")));
        #[cfg(windows)]
        {
            assert!(looks_like_path(std::path::Path::new(r"foo\bar")));
            assert!(looks_like_path(std::path::Path::new(r"C:\Users\acp")));
        }
    }

    fn mark_executable(path: &std::path::Path) {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = std::fs::metadata(path).unwrap().permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(path, perms).unwrap();
        }
        let _ = path;
    }

    /// The floor exists so a user can override policy from their own shell.
    #[test]
    fn floor_yields_to_an_exported_value_but_not_for_path() {
        let env = BTreeMap::from([
            (
                "HERMES_ACP_SKIP_CONFIGURED_MCP".to_string(),
                "1".to_string(),
            ),
            ("QUIET".to_string(), "1".to_string()),
            ("PATH".to_string(), "/custom/bin".to_string()),
        ]);
        let applied = floor_env(&env, |key| {
            key == "HERMES_ACP_SKIP_CONFIGURED_MCP" || key == "PATH"
        });
        assert_eq!(applied, [("PATH", "/custom/bin"), ("QUIET", "1")]);
    }

    #[test]
    fn resolved_runtime_prefers_a_launch_that_exists() {
        let mut descriptors = catalog::compiled_in();
        let claude = descriptors.iter_mut().find(|d| d.id == "claude").unwrap();
        // First candidate is missing, second is a binary every machine has.
        claude.launches[1] = catalog::Launch {
            command: "sh".into(),
            args: vec![],
            downloads_on_first_run: false,
            bundled: false,
            env: BTreeMap::new(),
        };
        let spec = resolved_runtime_spec(&descriptors, "claude").unwrap();
        assert_eq!(spec.command, "sh");
        assert!(resolved_runtime_spec(&descriptors, "nope").is_none());
    }

    #[test]
    fn a_catalog_with_no_resolvable_launch_still_yields_the_primary() {
        let descriptors = catalog::compiled_in();
        let spec = resolved_runtime_spec(&descriptors, "codex").unwrap();
        assert_eq!(spec.command, "codex-acp");
    }
}
