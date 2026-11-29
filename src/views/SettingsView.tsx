//! Settings (#26, #19, #29): the knobs that already decide something, and
//! the devices this Mac has admitted.
//!
//! Three records parked a preference here before the pane existed — the stuck
//! backstop's threshold, a remembered permission scope, the cron interval —
//! and D-018 said plainly that naming #26 for it had been optimistic, since
//! nothing in that issue's scope created a place to put one. So the threshold
//! was an env var on the host process, which a bundled app gives nobody.
//!
//! Host knobs stay scoped to what the host actually decides. Appearance (#178)
//! is a renderer preference parked on this pane because Settings is where a
//! person looks — it never goes over the wire. Re-running first-run setup
//! (#208) is the same kind of renderer action: it re-enters the takeover
//! already seeded from Crew, and does not touch the host store. A remembered
//! permission scope still has no host support, and a pane offering a control
//! that decides nothing is worse than no pane.
//!
//! Minutes on screen, milliseconds on the wire. Nobody thinks about a
//! backstop in milliseconds, and the wire keeps them because that is what
//! every other duration on the protocol uses.
//!
//! Devices sit on a tab rather than a CODE row because pairing is a fact
//! about this Mac, not about a thread. Revoke is the answer to "my phone was
//! stolen"; burying it under Schedules made it look like a daily surface.
//!
//! Readability (JAB-010): three tabs, each a short stack of titled groups.
//! A group is a card of aligned rows — the label and one plain sentence on
//! the left, the control on the right — so the page scans as a list of
//! decisions rather than a wall of prose. Secondary copy is `--dim`, never
//! `--faint`: the lighter grey misses AA on the light theme's paper.
//!
//! Harnesses & defaults (JAB-021) is where each engine's New Chat starting
//! point lives: model, effort, permission mode — only the ones that harness
//! supports, from the host's catalog. Devices & remote (JAB-023) lists the
//! Tailscale machines the host can see, to opt in to New Chat's host picker.

import { useEffect, useId, useState, type ReactNode } from "react";

import { HarnessMark } from "../components/HarnessIcon";
import { targetAddress } from "../components/HostPicker";
import { MonitorIcon } from "../components/Icon";
import { Select } from "../components/Select";
import { PLAYFUL } from "../components/Greeting";
import {
  YOLO,
  defaultModelOptions,
  effortOptions,
  hasEffort,
  hasPermissionChoice,
  modelAvailable,
  saveHarnessDefaults,
  permissionOptions,
  retiredModel,
} from "../components/sessionControls";
import { Tabs, tabButtonId, type TabSpec } from "../components/Tabs";
import type {
  FoldPolicy,
  HarnessDefault,
  HostTarget,
  PairedDeviceView,
  SettingsSetParams,
  SettingsView as HostSettings,
  TailscaleState,
} from "../host";
import type { HarnessCard } from "../components/types";
import { type ThemePreference, useTheme } from "../theme";
import { DevicesView } from "./DevicesView";

type SettingsTab = "general" | "harnesses" | "remote";

const TABS: readonly TabSpec<SettingsTab>[] = [
  { id: "general", label: "General" },
  { id: "harnesses", label: "Harnesses & defaults" },
  { id: "remote", label: "Devices & remote" },
];

const SUBTITLES: Record<SettingsTab, string> = {
  general: "How JaBot looks, and what it does when you are not watching.",
  harnesses:
    "Which engines New Chat offers, and what each new session starts with.",
  remote:
    "Machines that can run your sessions, and devices paired with this Mac.",
};

/** Dark / Light / Match system. The stored value is the preference, not the
    resolved palette — "system" still has to mean something on the next launch. */
const APPEARANCES: ReadonlyArray<{
  id: ThemePreference;
  label: string;
  detail: string;
}> = [
  { id: "dark", label: "Dark", detail: "The shipped graphite palette" },
  { id: "light", label: "Light", detail: "A cream-paper reading surface" },
  {
    id: "system",
    label: "Match system",
    detail: "Follows this Mac's appearance and changes when the OS does",
  },
];

/** The two the fold path accepts, with what each actually does. The wording is
    the fold menu's, because they are the same choice — this one is just the
    answer a thread starts with. */
