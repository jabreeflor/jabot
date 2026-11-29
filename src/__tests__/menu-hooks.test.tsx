/**
 * The state behind the thread and bot menus: `useCrew` pins and read sweeps,
 * `useFolders` rename and drop, `useInbox` per-thread reads, and the mock
 * host's matching reducer actions (JAB-002..008).
 *
 * Hooks are driven with stub `HostClient`s. Any call after the first load
 * hangs on purpose: a reload would otherwise overwrite the optimistic state
 * these tests are looking at with the stub's unchanging answer.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { Bot, FolderWithThreads } from "../components/types";
import type {
  BotView,
  CrewListResult,
  FolderListResult,
  HostClient,
  InboxListResult,
} from "../host";
import { applyPins, botRow, useCrew } from "../views/crew";
import { patchThread, removeThread, useFolders } from "../views/folders";
import { useInbox } from "../views/inbox";
import {
  initialMockState,
  mockHostReducer,
  type MockState,
} from "../views/mock-host";

const NEVER = new Promise<never>(() => undefined);

/** First call answers, every later one never does. */
function once<T>(answer: T) {
  return vi.fn().mockResolvedValueOnce(answer).mockReturnValue(NEVER);
}

function botView(id: string, overrides: Partial<BotView> = {}): BotView {
  return {
    botId: id,
    name: id,
    color: "b-orange",
    instructions: "",
    tools: [],
    harnessId: "claude",
    isChief: false,
    sortOrder: 0,
    unread: 0,
    createdAt: "2026-08-20T10:00:00Z",
    updatedAt: "2026-08-20T10:00:00Z",
    ...overrides,
  };
}

describe("botRow", () => {
  it("carries the unread thread count and pin slot from the host", () => {
    // Three cards on two threads: the menu counts threads (JAB-007).
    const row = botRow(
      botView("a", { unread: 3, unreadThreads: 2, pinnedOrder: 2 }),
    );
    expect(row).toMatchObject({ unread: true, unreadCount: 2, pinnedOrder: 2 });
  });

  it("reads zero, missing and absent fields as read and unpinned", () => {
    expect(botRow(botView("a"))).toMatchObject({
      unread: false,
      unreadCount: 0,
      pinnedOrder: null,
    });
    // An older host does not send `unread` at all.
    const old = botRow({ ...botView("a"), unread: undefined } as never);
    expect(old).toMatchObject({ unread: false, unreadCount: 0 });
    expect(botRow(botView("a", { pinnedOrder: 0 })).pinnedOrder).toBe(0);
  });
});

describe("applyPins", () => {
  it("writes the host's slots and clears pins it no longer names", () => {
    const bots = [
      botView("a", { pinnedOrder: 0 }),
      botView("b"),
      botView("c", { pinnedOrder: 1 }),
    ];
    const next = applyPins(bots, ["b", "a"]);
    expect(next.map((bot) => bot.pinnedOrder)).toEqual([1, 0, undefined]);
  });

  it("leaves an already-unpinned, unnamed bot untouched", () => {
    const loose = botView("x");
    expect(applyPins([loose], [])[0]).toBe(loose);
  });
});

