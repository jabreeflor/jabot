//! Where a session runs.
//!
//! `HostPicker` is the monitor icon in the chat header. `HostTargetPicker` is
//! New Chat's "This Mac" chip (JAB-023): This Mac first and always the
//! default, then the Tailscale machines the user opted into in Settings, each
//! with an online dot and its tailnet name. Discovery never dials a peer —
//! the host reads `tailscale status` and nothing else (docs/remote-routing.md).
//!
//! A machine is never used on the strength of being discovered. The first
//! pick of an unconfirmed one shows `HostConfirm`, which names the machine by
//! hostname, MagicDNS name and IP so the user approves the exact node, and
//! only then stores it in `confirmedHosts`.

import { useState } from "react";

import type { HostTarget as DiscoveredTarget } from "../host";
import { MonitorIcon } from "./Icon";
import { Select, type SelectOption } from "./Select";
import type { HostTarget } from "./types";

export function HostPicker({
  host,
  onPick,
}: {
  host: HostTarget;
  onPick?: (hostId: string) => void;
}) {
  return (
    <button
      type="button"
      className="host-picker"
      aria-label={`Host: ${host.name}`}
      title={host.reachable ? host.name : `${host.name} — unreachable`}
      onClick={() => onPick?.(host.hostId)}
    >
      <MonitorIcon />
      {!host.reachable && <span className="host-error">offline</span>}
    </button>
  );
}

export const LOCAL_TARGET = "local";

/** "studio.tailnet.ts.net · 100.64.0.1" — the facts that identify a node. */
export function targetAddress(target: DiscoveredTarget): string {
  return [target.dns, target.ips[0]].filter(Boolean).join(" · ");
}

function targetDetail(target: DiscoveredTarget): string {
  if (target.local) return "Runs on this machine";
  const facts = [targetAddress(target)];
  if (!target.online) facts.push("Offline");
  else if (!target.confirmed) facts.push("Confirm before first use");
  return facts.filter(Boolean).join(" · ");
}

export function HostTargetPicker({
  targets,
  value,
  onChange,
  localName,
  localReachable,
  disabled = false,
}: {
  /** From `host/targets`: This Mac plus opted-in peers. May be empty before
      the host answers, in which case This Mac stands alone. */
  targets: readonly DiscoveredTarget[];
  value: string;
  onChange: (id: string) => void;
  /** This Mac's own name from `host/hello`, e.g. the machine's hostname. */
  localName: string;
  localReachable: boolean;
  disabled?: boolean;
}) {
  const local: DiscoveredTarget = {
    id: LOCAL_TARGET,
    label: localName,
    local: true,
    online: localReachable,
    optedIn: true,
    confirmed: true,
    ips: [],
  };
  const rows = [
    local,
    ...targets.filter((target) => !target.local && target.optedIn),
  ];
  const options: SelectOption[] = rows.map((target) => ({
    value: target.id,
    label: target.label,
    icon: target.local ? (
      <MonitorIcon />
    ) : (
      <span
        className="host-dot"
        data-online={target.online ? "true" : "false"}
        aria-hidden="true"
      />
    ),
    detail: targetDetail(target),
  }));
  const selected = rows.find((row) => row.id === value) ?? local;
  const state = selected.online ? "" : " (offline)";
  return (
    <span
      className="host-target-picker"
      data-offline={selected.online ? undefined : "true"}
    >
      <Select
        variant="chip"
        aria-label={`Host: ${selected.label}${state}`}
        value={selected.id}
        options={options}
        onChange={onChange}
        disabled={disabled}
      />
    </span>
  );
}

/**
 * The guard in front of a machine's first use. Inline rather than a modal:
 * it is a fact about the draft on screen, and the composer stays usable.
 */
export function HostConfirm({
  target,
  localName = "This Mac",
  onConfirm,
  onCancel,
}: {
  target: DiscoveredTarget;
  localName?: string;
  /** Stores the id in `confirmedHosts`. Rejects with the host's sentence. */
  onConfirm: () => Promise<unknown>;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingId = `host-confirm-${target.id}`;
  return (
    <section className="host-confirm" aria-labelledby={headingId}>
      <div className="host-confirm-head">
        <span
          className="host-dot"
          data-online={target.online ? "true" : "false"}
          aria-hidden="true"
        />
        <h2 id={headingId}>Use {target.label} for sessions?</h2>
      </div>
      <p>
        Check this is the machine you expect. JaBot will only route to machines
        you confirm, and asks again if the node is replaced.
      </p>
      <dl className="host-confirm-facts">
        <div>
          <dt>Hostname</dt>
          <dd>{target.label}</dd>
        </div>
        {target.dns && (
          <div>
            <dt>MagicDNS</dt>
            <dd>{target.dns}</dd>
          </div>
        )}
        {target.ips.length > 0 && (
          <div>
            <dt>Tailnet IP</dt>
            <dd>{target.ips.join(", ")}</dd>
          </div>
        )}
        <div>
          <dt>Status</dt>
          <dd>{target.online ? "Online" : "Offline"}</dd>
        </div>
      </dl>
      {error && (
        <p className="host-confirm-error" role="alert">
          {error}
        </p>
      )}
      <div className="host-confirm-actions">
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError(null);
            onConfirm()
              .catch((err: unknown) =>
                setError(err instanceof Error ? err.message : String(err)),
              )
              .finally(() => setBusy(false));
          }}
        >
          {busy ? "Confirming…" : `Confirm ${target.label}`}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Use {localName}
        </button>
      </div>
    </section>
  );
}
