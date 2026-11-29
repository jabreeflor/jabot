//! `settings/get` and `settings/set` (#26).

use super::protocol::error::RpcError;
use super::protocol::methods::{SettingsSetParams, SettingsView};
use super::store::{KEY_DEFAULT_FOLD_POLICY, KEY_IDLE_TIMEOUT_MS};
use super::HostSession;

/// Set by the e2e suite on a spawned host, and by a developer. It wins over
/// the stored preference — see `LifecycleState::apply_stored`.
const IDLE_TIMEOUT_ENV: &str = "JABOT_IDLE_TIMEOUT_MS";

use super::harness::catalog::{effort_levels, permission_modes};
use super::protocol::methods::HarnessDefault;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Preferences {
    harness_defaults: BTreeMap<String, HarnessDefault>,
    playful_greetings: Option<bool>,
    opted_in_hosts: Vec<String>,
    confirmed_hosts: Vec<String>,
}

pub(crate) fn validate_controls(
    id: &str,
    effort: Option<&str>,
    mode: Option<&str>,
) -> Result<(), RpcError> {
    if effort.is_some_and(|e| !effort_levels(id).contains(&e)) {
        return Err(RpcError::InvalidParams(format!(
            "Unsupported effort for {id}"
        )));
    }
    if mode.is_some_and(|m| !permission_modes(id).contains(&m)) {
        return Err(RpcError::InvalidParams(format!(
            "Unsupported permissionMode for {id}"
        )));
    }
    Ok(())
}

impl HostSession {
    fn preferences(&self) -> Result<Preferences, RpcError> {
        self.store_or_err()?
            .get_setting("harness_preferences")
            .map_err(|e| RpcError::Internal(e.to_string()))?
            .map(|raw| serde_json::from_str(&raw).map_err(|e| RpcError::Internal(e.to_string())))
            .unwrap_or_else(|| Ok(Preferences::default()))
    }
    pub(crate) fn harness_default(&self, id: &str) -> Result<HarnessDefault, RpcError> {
        Ok(self
            .preferences()?
            .harness_defaults
            .remove(id)
            .unwrap_or_default())
    }
    pub(crate) fn forget_rejected_default(&self, id: &str, pin: &str) -> Result<(), RpcError> {
        let mut prefs = self.preferences()?;
        if let Some(default) = prefs.harness_defaults.get_mut(id) {
            if default.model.as_deref() == Some(pin) {
                default.model = None;
                let raw =
                    serde_json::to_string(&prefs).map_err(|e| RpcError::Internal(e.to_string()))?;
                self.store_or_err()?
                    .set_setting("harness_preferences", &raw)
                    .map_err(|e| RpcError::Internal(e.to_string()))?;
            }
        }
        if self.last_model_for(id).as_deref() == Some(pin) {
            self.persist_last_model(id, None);
        }
        Ok(())
    }
    /// Every preference, as it is actually in force.
    ///
    /// The idle timeout is read from the live `LifecycleState` rather than
    /// from the row, so a host running under the env var reports the number it
    /// is using. A pane that showed the stored ten minutes while the backstop
    /// fired at two hundred milliseconds would be describing a different
    /// program.
    pub fn settings_get(&mut self) -> Result<SettingsView, RpcError> {
        let store = self.store.as_ref().ok_or(RpcError::StoreUnavailable)?;
        let default_fold_policy = store
            .default_fold_policy()
            .map_err(|err| RpcError::Internal(err.to_string()))?;
        let disabled_harness_ids = store
            .get_setting("disabled_harness_ids")
            .map_err(|err| RpcError::Internal(err.to_string()))?
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();
        let prefs = self.preferences()?;
        Ok(SettingsView {
            harness_defaults: prefs.harness_defaults,
            playful_greetings: prefs.playful_greetings.unwrap_or(true),
            confirmed_hosts: prefs.confirmed_hosts,
            opted_in_hosts: prefs.opted_in_hosts,
            disabled_harness_ids,
            idle_timeout_ms: self.idle_timeout().as_millis() as u64,
            default_fold_policy,
            idle_timeout_from_env: std::env::var(IDLE_TIMEOUT_ENV).is_ok(),
        })
    }

    /// Write what changed, apply it, and answer with the whole view.
    ///
    /// Applying is the half that would be easy to forget: a stored timeout the
    /// running host has not picked up is a preference that takes effect on the
    /// next launch, which is not what pressing Save looks like it does.
    pub fn settings_set(&mut self, params: SettingsSetParams) -> Result<SettingsView, RpcError> {
        params.validate()?;
        let mut writes = Vec::new();
        if params.harness_defaults.is_some()
            || params.playful_greetings.is_some()
            || params.opted_in_hosts.is_some()
            || params.confirmed_hosts.is_some()
        {
            let mut prefs = self.preferences()?;
            if let Some(defaults) = params.harness_defaults {
                let (descriptors, _) = self.harness_catalog_with_issues();
                for (id, values) in &defaults {
                    let descriptor = descriptors
                        .iter()
                        .find(|d| &d.id == id)
                        .ok_or_else(|| RpcError::InvalidParams(format!("Unknown harness {id}")))?;
                    validate_controls(
                        id,
                        values.effort.as_deref(),
                        values.permission_mode.as_deref(),
                    )?;
                    if let Some(model) = &values.model {
                        let models = self
                            .cached_advertised_models(id)
                            .or_else(|| super::harness::catalog::fallback_models(id));
                        if !descriptor.supports_models
                            || model.trim().is_empty()
                            || models.is_some_and(|ids| !ids.contains(model))
                        {
                            return Err(RpcError::InvalidParams(format!(
                                "Unavailable model for {id}: {model}"
                            )));
                        }
                    }
                }
                prefs.harness_defaults = defaults;
            }
            if let Some(value) = params.playful_greetings {
                prefs.playful_greetings = Some(value);
            }
            if let Some(ids) = params.opted_in_hosts {
                prefs.confirmed_hosts.retain(|id| ids.contains(id));
                prefs.opted_in_hosts = ids;
            }
            if let Some(ids) = params.confirmed_hosts {
                if ids.iter().any(|id| !prefs.opted_in_hosts.contains(id)) {
                    return Err(RpcError::InvalidParams(
                        "Confirm only opted-in hosts".into(),
                    ));
                }
                prefs.confirmed_hosts = ids;
            }
            writes.push((
                "harness_preferences",
                serde_json::to_string(&prefs).map_err(|e| RpcError::Internal(e.to_string()))?,
            ));
        }
        if let Some(ids) = params.disabled_harness_ids {
            writes.push((
                "disabled_harness_ids",
                serde_json::to_string(&ids).map_err(|e| RpcError::Internal(e.to_string()))?,
            ));
        }
        if let Some(ms) = params.idle_timeout_ms {
            writes.push((KEY_IDLE_TIMEOUT_MS, ms.to_string()));
        }
        if let Some(policy) = params.default_fold_policy {
            writes.push((KEY_DEFAULT_FOLD_POLICY, policy));
        }
        self.store_or_err()?
            .set_settings(&writes)
            .map_err(|e| RpcError::Internal(e.to_string()))?;
        // Not while the env var is in force: it wins, and a Save that silently
        // overrode a test's own threshold would be the surprise.
        if let Some(ms) = params.idle_timeout_ms {
            if std::env::var(IDLE_TIMEOUT_ENV).is_err() {
                self.set_idle_timeout(std::time::Duration::from_millis(ms));
            }
        }
        self.settings_get()
    }
}