describe("useCrew pins and reads", () => {
  const LIST: CrewListResult = {
    bots: [
      botView("chief", { isChief: true }),
      botView("writer", { unread: 2, pinnedOrder: 0 }),
      botView("scribe", { unread: 1 }),
    ],
    templates: [],
    hostTools: [],
  };

  function stub(overrides: Partial<Record<keyof HostClient, unknown>> = {}) {
    return {
      listCrew: once(LIST),
      listTools: vi.fn(async () => ({ tools: [] })),
      listHarnesses: vi.fn(async () => ({ harnesses: [] })),
      pinBot: vi.fn(async () => ({ pinned: ["scribe", "writer"] })),
      replacePinnedBot: vi.fn(async () => ({ pinned: ["scribe"] })),
      markBotRead: vi.fn(async () => ({ updated: 1, unread: 0 })),
      ...overrides,
    };
  }

  async function loaded(client: ReturnType<typeof stub>) {
    const hook = renderHook(() => useCrew(client as unknown as HostClient));
    await waitFor(() => expect(hook.result.current.bots).not.toBeNull());
    return hook;
  }

  const slots = (bots: Bot[] | null) =>
    Object.fromEntries((bots ?? []).map((b) => [b.id, b.pinnedOrder]));

  it("pin sends the request and redraws the slots before the re-list", async () => {
    const client = stub();
    const { result } = await loaded(client);
    await act(() => result.current.pin("scribe", true));
    expect(client.pinBot).toHaveBeenCalledWith({
      botId: "scribe",
      pinned: true,
    });
    expect(slots(result.current.bots)).toEqual({
      chief: null,
      writer: 1,
      scribe: 0,
    });
    // Confirmed by a re-list.
    expect(client.listCrew).toHaveBeenCalledTimes(2);
  });

  it("replacePin swaps the slot from the host's answer", async () => {
    const client = stub();
    const { result } = await loaded(client);
    await act(() => result.current.replacePin("writer", "scribe"));
    expect(client.replacePinnedBot).toHaveBeenCalledWith({
      botId: "writer",
      withBotId: "scribe",
    });
    expect(slots(result.current.bots)).toEqual({
      chief: null,
      writer: null,
      scribe: 0,
    });
    expect(client.listCrew).toHaveBeenCalledTimes(2);
  });

  it("markRead clears that bot's dot and count only", async () => {
    const client = stub();
    const { result } = await loaded(client);
    await act(() => result.current.markRead("writer"));
    expect(client.markBotRead).toHaveBeenCalledWith({ botId: "writer" });
    const byId = Object.fromEntries(
      (result.current.bots ?? []).map((b) => [b.id, b]),
    );
    expect(byId.writer).toMatchObject({ unread: false, unreadCount: 0 });
    expect(byId.scribe).toMatchObject({ unread: true, unreadCount: 1 });
    expect(client.listCrew).toHaveBeenCalledTimes(2);
  });

  it("markRead passes trimmed notification ids and drops blanks", async () => {
    const client = stub();
    const { result } = await loaded(client);
    await act(() => result.current.markRead("writer", [" n1 ", "", "  "]));
    expect(client.markBotRead).toHaveBeenCalledWith({
      botId: "writer",
      notificationIds: ["n1"],
    });
    await act(() => result.current.markRead("writer", ["  "]));
    expect(client.markBotRead).toHaveBeenLastCalledWith({ botId: "writer" });
  });

  it("surfaces a host refusal and leaves the rows alone", async () => {
    const client = stub({
      pinBot: vi.fn(async () => {
        throw new Error("Chief cannot be pinned.");
      }),
    });
    const { result } = await loaded(client);
    await expect(act(() => result.current.pin("chief", true))).rejects.toThrow(
      "Chief cannot be pinned.",
    );
    expect(slots(result.current.bots).writer).toBe(0);
  });

  it("does not invent a crew when the answer has not arrived", async () => {
    const client = stub({ listCrew: vi.fn(() => NEVER) });
    const { result } = renderHook(() =>
      useCrew(client as unknown as HostClient),
    );
    await act(() => result.current.pin("writer", true));
    await act(() => result.current.replacePin("writer", "scribe"));
    await act(() => result.current.markRead("writer"));
    expect(result.current.bots).toBeNull();
  });

  it("throws without a host connection", async () => {
    const { result } = renderHook(() => useCrew(null));
    await expect(result.current.pin("a", true)).rejects.toThrow(
      "No host connection.",
    );
    await expect(result.current.replacePin("a", "b")).rejects.toThrow(
      "No host connection.",
    );
    await expect(result.current.markRead("a")).rejects.toThrow(
      "No host connection.",
    );
  });
});

