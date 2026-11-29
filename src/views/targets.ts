//! Machines a session could run on, live from `host/targets` (JAB-023).
//!
//! Asked with `all: true` so one answer serves both surfaces: Settings lists
//! every peer to opt in or out, New Chat filters to the opted-in ones. The
//! host probes Tailscale in the background and says `refreshing` until that
//! probe lands, so the hook asks again a few times rather than showing a
//! half-finished list as the answer.

import { useCallback, useEffect, useRef, useState } from "react";

import type { HostClient, HostTarget, TailscaleState } from "../host";

export interface HostTargets {
  /** Empty until the host answers; This Mac is always first once it has. */
  targets: HostTarget[];
  tailscale: TailscaleState;
  refreshing: boolean;
  error: string | null;
  reload: () => void;
}

/** How often, and how many times, to ask again while the probe runs. */
const POLL_MS = 1_000;
const MAX_POLLS = 12;

export function useHostTargets(client: HostClient | null): HostTargets {
  const [targets, setTargets] = useState<HostTarget[]>([]);
  const [tailscale, setTailscale] = useState<TailscaleState>("checking");
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    let polls = 0;
    function ask() {
      // Guarded as a whole: a transport that predates `host/targets` leaves
      // the picker on This Mac rather than taking the render down.
      (async () => client!.targets({ all: true }))()
        .then((answer) => {
          if (cancelled) return;
          setTargets(answer.targets);
          setTailscale(
            answer.tailscale ?? (answer.refreshing ? "checking" : "running"),
          );
          setRefreshing(answer.refreshing);
          setError(null);
          if (answer.refreshing && polls < MAX_POLLS) {
            polls += 1;
            timer.current = setTimeout(ask, POLL_MS);
          }
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setRefreshing(false);
          setTailscale("unavailable");
          setError(err instanceof Error ? err.message : String(err));
        });
    }
    ask();
    return () => {
      cancelled = true;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [client, generation]);

  const reload = useCallback(() => setGeneration((value) => value + 1), []);

  return { targets, tailscale, refreshing, error, reload };
}