const POLICIES: ReadonlyArray<{
  id: FoldPolicy;
  label: string;
  detail: string;
}> = [
  {
    id: "default",
    label: "Disappear until done",
    detail:
      "Keeps working while it is folded. Comes back to the Inbox when it finishes, fails, or needs you.",
  },
  {
    id: "wait_for_inbox",
    label: "Wait for Inbox",
    detail:
      "Quieter: reads are allowed while you are away, never an execute or a delete.",
  },
];

/** What Settings needs from `useHostTargets`. */
export interface SettingsTargets {
  targets: readonly HostTarget[];
  tailscale: TailscaleState;
  refreshing?: boolean;
  reload?: () => void;
}

type Save = (patch: SettingsSetParams) => Promise<unknown>;
/** The pane's save, with an optional runner for a multi-step save. */
type Send = (
  patch: SettingsSetParams,
  run?: () => Promise<unknown>,
) => Promise<unknown>;

export function SettingsView({
  settings,
  harnesses = [],
  harnessCatalogLoaded = true,
  onRefreshHarnesses,
  error,
  onSave,
  hostTargets,
  onRunSetup,
  devices,
  devicesError,
  onReloadDevices,
  onRevokeDevice,
}: {
  /** `null` until the host answers — a preview build has no settings. */
  settings: HostSettings | null;
  harnesses?: readonly HarnessCard[];
  /** `false` while `harnesses` is the compiled-in stand-in. Defaults are held
      until the host's catalog lands: saving reconciles the map against it,
      and the stand-in has no custom harnesses to keep. */
  harnessCatalogLoaded?: boolean;
  /** Re-read `harness/list` and show it. A defaults save that the host
      refuses with `Unknown harness` — a custom harness deleted while this
      pane was open — refreshes through this and retries once. */
  onRefreshHarnesses?: () => Promise<readonly HarnessCard[]>;
  error?: string | null;
  onSave: Save;
  /** `host/targets` with every peer. Absent in a preview build. */
  hostTargets?: SettingsTargets;
  /** Re-enter the first-run takeover without wiping the stored profile. */
  onRunSetup?: () => void;
  /** `null` until the host answers. The console is always in a real list. */
  devices: readonly PairedDeviceView[] | null;
  devicesError: string | null;
  onReloadDevices: () => void;
  /** Rejects with the host's own sentence, which the row shows verbatim. */
  onRevokeDevice: (deviceId: string) => Promise<unknown>;
}) {
  const [tab, setTab] = useState<SettingsTab>("general");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  /** `run` replaces the plain save when a save needs more than one round
      trip — the harness defaults' refresh-and-retry. The status line is the
      same either way. */
  async function send(
    patch: SettingsSetParams,
    run: () => Promise<unknown> = () => onSave(patch),
  ) {
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    try {
      await run();
      setSaved(true);
    } catch (err) {
      // The host's own sentence. It refuses out-of-range values rather than
      // clamping them, so "must be between 1000 and 86400000" is the useful
      // thing to say — not "could not save".
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="view">
      <div className="page-scroll">
        <div className="page settings-page">
          <div className="page-top">
            <h1>Settings</h1>
            <p>{SUBTITLES[tab]}</p>
          </div>

          <div className="settings-tabs">
            <Tabs
              label="Settings section"
              panelId="settings-panel"
              tabs={TABS}
              value={tab}
              onChange={(next) => {
                setTab(next);
                setSaved(false);
                setSaveError(null);
              }}
            />
            {saving ? (
              <span className="settings-status" role="status">
                Saving…
              </span>
            ) : saved && !saveError ? (
              <span className="settings-status ok" role="status">
                Saved.
              </span>
            ) : null}
          </div>
          {saveError && (
            <p className="settings-error" role="alert">
              {saveError}
            </p>
          )}

          <div
            id="settings-panel"
            role="tabpanel"
            className="settings-panel"
            aria-labelledby={tabButtonId("settings-panel", tab)}
          >
            {error && (
              <div className="settings-error" role="alert">
                {error}
              </div>
            )}
            {tab === "general" && (
              <GeneralSettings
                settings={settings}
                error={error}
                saving={saving}
                send={send}
                onRunSetup={onRunSetup}
              />
            )}
            {tab === "harnesses" && (
              <HarnessSettings
                settings={settings}
                harnesses={harnesses}
                catalogLoaded={harnessCatalogLoaded}
                saving={saving}
                send={send}
                onSave={onSave}
                onRefresh={onRefreshHarnesses}
              />
            )}
            {tab === "remote" && (
              <>
                <RemoteSettings
                  settings={settings}
                  hostTargets={hostTargets}
                  saving={saving}
                  send={async (patch) => {
                    await send(patch);
                    hostTargets?.reload?.();
                  }}
                />
                <SettingsGroup
                  title="Paired devices"
                  description="Everything paired with this Mac. A device can answer permission prompts and read your Inbox — revoking one cuts it off immediately, including a connection it already has open."
                  bare
                >
                  <DevicesView
                    embedded
                    devices={devices}
                    error={devicesError}
                    onReload={onReloadDevices}
                    onRevoke={onRevokeDevice}
                  />
                </SettingsGroup>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Layout primitives ─────────────────────────────────────────────────── */

function SettingsGroup({
  title,
  description,
  children,
  bare = false,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  /** No card: the child brings its own surface (the devices list). */
  bare?: boolean;
}) {
  const id = useId();
  return (
    <section className="settings-group" aria-labelledby={id}>
      <header className="settings-group-head">
        <h2 id={id}>{title}</h2>
        {description && <p>{description}</p>}
      </header>
      {bare ? children : <div className="settings-card">{children}</div>}
    </section>
  );
}

function SettingRow({
  label,
  description,
  children,
  stack = false,
}: {
  label: string;
  description?: ReactNode;
  children: ReactNode;
  /** Control below the text, full width — for choices that carry a sentence. */
  stack?: boolean;
}) {
  const id = useId();
  return (
    <div className={stack ? "settings-row stack" : "settings-row"}>
      <div className="settings-row-text">
        <h3 className="settings-row-label" id={id}>
          {label}
        </h3>
        {description && <p className="settings-row-desc">{description}</p>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}

/** A radio drawn as a tile: label, consequence, and an optional preview. */
function ChoiceTile({
  name,
  checked,
  disabled,
  label,
  detail,
  preview,
  onChange,
}: {
  name: string;
  checked: boolean;
  disabled?: boolean;
  label: string;
  detail: string;
  preview?: ReactNode;
  onChange: () => void;
}) {
  return (
    <label className="choice-tile" data-checked={checked ? "true" : undefined}>
      <input
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
      />
      {preview}
      <span className="choice-tile-text">
        <span className="choice-tile-label">{label}</span>
        <small>{detail}</small>
      </span>
    </label>
  );
}

/* ── General ───────────────────────────────────────────────────────────── */

function GeneralSettings({
  settings,
  error,
  saving,
  send,
  onRunSetup,
}: {
  settings: HostSettings | null;
  error?: string | null;
  saving: boolean;
  send: Save;
  onRunSetup?: () => void;
}) {
  const [minutes, setMinutes] = useState("");
  const { preference, setPreference } = useTheme();

  // Seeded from the host, and re-seeded when it answers again: a save returns
  // the whole view, and the field has to show what was actually stored rather
  // than what was typed at it.
  useEffect(() => {
    if (settings)
      setMinutes(String(Math.round(settings.idleTimeoutMs / 60_000)));
  }, [settings]);

  const playful = settings?.playfulGreetings ?? true;

  return (
    <>
      <SettingsGroup
        title="Appearance"
        description="How JaBot looks on this Mac."
      >
        <SettingRow
          label="Theme"
          description="Dark is the default so an existing install does not flip on upgrade."
          stack
        >
          <div className="choice-grid three">
            {APPEARANCES.map((choice) => (
              <ChoiceTile
                key={choice.id}
                name="appearance"
                checked={preference === choice.id}
                label={choice.label}
                detail={choice.detail}
                preview={
                  <span
                    className="theme-swatch"
                    data-swatch={choice.id}
                    aria-hidden="true"
                  >
                    <span />
                    <span />
                  </span>
                }
                onChange={() => setPreference(choice.id)}
              />
            ))}
          </div>
        </SettingRow>
        {settings && (
          <SettingRow
            label="New chat greeting"
            description="The line above the New Chat composer. Quiet keeps it to a plain hello."
            stack
          >
            <div className="choice-grid two">
              <ChoiceTile
                name="greeting"
                checked={playful}
                disabled={saving}
                label="Playful"
                detail="A short line for the time of day that changes each visit"
                preview={
                  <span className="greeting-preview" aria-hidden="true">
                    <span className="greeting-preview-spark">✳</span>
                    {PLAYFUL.evening[0]}
                  </span>
                }
                onChange={() => void send({ playfulGreetings: true })}
              />
              <ChoiceTile
                name="greeting"
                checked={!playful}
                disabled={saving}
                label="Quiet"
                detail="Just “Good evening” — nothing that changes or asks for attention"
                preview={
                  <span className="greeting-preview" aria-hidden="true">
                    Good evening
                  </span>
                }
                onChange={() => void send({ playfulGreetings: false })}
              />
            </div>
          </SettingRow>
        )}
      </SettingsGroup>

      {!settings && !error && (
        <div className="page-empty">Asking the host…</div>
      )}

      {settings && (
        <SettingsGroup
          title="Threads"
          description="What a running thread does while you are looking elsewhere."
        >
          <SettingRow
            label="Go quiet after"
            description="How long a running thread can say nothing before it comes back to the Inbox as stuck. The thread keeps working and its process stays alive — this is a nudge, not a timeout."
          >
            <div className="setting-row">
              <input
                type="number"
                min={1}
                max={1440}
                aria-label="Go quiet after, in minutes"
                value={minutes}
                disabled={settings.idleTimeoutFromEnv}
                onChange={(event) => setMinutes(event.target.value)}
              />
              <span className="unit">minutes</span>
              <button
                type="button"
                className="btn"
                disabled={saving || settings.idleTimeoutFromEnv}
                onClick={() =>
                  void send({
                    idleTimeoutMs: Math.round(Number(minutes) * 60_000),
                  })
                }
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
            {/* Said out loud rather than silently ignored: a control that
                does nothing and does not say so is worse than a disabled
                one. Only a test or a developer is ever in this state. */}
            {settings.idleTimeoutFromEnv && (
              <p className="settings-row-desc" role="status">
                Set by <code>JABOT_IDLE_TIMEOUT_MS</code> on this host, which
                wins over anything saved here.
              </p>
            )}
          </SettingRow>
          <SettingRow
            label="New threads fold as"
            description="What a thread's fold policy starts as. Every thread can still be folded either way from its own menu."
            stack
          >
            <div className="choice-grid two">
              {POLICIES.map((policy) => (
                <ChoiceTile
                  key={policy.id}
                  name="fold-policy"
                  checked={settings.defaultFoldPolicy === policy.id}
                  disabled={saving}
                  label={policy.label}
                  detail={policy.detail}
                  onChange={() => void send({ defaultFoldPolicy: policy.id })}
                />
              ))}
            </div>
          </SettingRow>
        </SettingsGroup>
      )}

      {onRunSetup && (
        <SettingsGroup title="Setup">
          <SettingRow
            label="First-run setup"
            description="Walk through the same first-run flow again — your name, default engine, then Chief. Bots, threads, and host settings stay put unless you change them there. Escape or Skip setup returns you to the app."
          >
            <button type="button" className="btn" onClick={onRunSetup}>
              Run setup again
            </button>
          </SettingRow>
        </SettingsGroup>
      )}
    </>
  );
}

/* ── Harnesses & defaults ──────────────────────────────────────────────── */

function HarnessSettings({
  settings,
  harnesses,
  catalogLoaded,
  saving,
  send,
  onSave,
  onRefresh,
}: {
  settings: HostSettings | null;
  harnesses: readonly HarnessCard[];
  catalogLoaded: boolean;
  saving: boolean;
  send: Send;
  onSave: Save;
  onRefresh?: () => Promise<readonly HarnessCard[]>;
}) {
  const disabledIds = settings?.disabledHarnessIds ?? [];
  return (
    <SettingsGroup
      title="Harnesses"
      description="Turn an engine off to hide it from New Chat and the bot editor. Defaults are where each new session starts — changing them in New Chat affects only that session."
      bare
    >
      {!settings && <div className="page-empty">Asking the host…</div>}
      <div className="harness-settings">
        {harnesses.map((harness) => (
          <HarnessSettingsCard
            key={harness.id}
            harness={harness}
            enabled={!disabledIds.includes(harness.id)}
            saved={settings?.harnessDefaults?.[harness.id]}
            disabled={!settings || !catalogLoaded || saving}
            onToggle={(on) =>
              void send({
                disabledHarnessIds: on
                  ? disabledIds.filter((id) => id !== harness.id)
                  : [...disabledIds, harness.id],
              })
            }
            onDefault={(patch) =>
              void send({}, () =>
                saveHarnessDefaults({
                  current: settings?.harnessDefaults,
                  harnesses,
                  harnessId: harness.id,
                  patch,
                  save: onSave,
                  refresh: onRefresh,
                }),
              )
            }
          />
        ))}
      </div>
    </SettingsGroup>
  );
}

function HarnessSettingsCard({
  harness,
  enabled,
  saved,
  disabled,
  onToggle,
  onDefault,
}: {
  harness: HarnessCard;
  enabled: boolean;
  saved: HarnessDefault | undefined;
  disabled: boolean;
  onToggle: (on: boolean) => void;
  onDefault: (patch: HarnessDefault) => void;
}) {
  const titleId = useId();
  const showModel = harness.supportsModels === true;
  const showEffort = hasEffort(harness);
  const showPermission = hasPermissionChoice(harness);
  const retired = retiredModel(harness, saved);
  const model =
    saved?.model && modelAvailable(harness, saved.model) ? saved.model : "";
  const permission = saved?.permissionMode ?? "default";
  const notes = [harness.capabilityNotes, harness.capabilities?.notes].filter(
    Boolean,
  );

  return (
    <article
      className="harness-setting"
      aria-labelledby={titleId}
      data-enabled={enabled ? "true" : "false"}
    >
      <div className="harness-setting-head">
        <span
          className="harness-setting-mark"
          style={{ color: harness.accent }}
          aria-hidden="true"
        >
          <HarnessMark harnessId={harness.id} />
        </span>
        <div className="harness-setting-title">
          <div className="harness-setting-name">
            <h3 id={titleId}>{harness.label}</h3>
            {harness.available === false && (
              <span className="settings-badge warn">Not installed</span>
            )}
            {harness.available === true && (
              <span className="settings-badge ok">Ready</span>
            )}
          </div>
          <p>
            {harness.available === false
              ? (harness.installHint ?? "Not installed")
              : harness.blurb}
          </p>
          {notes.length > 0 && (
            <p className="harness-setting-notes">{notes.join(" ")}</p>
          )}
        </div>
        <label className="switch" title="Show in New Chat">
          <input
            type="checkbox"
            role="switch"
            aria-label={`Show ${harness.label} in New Chat`}
            checked={enabled}
            disabled={disabled}
            onChange={(event) => onToggle(event.target.checked)}
          />
          <span className="switch-track" aria-hidden="true" />
        </label>
      </div>

      {enabled && (showModel || showEffort || showPermission) && (
        <div className="harness-defaults">
          {showModel && (
            <div className="harness-field">
              <span className="harness-field-label">
                Default model
                {retired && (
                  <span className="settings-badge warn">Retired</span>
                )}
              </span>
              <Select
                aria-label={`Default model for ${harness.label}`}
                value={model}
                options={defaultModelOptions(harness, saved?.model)}
                disabled={disabled}
                onChange={(next) => onDefault({ model: next || undefined })}
              />
              {retired && (
                <p className="harness-field-note warn" role="status">
                  {retired} is no longer offered. New sessions use the harness
                  default until you pick another.
                </p>
              )}
            </div>
          )}
          {showEffort && (
            <div className="harness-field">
              <span className="harness-field-label">Default effort</span>
              <Select
                aria-label={`Default effort for ${harness.label}`}
                value={saved?.effort ?? ""}
                options={effortOptions(harness)}
                disabled={disabled}
                onChange={(next) => onDefault({ effort: next || undefined })}
              />
            </div>
          )}
          {showPermission && (
            <div className="harness-field">
              <span className="harness-field-label">Default permissions</span>
              <Select
                aria-label={`Default permission mode for ${harness.label}`}
                value={permission}
                options={permissionOptions(harness)}
                disabled={disabled}
                onChange={(next) =>
                  onDefault({
                    permissionMode: next === "default" ? undefined : next,
                  })
                }
              />
              {permission === YOLO && (
                <p className="harness-field-note warn">
                  Full access: sessions edit files and run commands without
                  asking. Keep it for sandboxes and code you can restore.
                </p>
              )}
            </div>
          )}
        </div>
      )}
      {enabled && !showModel && !showEffort && !showPermission && (
        <p className="harness-defaults-none">
          Model and permissions follow {harness.label}’s own configuration.
        </p>
      )}
    </article>
  );
}

/* ── Devices & remote ──────────────────────────────────────────────────── */

const TAILSCALE_COPY: Record<TailscaleState, string> = {
  checking: "Looking for your tailnet…",
  running: "Connected. Machines on your tailnet are listed below.",
  unavailable:
    "Not available. Install Tailscale and sign in to discover your other machines. Until then, sessions run on This Mac.",
};

function RemoteSettings({
  settings,
  hostTargets,
  saving,
  send,
}: {
  settings: HostSettings | null;
  hostTargets?: SettingsTargets;
  saving: boolean;
  send: Save;
}) {
  const state: TailscaleState = hostTargets?.tailscale ?? "unavailable";
  const peers = (hostTargets?.targets ?? []).filter((target) => !target.local);
  const opted = settings?.optedInHosts ?? [];
  const confirmed = settings?.confirmedHosts ?? [];

  return (
    <SettingsGroup
      title="Remote machines"
      description="Machines on your Tailscale network that could run sessions. Show the ones you want in New Chat’s host picker — each asks you to confirm it the first time you pick it."
    >
      <SettingRow label="Tailscale" description={TAILSCALE_COPY[state]}>
        <span className="settings-badge" data-state={state}>
          {state === "running"
            ? "Connected"
            : state === "checking"
              ? "Checking"
              : "Unavailable"}
        </span>
      </SettingRow>
      <div className="remote-row">
        <span className="remote-row-icon" aria-hidden="true">
          <MonitorIcon />
        </span>
        <div className="remote-row-text">
          <h3>This Mac</h3>
          <p>Always available, and the default for every new session.</p>
        </div>
        <span className="settings-badge ok">Default</span>
      </div>
      {peers.map((peer) => {
        const isOpted = opted.includes(peer.id);
        const isConfirmed = isOpted && confirmed.includes(peer.id);
        return (
          <div className="remote-row" key={peer.id}>
            <span className="remote-row-icon" aria-hidden="true">
              <span
                className="host-dot"
                data-online={peer.online ? "true" : "false"}
              />
            </span>
            <div className="remote-row-text">
              <h3>
                {peer.label}
                <span className="remote-row-state">
                  {peer.online ? "Online" : "Offline"}
                </span>
              </h3>
              <p>
                {targetAddress(peer) || "No tailnet address"}
                {isOpted && (
                  <>
                    {" · "}
                    {isConfirmed ? "Confirmed" : "Not confirmed yet"}
                  </>
                )}
              </p>
            </div>
            {isConfirmed && (
              <button
                type="button"
                className="btn subtle"
                aria-label={`Forget confirmation for ${peer.label}`}
                disabled={!settings || saving}
                onClick={() =>
                  void send({
                    confirmedHosts: confirmed.filter((id) => id !== peer.id),
                  })
                }
              >
                Forget
              </button>
            )}
            <label className="switch" title="Show in New Chat">
              <input
                type="checkbox"
                role="switch"
                aria-label={`Show ${peer.label} in New Chat`}
                checked={isOpted}
                disabled={!settings || saving}
                onChange={(event) =>
                  void send({
                    optedInHosts: event.target.checked
                      ? [...opted, peer.id]
                      : opted.filter((id) => id !== peer.id),
                  })
                }
              />
              <span className="switch-track" aria-hidden="true" />
            </label>
          </div>
        );
      })}
      {state === "running" && peers.length === 0 && (
        <p className="remote-empty">No other machines on this tailnet yet.</p>
      )}
      <p className="remote-footnote">
        Discovery only reads <code>tailscale status</code> on this Mac — it
        never dials a machine. Running a session on a remote machine is not
        available yet; confirmed machines show up in New Chat ahead of it.
      </p>
    </SettingsGroup>
  );
}
