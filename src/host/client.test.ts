import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();
const listenMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => listenMock(...args),
}));

import { connectHost, type HostTransport } from "./client";

beforeEach(() => {
  invokeMock.mockReset();
  listenMock.mockReset();
});

describe("connectHost", () => {
  it("unsubscribes the notification listener when hello() rejects across repeated reconnect attempts", async () => {
    const unsubscribe = vi.fn();
    listenMock.mockResolvedValue(unsubscribe);
    invokeMock.mockRejectedValue(new Error("host handshake failed"));

    await expect(connectHost()).rejects.toThrow("host handshake failed");
    await expect(connectHost()).rejects.toThrow("host handshake failed");

    expect(listenMock).toHaveBeenCalledTimes(2);
    expect(unsubscribe).toHaveBeenCalledTimes(2);
  });

  it("also closes transports with a close() hook when hello() rejects", async () => {
    const unsubscribe = vi.fn();
    const close = vi.fn();
    const transport: HostTransport = {
      subscribe: vi.fn(async () => unsubscribe),
      request: vi.fn(async () => {
        throw new Error("handshake timeout");
      }),
      close,
    };

    await expect(connectHost(transport)).rejects.toThrow("handshake timeout");
    await expect(connectHost(transport)).rejects.toThrow("handshake timeout");

    expect(transport.subscribe).toHaveBeenCalledTimes(2);
    expect(unsubscribe).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(2);
  });
});