function folders(): FolderWithThreads[] {
  const thread = (id: string, title: string) => ({
    id,
    folderId: "f1",
    botId: null,
    harnessId: "claude",
    title,
    state: "active" as const,
    foldPolicy: "default" as const,
    runState: null,
  });
  return [
    {
      id: "f1",
      name: "one",
      path: "/one",
      threads: [thread("t1", "First"), thread("t2", "Second")],
    },
    {
      id: "f2",
      name: "two",
      path: "/two",
      threads: [{ ...thread("t3", "Third"), folderId: "f2" }],
    },
  ];
}

describe("patchThread / removeThread", () => {
  it("pass a missing list straight through", () => {
    expect(patchThread(null, "t1", { title: "x" })).toBeNull();
    expect(removeThread(null, "t1")).toBeNull();
  });

  it("patch one thread and leave the rest, and other folders, as they were", () => {
    const rows = folders();
    const next = patchThread(rows, "t2", { title: "Renamed" }) ?? [];
    expect(next[0].threads.map((t) => t.title)).toEqual(["First", "Renamed"]);
    expect(next[0].threads[0]).toBe(rows[0].threads[0]);
    expect(next[1]).toBe(rows[1]);
  });

  it("do nothing for an unknown thread", () => {
    const rows = folders();
    expect(patchThread(rows, "nope", { title: "x" })).toEqual(rows);
    expect(removeThread(rows, "nope")).toEqual(rows);
  });

  it("remove one thread only", () => {
    const rows = folders();
    const next = removeThread(rows, "t1") ?? [];
    expect(next[0].threads.map((t) => t.id)).toEqual(["t2"]);
    expect(next[1]).toBe(rows[1]);
  });
});

describe("useFolders rename and dropThread", () => {
  const LIST = {
    folders: [
      {
        folderId: "f1",
        name: "one",
        path: "/one",
        isGit: false,
        filesToCopy: [],
        sortOrder: 0,
        threads: [
          {
            threadId: "t1",
            folderId: "f1",
            harnessId: "claude",
            title: "First",
            state: "active",
            foldPolicy: "default",
          },
          {
            threadId: "t2",
            folderId: "f1",
            harnessId: "claude",
            title: "Second",
            state: "active",
            foldPolicy: "default",
          },
        ],
      },
    ],
  } as unknown as FolderListResult;

  async function loaded(renameThread = vi.fn()) {
    const client = {
      listFolders: once(LIST),
      renameThread,
    } as unknown as HostClient;
    const hook = renderHook(() => useFolders(client));
    await waitFor(() => expect(hook.result.current.folders).not.toBeNull());
    return { ...hook, client };
  }

  const titles = (rows: FolderWithThreads[] | null) =>
    rows?.[0].threads.map((t) => t.title);

  it("renames through the host and takes the stored spelling", async () => {
    const renameThread = vi.fn(async () => ({ title: "Tidy" }));
    const { result, client } = await loaded(renameThread);
    let stored = "";
    await act(async () => {
      stored = await result.current.rename("t1", "  Tidy ");
    });
    expect(stored).toBe("Tidy");
    expect(renameThread).toHaveBeenCalledWith({
      threadId: "t1",
      title: "  Tidy ",
    });
    expect(titles(result.current.folders)).toEqual(["Tidy", "Second"]);
    expect(client.listFolders).toHaveBeenCalledTimes(2);
  });

  it("throws the host's refusal and keeps the old title", async () => {
    const renameThread = vi.fn(async () => {
      throw new Error("Too long.");
    });
    const { result } = await loaded(renameThread);
    await expect(act(() => result.current.rename("t1", "x"))).rejects.toThrow(
      "Too long.",
    );
    expect(titles(result.current.folders)).toEqual(["First", "Second"]);
  });

  it("drops one thread at once, ahead of the re-list", async () => {
    const { result } = await loaded();
    act(() => {
      result.current.dropThread("t1");
    });
    expect(titles(result.current.folders)).toEqual(["Second"]);
  });

  it("rename throws without a host connection", async () => {
    const { result } = renderHook(() => useFolders(null));
    await expect(result.current.rename("t1", "x")).rejects.toThrow(
      "No host connection.",
    );
    // Dropping from a list that has not loaded is harmless.
    act(() => {
      result.current.dropThread("t1");
    });
    expect(result.current.folders).toBeNull();
  });
});

