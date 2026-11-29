/**
 * JAB-023: `useHostTargets`. One `host/targets` answer with every peer serves
 * Settings and New Chat; while the host's Tailscale probe is still running it
 * asks again rather than treating the half answer as final.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { HostClient, HostTarget, HostTargetsResult } from "../host";
import { useHostTargets } from "../views/targets";

const LOCAL: HostTarget = {
  id: "local",
  label: "This Mac",
  local: true,
  online: true,
  optedIn: true,
  confirmed: true,
  ips: [],
};
const STUDIO: HostTarget = {
  id: "node-studio",
  label: "studio",
  local: false,
  online: true,
  optedIn: false,
  confirmed: false,
  ips: ["100.64.0.7"],
};

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

function mount(answers: Array<HostTargetsResult | Error>) {
  const targets = vi.fn(async () => {
    const next = answers.length > 1 ? answers.shift()! : answers[0];
    if (next instanceof Error) throw next;
    return next;
  });
  const client = { targets } as unknown as HostClient;
  const hook = renderHook(() => useHostTargets(client));
  return { ...hook, targets };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("useHostTargets", () => {
  it("asks for every peer, and keeps asking while the probe runs", async () => {
    const { result, targets } = mount([
      { targets: [LOCAL], refreshing: true, tailscale: "checking" },
      { targets: [LOCAL, STUDIO], refreshing: false, tailscale: "running" },
    ]);
    await flush();
    expect(targets).toHaveBeenCalledWith({ all: true });
    expect(result.current.tailscale).toBe("checking");
    expect(result.current.targets).toEqual([LOCAL]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(result.current.targets).toEqual([LOCAL, STUDIO]);
    expect(result.current.tailscale).toBe("running");
    expect(result.current.refreshing).toBe(false);

    // Settled: no more polling.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(targets).toHaveBeenCalledTimes(2);
  });

  it("gives up polling after a bounded number of tries", async () => {
    const { targets } = mount([
      { targets: [LOCAL], refreshing: true, tailscale: "checking" },
    ]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(targets).toHaveBeenCalledTimes(13);
  });

  it("reads a host that predates the tailscale field", async () => {
    const { result } = mount([{ targets: [LOCAL], refreshing: false }]);
    await flush();
    expect(result.current.tailscale).toBe("running");
  });

  it("falls back to local-only when the host refuses", async () => {
    const { result } = mount([new Error("unknown method host/targets")]);
    await flush();
    expect(result.current.tailscale).toBe("unavailable");
    expect(result.current.error).toBe("unknown method host/targets");
    expect(result.current.targets).toEqual([]);
  });

  it("asks again on reload", async () => {
    const { result, targets } = mount([
      { targets: [LOCAL], refreshing: false, tailscale: "running" },
    ]);
    await flush();
    act(() => result.current.reload());
    await flush();
    expect(targets).toHaveBeenCalledTimes(2);
  });

  it("does nothing without a host", () => {
    const { result } = renderHook(() => useHostTargets(null));
    expect(result.current.targets).toEqual([]);
    expect(result.current.tailscale).toBe("checking");
  });
});