describe("useInbox thread reads", () => {
  const INBOX: InboxListResult = {
    events: [
      {
        id: "ev-a",
        threadId: "t-a",
        threadTitle: "A",
        threadState: "resurfaced",
        kind: "done",
        title: "A finished",
        summary: "",
        createdAt: "2026-08-20T13:52:00Z",
      },
      {
        id: "ev-b",
        threadId: "t-b",
        threadTitle: "B",
        threadState: "resurfaced",
        kind: "done",
        title: "B finished",
        summary: "",
        createdAt: "2026-08-20T13:50:00Z",
      },
    ],
    sleeping: [
      {
        threadId: "t-z",
        title: "Asleep",
        foldPolicy: "wait_for_inbox",
        foldedAt: "2026-08-20T12:00:00Z",
        acpState: "running",
      },
    ],
    unread: 2,
  };

  function stub(overrides: Record<string, unknown> = {}) {
    return {
      inbox: once(INBOX),
      pendingPermissions: vi.fn(async () => ({ requests: [] })),
      markThreadRead: vi.fn(async () => ({ updated: 1, unread: 0 })),
      ...overrides,
    };
  }

  async function loaded(client: Record<string, unknown>) {
    const hook = renderHook(() => useInbox(client as unknown as HostClient));
    await waitFor(() => expect(hook.result.current.cards).not.toBeNull());
    return hook;
  }

  const readAt = (
    cards: ReturnType<typeof useInbox>["cards"],
    threadId: string,
  ) => cards?.find((card) => card.threadId === threadId)?.readAt;

  it("marks every card on the thread read, and no other", async () => {
    const client = stub();
    const { result } = await loaded(client);
    let ok = false;
    await act(async () => {
      ok = await result.current.markThreadRead("t-a");
    });
    expect(ok).toBe(true);
    expect(client.markThreadRead).toHaveBeenCalledWith({ threadId: "t-a" });
    expect(readAt(result.current.cards, "t-a")).toEqual(expect.any(String));
    expect(readAt(result.current.cards, "t-b")).toBeNull();
    expect(result.current.error).toBeNull();
    expect(client.inbox).toHaveBeenCalledTimes(2);
  });

  it("also clears the named bell rows, trimmed, and remembers their ids", async () => {
    const client = stub();
    const { result } = await loaded(client);
    await act(async () => {
      await result.current.markThreadRead("t-a", [" pr:pr-7 ", " "]);
    });
    expect(client.markThreadRead).toHaveBeenCalledWith({
      threadId: "t-a",
      notificationIds: ["pr:pr-7"],
    });
    expect(result.current.readIds.has("pr:pr-7")).toBe(true);
  });

  it("never draws another thread's card read, even when it is named (JAB-002)", async () => {
    const client = stub();
    const { result } = await loaded(client);
    await act(async () => {
      await result.current.markThreadRead("t-a", ["ev-b"]);
    });
    // The host refuses it; the redraw does not pretend otherwise.
    expect(readAt(result.current.cards, "t-b")).toBeNull();
    expect(result.current.readIds.has("ev-b")).toBe(false);
  });

  it("leaves a sleeping card unread even when its thread is named", async () => {
    const client = stub();
    const { result } = await loaded(client);
    await act(async () => {
      await result.current.markThreadRead("t-z");
    });
    expect(readAt(result.current.cards, "t-z")).toBeNull();
  });

  it("does not re-stamp a card that was already read", async () => {
    const client = stub();
    const { result } = await loaded(client);
    await act(async () => {
      await result.current.markThreadRead("t-a");
    });
    const first = readAt(result.current.cards, "t-a");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await act(async () => {
      await result.current.markThreadRead("t-a");
    });
    expect(readAt(result.current.cards, "t-a")).toBe(first);
  });

  it("returns false with the host's reason on a refusal", async () => {
    const client = stub({
      markThreadRead: vi.fn(async () => {
        throw new Error("No such thread.");
      }),
    });
    const { result } = await loaded(client);
    let ok = true;
    await act(async () => {
      ok = await result.current.markThreadRead("t-a");
    });
    expect(ok).toBe(false);
    expect(result.current.error).toBe("No such thread.");
    expect(readAt(result.current.cards, "t-a")).toBeNull();
  });

  it("returns false when the host cannot do it, or there is no host", async () => {
    const client = stub({ markThreadRead: undefined });
    const { result } = await loaded(client);
    let ok = true;
    await act(async () => {
      ok = await result.current.markThreadRead("t-a");
    });
    expect(ok).toBe(false);
    expect(result.current.error).toBe(
      "Host connection unavailable — could not save read state.",
    );

    const none = renderHook(() => useInbox(null));
    await act(async () => {
      ok = await none.result.current.markThreadRead("t-a");
    });
    expect(ok).toBe(false);
    expect(none.result.current.error).toMatch(/Host connection unavailable/);
  });

  it("noteRead draws the ids read now and re-lists", async () => {
    const client = stub();
    const { result } = await loaded(client);
    act(() => result.current.noteRead(["ev-a", "  "]));
    expect(readAt(result.current.cards, "t-a")).toEqual(expect.any(String));
    expect(readAt(result.current.cards, "t-b")).toBeNull();
    expect(result.current.readIds.has("ev-a")).toBe(true);
    expect(client.inbox).toHaveBeenCalledTimes(2);
  });

  it("noteRead with nothing real to mark only re-lists", async () => {
    const client = stub();
    const { result } = await loaded(client);
    act(() => result.current.noteRead(["", "  "]));
    expect(readAt(result.current.cards, "t-a")).toBeNull();
    expect(client.inbox).toHaveBeenCalledTimes(2);
  });

  it("noteRead before the first answer is harmless", () => {
    const client = stub({ inbox: vi.fn(() => NEVER) });
    const { result } = renderHook(() =>
      useInbox(client as unknown as HostClient),
    );
    act(() => result.current.noteRead(["ev-a"]));
    expect(result.current.cards).toBeNull();
  });
});

describe("mock host reducer: menu actions", () => {
  function bot(id: string, overrides: Partial<Bot> = {}): Bot {
    return {
      id,
      name: id,
      color: "b-orange",
      instructions: "",
      tools: [],
      harnessId: "claude",
      isChief: false,
      pinnedOrder: null,
      ...overrides,
    };
  }

  /** Chief plus A, B (pinned 0, 1) and C, D (unpinned). */
  function crew(): MockState {
    return {
      ...initialMockState(),
      bots: [
        bot("chief", { isChief: true }),
        bot("a", { pinnedOrder: 0 }),
        bot("b", { pinnedOrder: 1, unread: true, unreadCount: 4 }),
        bot("c", { unread: true, unreadCount: 2 }),
        bot("d"),
      ],
    };
  }

  const pins = (state: MockState) =>
    Object.fromEntries(state.bots.map((b) => [b.id, b.pinnedOrder]));

  describe("renameThread", () => {
    it("trims the title and touches only that thread", () => {
      const state = initialMockState();
      const [first, second] = state.threads;
      const next = mockHostReducer(state, {
        type: "renameThread",
        threadId: first.id,
        title: "  Fresh name ",
      });
      expect(next.threads[0].title).toBe("Fresh name");
      expect(next.threads[1]).toBe(second);
    });

    it("refuses an empty title, and ignores an unknown thread", () => {
      const state = initialMockState();
      expect(
        mockHostReducer(state, {
          type: "renameThread",
          threadId: state.threads[0].id,
          title: "   ",
        }),
      ).toBe(state);
      const next = mockHostReducer(state, {
        type: "renameThread",
        threadId: "nope",
        title: "x",
      });
      expect(next.threads.map((t) => t.title)).toEqual(
        state.threads.map((t) => t.title),
      );
    });
  });

  describe("pinBot", () => {
    it("appends a newly pinned bot to the last slot", () => {
      const next = mockHostReducer(crew(), {
        type: "pinBot",
        botId: "c",
        pinned: true,
      });
      expect(pins(next)).toEqual({
        chief: null,
        a: 0,
        b: 1,
        c: 2,
        d: null,
      });
    });

    it("keeps the slot of a bot that is already pinned", () => {
      const next = mockHostReducer(crew(), {
        type: "pinBot",
        botId: "a",
        pinned: true,
      });
      expect(pins(next)).toMatchObject({ a: 0, b: 1 });
    });

    it("unpins and closes the gap", () => {
      const next = mockHostReducer(crew(), {
        type: "pinBot",
        botId: "a",
        pinned: false,
      });
      expect(pins(next)).toMatchObject({ a: null, b: 0 });
    });

    it("unpinning an unpinned bot changes nothing", () => {
      const next = mockHostReducer(crew(), {
        type: "pinBot",
        botId: "d",
        pinned: false,
      });
      expect(pins(next)).toMatchObject({ a: 0, b: 1, d: null });
    });

    it("never pins Chief or an unknown bot", () => {
      const state = crew();
      expect(
        mockHostReducer(state, {
          type: "pinBot",
          botId: "chief",
          pinned: true,
        }),
      ).toBe(state);
      expect(
        mockHostReducer(state, {
          type: "pinBot",
          botId: "ghost",
          pinned: true,
        }),
      ).toBe(state);
    });
  });

  describe("replacePinnedBot", () => {
    const replace = (state: MockState, botId: string, withBotId: string) =>
      mockHostReducer(state, { type: "replacePinnedBot", botId, withBotId });

    it("gives the slot to an unpinned bot and unpins the old one", () => {
      expect(pins(replace(crew(), "a", "c"))).toMatchObject({
        a: null,
        b: 1,
        c: 0,
      });
    });

    it("trades places with another pinned bot", () => {
      expect(pins(replace(crew(), "a", "b"))).toMatchObject({ a: 1, b: 0 });
    });

    it("does nothing for an unpinned bot, a missing or Chief replacement, or itself", () => {
      const state = crew();
      expect(replace(state, "d", "c")).toBe(state);
      expect(replace(state, "a", "ghost")).toBe(state);
      expect(replace(state, "a", "chief")).toBe(state);
      expect(replace(state, "a", "a")).toBe(state);
    });
  });

  describe("markBotRead", () => {
    it("clears that bot's dot and count only", () => {
      const next = mockHostReducer(crew(), { type: "markBotRead", botId: "b" });
      const byId = Object.fromEntries(next.bots.map((b) => [b.id, b]));
      expect(byId.b).toMatchObject({ unread: false, unreadCount: 0 });
      expect(byId.c).toMatchObject({ unread: true, unreadCount: 2 });
    });
  });

  describe("removeBot", () => {
    it("closes the pin slot the removed bot leaves behind", () => {
      const state = {
        ...crew(),
        bots: crew().bots.map((b) =>
          b.id === "c" ? { ...b, pinnedOrder: 2 } : b,
        ),
      };
      const next = mockHostReducer(state, { type: "removeBot", botId: "b" });
      expect(next.bots.map((b) => b.id)).not.toContain("b");
      expect(pins(next)).toMatchObject({ a: 0, c: 1, d: null });
    });

    it("still refuses to remove Chief", () => {
      const next = mockHostReducer(crew(), {
        type: "removeBot",
        botId: "chief",
      });
      expect(next.bots.map((b) => b.id)).toContain("chief");
      expect(pins(next)).toMatchObject({ a: 0, b: 1 });
    });
  });
});
