/**
 * Thread and bot context menus, from the right-click to the host call
 * (JAB-001..008).
 *
 * `tests/e2e/context-menus.test.ts` proves what the *host* does with each new
 * method against a real `jabot-hostd`. What is checked here is the renderer's
 * half: that every menu item reaches the right RPC with the right ids, that
 * the sidebar and the bell redraw from the answer without waiting for a
 * re-list, that a refusal keeps the dialog open and says why, and that delete
 * really asks first.
 *
 * The stale-sidebar case is the one worth reading twice: the host stub keeps
 * answering `folder/list` *with* the deleted thread, the way a slow host
 * would mid-round-trip, and the row must still be gone.
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "../App";
import {
  connectHost,
  HostRpcError,
  INBOX_RESURFACE,
  RPC_ERROR,
  THREAD_CHANGED,
  type BotView,
  type CrewListResult,
  type FolderListResult,
  type FolderThreadView,
  type FolderView,
  type HelloResult,
  type HostClient,
  type InboxEventView,
  type InboxListResult,
  type JsonRpcNotification,
  type PendingPermissionView,
  type ThreadStateResult,
} from "../host";

vi.mock("../host", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../host")>();
  return { ...actual, connectHost: vi.fn() };
});

/** The row animates out for 380ms before the host call runs. */
const SETTLE = { timeout: 3_000 };

const HELLO: HelloResult = {
  protocolVersion: 1,
  hostId: "host-1",
  hostName: "This Mac",
  hostMode: "in-process",
  version: "0.1.0",
  platform: "macos",
  device: { deviceId: "dev-1", name: "This Mac", role: "full" },
  methods: [],
  notifications: [],
};

function thread(
  threadId: string,
  title: string,
  botId?: string,
): FolderThreadView {
  return {
    threadId,
    folderId: "f-jabot",
    botId,
    harnessId: "claude",
    title,
    state: "resurfaced",
    foldPolicy: "default",
    runState: "succeeded",
  };
}

function folder(threads: FolderThreadView[]): FolderView {
  return {
    folderId: "f-jabot",
    name: "jabot",
    path: "/Users/j/code/jabot",
    cwd: "/Users/j/code/jabot",
    isGit: false,
    filesToCopy: [],
    sortOrder: 0,
    threads,
  };
}

function bot(
  botId: string,
  name: string,
  extra: Partial<BotView> = {},
): BotView {
  return {
    botId,
    name,
    color: "b-orange",
    instructions: `${name} does things.`,
    tools: [],
    harnessId: "claude",
    isChief: botId === "chief",
    sortOrder: 0,
    unread: 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...extra,
  };
}

function event(
  id: string,
  threadId: string,
  title: string,
  botId?: string,
): InboxEventView {
  return {
    id,
    threadId,
    threadTitle: title,
    threadState: "resurfaced",
    botId,
    kind: "done",
    title: "Finished",
    summary: "All green",
    createdAt: "2026-11-29T00:00:00Z",
  };
}

function stateOf(threadId: string, title: string): ThreadStateResult {
  return {
    threadId,
    title,
    state: "resurfaced",
    foldPolicy: "default",
    cwd: "/Users/j/code/jabot",
    harnessId: "claude",
    folderId: "f-jabot",
    process: {
      connected: false,
      acpState: "idle",
      pendingPermissions: 0,
      resumable: false,
    },
    runs: [],
    unread: 0,
  };
}

describe("context menus on host-owned rows", () => {
  let threads: FolderThreadView[];
  let archivedThreads: FolderThreadView[];
  let bots: BotView[];
  let events: InboxEventView[];
  /** The complete thread → bot map `inbox/list` answers with (JAB-007). */
  let threadBots: Record<string, string> | undefined;
  /** Live asks `permission/pending` answers with. */
  let asks: PendingPermissionView[];
  /** Synthesized ids the host has persisted as read (`notification_reads`). */
  let readIds: Set<string>;
  /** When true, `folder/list` keeps answering with deleted rows — a host
      that has not caught up yet. */
  let staleList: boolean;

  const listFolders = vi.fn<() => Promise<FolderListResult>>();
  const listCrew = vi.fn<() => Promise<CrewListResult>>();
  const inbox = vi.fn<() => Promise<InboxListResult>>();
  const markThreadRead = vi.fn();
  const renameThread = vi.fn();
  const fold = vi.fn();
  const archiveThread = vi.fn();
  const reopenThread = vi.fn();
  const deleteThread = vi.fn();
  const pinBot = vi.fn();
  const replacePinnedBot = vi.fn();
  const markBotRead = vi.fn();
  let notificationListeners: Array<(n: JsonRpcNotification) => void>;

  function emitNotification(notification: JsonRpcNotification) {
    act(() => {
      for (const listener of [...notificationListeners]) {
        listener(notification);
      }
    });
  }

  function client(): HostClient {
    return {
      disconnect: vi.fn(),
      deviceId: "dev-1",
      listFolders,
      listCrew,
      listTools: vi.fn(async () => ({ tools: [] })),
      listHarnesses: vi.fn(async () => ({ harnesses: [] })),
      inbox,
      markThreadRead,
      renameThread,
      fold,
      archiveThread,
      reopenThread,
      deleteThread,
      pinBot,
      replacePinnedBot,
      markBotRead,
      onNotification: vi.fn((fn: (n: JsonRpcNotification) => void) => {
        notificationListeners.push(fn);
        return () => {
          notificationListeners = notificationListeners.filter((l) => l !== fn);
        };
      }),
      threadTranscript: vi.fn(async () => ({
        threadId: "t-auth",
        headSeq: 0,
        events: [],
        truncated: false,
        queued: [],
      })),
      pendingPermissions: vi.fn(async () => ({ requests: asks })),
    } as unknown as HostClient;
  }

  /** Every pinned id, in slot order, the way the host answers. */
  function pins(): string[] {
    return bots
      .filter((row) => row.pinnedOrder !== undefined)
      .sort((a, b) => (a.pinnedOrder ?? 0) - (b.pinnedOrder ?? 0))
      .map((row) => row.botId);
  }

  function setPins(order: string[]) {
    bots = bots.map((row) => {
      const slot = order.indexOf(row.botId);
      const next = { ...row };
      if (slot >= 0) next.pinnedOrder = slot;
      else delete next.pinnedOrder;
      return next;
    });
  }

  beforeEach(() => {
    threads = [
      thread("t-auth", "Auth migration", "grok"),
      thread("t-docs", "Docs pass"),
    ];
    archivedThreads = [];
    bots = [
      bot("chief", "Chief"),
      bot("grok", "Grok", { pinnedOrder: 0, unread: 1 }),
      bot("scout", "Scout"),
    ];
    events = [
      event("ev-auth", "t-auth", "Auth migration", "grok"),
      event("ev-docs", "t-docs", "Docs pass"),
    ];
    staleList = false;
    threadBots = undefined;
    asks = [];
    readIds = new Set();
    notificationListeners = [];
    for (const fn of [
      listFolders,
      listCrew,
      inbox,
      markThreadRead,
      renameThread,
      fold,
      archiveThread,
      reopenThread,
      deleteThread,
      pinBot,
      replacePinnedBot,
      markBotRead,
    ]) {
      fn.mockReset();
    }
    const deleted = new Set<string>();
    listFolders.mockImplementation(async () => ({
      folders: [
        folder(
          staleList ? threads : threads.filter((t) => !deleted.has(t.threadId)),
        ),
      ],
      archivedThreads,
    }));
    listCrew.mockImplementation(async () => ({
      bots,
      templates: [],
      hostTools: [],
    }));
    inbox.mockImplementation(async () => ({
      events,
      sleeping: [],
      unread: events.filter((e) => !e.readAt).length,
      readIds: [...readIds],
      ...(threadBots ? { threadBots } : {}),
    }));
    markThreadRead.mockImplementation(
      async ({
        threadId,
        notificationIds = [],
      }: {
        threadId: string;
        notificationIds?: string[];
      }) => {
        // What the host does: this thread's cards, and only the named ids
        // that are not another thread's card.
        events = events.map((e) =>
          e.threadId === threadId ? { ...e, readAt: "now" } : e,
        );
        for (const id of notificationIds) {
          if (!events.some((e) => e.id === id)) readIds.add(id);
        }
        return { updated: 1, unread: 0 };
      },
    );
    renameThread.mockImplementation(
      async ({ threadId, title }: { threadId: string; title: string }) => {
        threads = threads.map((t) =>
          t.threadId === threadId ? { ...t, title } : t,
        );
        return stateOf(threadId, title);
      },
    );
    fold.mockImplementation(
      async ({ threadId }: { threadId: string; policy?: string }) => {
        const found = threads.find((t) => t.threadId === threadId);
        threads = threads.filter((t) => t.threadId !== threadId);
        return {
          ...stateOf(threadId, found?.title ?? threadId),
          state: "folded",
        };
      },
    );
    archiveThread.mockImplementation(
      async ({ threadId }: { threadId: string }) => {
        const found = threads.find((t) => t.threadId === threadId);
        threads = threads.filter((t) => t.threadId !== threadId);
        if (found) {
          archivedThreads = [
            { ...found, state: "archived" },
            ...archivedThreads.filter((t) => t.threadId !== threadId),
          ];
        }
        // Host withdraws pending asks on archive.
        asks = asks.filter((a) => a.threadId !== threadId);
        return {
          ...stateOf(threadId, found?.title ?? threadId),
          state: "archived",
          unread: events.filter((e) => e.threadId === threadId && !e.readAt)
            .length,
        };
      },
    );
    reopenThread.mockImplementation(
      async ({ threadId }: { threadId: string }) => {
        const found = archivedThreads.find((t) => t.threadId === threadId);
        archivedThreads = archivedThreads.filter(
          (t) => t.threadId !== threadId,
        );
        if (found) {
          threads = [
            { ...found, state: "active" },
            ...threads.filter((t) => t.threadId !== threadId),
          ];
        }
        // Host clears the thread's unread inbox events on thread/reopen.
        events = events.map((e) =>
          e.threadId === threadId ? { ...e, readAt: "now" } : e,
        );
        return {
          ...stateOf(threadId, found?.title ?? threadId),
          state: "active",
          unread: 0,
        };
      },
    );
    deleteThread.mockImplementation(
      async ({ threadId }: { threadId: string }) => {
        deleted.add(threadId);
        return { ...stateOf(threadId, "gone"), state: "deleted" };
      },
    );
    pinBot.mockImplementation(
      async ({ botId, pinned }: { botId: string; pinned: boolean }) => {
        const order = pins().filter((id) => id !== botId);
        setPins(
          pinned ? [...pins().filter((id) => id !== botId), botId] : order,
        );
        return { pinned: pins() };
      },
    );
    replacePinnedBot.mockImplementation(
      async ({ botId, withBotId }: { botId: string; withBotId: string }) => {
        const order = pins().map((id) => (id === botId ? withBotId : id));
        setPins(order);
        return { pinned: pins() };
      },
    );
    markBotRead.mockImplementation(async ({ botId }: { botId: string }) => {
      events = events.map((e) =>
        e.botId === botId ? { ...e, readAt: "now" } : e,
      );
      bots = bots.map((row) =>
        row.botId === botId ? { ...row, unread: 0 } : row,
      );
      return { updated: 1, unread: 0 };
    });
    vi.mocked(connectHost).mockResolvedValue({
      client: client(),
      hello: HELLO,
    });
  });

  /** Render and wait until the host's folders, crew and inbox have all
      replaced the fixtures — the unread dot is the last of the three. */
  async function renderApp() {
    render(<App />);
    await screen.findByRole(
      "button",
      { name: /Auth migration, .*unread/ },
      { timeout: 5000 },
    );
    await screen.findByRole("button", { name: /^Grok/ });
  }

  const row = (name: RegExp) => screen.getByRole("button", { name });
  const bellLabel = () =>
    screen
      .getByRole("button", { name: /^Notifications/ })
      .getAttribute("aria-label");

  it("marks one thread read in one host call and clears its dot and the bell", async () => {
    await renderApp();
    const before = bellLabel();
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Auth migration/),
    });
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Mark as read" }),
    );

    expect(markThreadRead).toHaveBeenCalledWith({
      threadId: "t-auth",
      notificationIds: ["ev-auth"],
    });
    await waitFor(() =>
      expect(row(/Auth migration/)).not.toHaveAccessibleName(/unread/),
    );
    // The sibling's dot is untouched, and the bell went down.
    expect(row(/Docs pass/)).toHaveAccessibleName(/unread/);
    expect(bellLabel()).not.toBe(before);

    // Already read: the item stays, disabled, rather than vanishing.
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Auth migration/),
    });
    expect(
      screen.getByRole("menuitem", { name: "Mark as read" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("says so when the host refuses to mark a thread read", async () => {
    markThreadRead.mockRejectedValue(new Error("store unavailable"));
    await renderApp();
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Auth migration/),
    });
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Mark as read" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Could not mark that thread as read/,
    );
  });

  it("renames through thread/rename and redraws the row from the answer", async () => {
    await renderApp();
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Auth migration/),
    });
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));

    const field = screen.getByRole("textbox", { name: "Name" });
    expect(field).toHaveValue("Auth migration");
    await userEvent.clear(field);
    await userEvent.type(field, "  Ship OAuth  {Enter}");

    expect(renameThread).toHaveBeenCalledWith({
      threadId: "t-auth",
      title: "Ship OAuth",
    });
    expect(
      await screen.findByRole("button", { name: /Ship OAuth/ }),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the rename card open with the host's reason when it refuses", async () => {
    renameThread.mockRejectedValue(
      new HostRpcError({
        code: RPC_ERROR.INVALID_PARAMS,
        message: "thread title must be at most 200 characters",
      }),
    );
    await renderApp();
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Auth migration/),
    });
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "!");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    const dialog = screen.getByRole("dialog", { name: "Rename thread" });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      /200 characters/,
    );
    // Cancel leaves the original name exactly as it was.
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Cancel" }),
    );
    expect(row(/Auth migration/)).toBeVisible();
  });

  it("asks before deleting, and Cancel leaves the thread alone", async () => {
    await renderApp();
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Auth migration/),
    });
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));

    const confirm = screen.getByRole("alertdialog", { name: "Delete thread?" });
    expect(confirm).toHaveTextContent("“Auth migration”");
    // A reflexive Enter lands on Cancel, not on the irreversible button.
    expect(
      within(confirm).getByRole("button", { name: "Cancel" }),
    ).toHaveFocus();
    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(deleteThread).not.toHaveBeenCalled();
    expect(row(/Auth migration/)).toBeVisible();
  });

  it("deletes only the confirmed thread and never lets a stale list put it back", async () => {
    staleList = true;
    await renderApp();
    await userEvent.click(row(/Auth migration/));
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Auth migration/),
    });
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Delete thread" }),
    );

    await waitFor(
      () => expect(deleteThread).toHaveBeenCalledWith({ threadId: "t-auth" }),
      SETTLE,
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /Auth migration/ }),
      ).not.toBeInTheDocument(),
    );
    expect(row(/Docs pass/)).toBeVisible();
    // The pane does not stay on the thread that was just deleted.
    expect(
      screen.getByRole("heading", { level: 1, name: "Notifications" }),
    ).toBeInTheDocument();
  });

  it("opens the thread menu from the keyboard and returns focus on Escape", async () => {
    await renderApp();
    const target = row(/Docs pass/);
    target.focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");

    const menu = screen.getByRole("menu", { name: "Docs pass" });
    expect(
      within(menu).getByRole("menuitem", { name: "Mark as read" }),
    ).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(
      within(menu).getByRole("menuitem", { name: "Rename" }),
    ).toHaveFocus();
    expect(target).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(target).toHaveFocus();
  });

  it("pins and unpins a bot through crew/pin and keeps pins under Chief", async () => {
    await renderApp();
    await userEvent.pointer({ keys: "[MouseRight]", target: row(/^Scout/) });
    await userEvent.click(screen.getByRole("menuitem", { name: "Pin" }));
    expect(pinBot).toHaveBeenCalledWith({ botId: "scout", pinned: true });

    await waitFor(() => expect(row(/^Scout/)).toHaveAccessibleName(/pinned/));
    const names = () =>
      [...document.querySelectorAll(".bot-row .nm-text")].map(
        (node) => node.textContent,
      );
    expect(names().slice(0, 3)).toEqual(["Chief", "Grok", "Scout"]);

    await userEvent.pointer({ keys: "[MouseRight]", target: row(/^Grok/) });
    await userEvent.click(screen.getByRole("menuitem", { name: "Unpin" }));
    expect(pinBot).toHaveBeenLastCalledWith({ botId: "grok", pinned: false });
    await waitFor(() =>
      expect(names().slice(0, 2)).toEqual(["Chief", "Scout"]),
    );
  });

  it("names how many threads it will clear, and clears them in one call", async () => {
    await renderApp();
    await userEvent.pointer({ keys: "[MouseRight]", target: row(/^Grok/) });
    await userEvent.click(
      screen.getByRole("menuitem", {
        name: "Mark all bot threads as read (1)",
      }),
    );
    expect(markBotRead).toHaveBeenCalledWith({
      botId: "grok",
      notificationIds: ["ev-auth"],
    });
    await waitFor(() =>
      expect(row(/Auth migration/)).not.toHaveAccessibleName(/unread/),
    );

    await userEvent.pointer({ keys: "[MouseRight]", target: row(/^Grok/) });
    expect(
      screen.getByRole("menuitem", { name: "No unread bot threads" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("replaces a pinned bot's slot and touches nothing else", async () => {
    await renderApp();
    // Not pinned: no Replace item at all.
    await userEvent.pointer({ keys: "[MouseRight]", target: row(/^Scout/) });
    expect(
      screen.queryByRole("menuitem", { name: /Replace/ }),
    ).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    await userEvent.pointer({ keys: "[MouseRight]", target: row(/^Grok/) });
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Replace with different bot" }),
    );
    const picker = screen.getByRole("dialog", { name: "Replace Grok" });
    // Chief and Grok itself are not candidates.
    expect(within(picker).queryByRole("button", { name: /^Chief/ })).toBeNull();
    await userEvent.click(
      within(picker).getByRole("button", {
        name: /^Scout — Not pinned · takes slot 1/,
      }),
    );

    expect(replacePinnedBot).toHaveBeenCalledWith({
      botId: "grok",
      withBotId: "scout",
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(row(/^Scout/)).toHaveAccessibleName(/pinned/));
    expect(row(/^Grok/)).not.toHaveAccessibleName(/pinned/);
  });

  it("keeps the picker open with the reason when a replace is refused", async () => {
    replacePinnedBot.mockRejectedValue(
      new HostRpcError({
        code: RPC_ERROR.INVALID_PARAMS,
        message: "only a pinned bot can be replaced",
      }),
    );
    await renderApp();
    await userEvent.pointer({ keys: "[MouseRight]", target: row(/^Grok/) });
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Replace with different bot" }),
    );
    const picker = screen.getByRole("dialog", { name: "Replace Grok" });
    await userEvent.click(
      within(picker).getByRole("button", { name: /^Scout/ }),
    );
    expect(await within(picker).findByRole("alert")).toHaveTextContent(
      /only a pinned bot/,
    );
    await userEvent.click(
      within(picker).getByRole("button", { name: "Cancel" }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("surfaces a refused pin on the shell's error line", async () => {
    pinBot.mockRejectedValue(new Error("Chief is always first"));
    await renderApp();
    await userEvent.pointer({ keys: "[MouseRight]", target: row(/^Scout/) });
    await userEvent.click(screen.getByRole("menuitem", { name: "Pin" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Chief is always first/);
    await userEvent.click(
      within(alert).getByRole("button", { name: "Dismiss" }),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("surfaces a refused read sweep on the shell's error line", async () => {
    markBotRead.mockRejectedValue(new Error("no such bot: grok"));
    await renderApp();
    await userEvent.pointer({ keys: "[MouseRight]", target: row(/^Grok/) });
    await userEvent.click(
      screen.getByRole("menuitem", { name: /Mark all bot threads as read/ }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(/no such bot/);
  });

  it("opens the bot editor from Edit bot", async () => {
    await renderApp();
    await userEvent.pointer({ keys: "[MouseRight]", target: row(/^Scout/) });
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit bot" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("offers Chief no pin items — it is first by construction", async () => {
    await renderApp();
    await userEvent.pointer({ keys: "[MouseRight]", target: row(/^Chief/) });
    const menu = screen.getByRole("menu", { name: "Chief" });
    expect(within(menu).queryByRole("menuitem", { name: /Pin/ })).toBeNull();
    expect(
      within(menu).queryByRole("menuitem", { name: /Replace/ }),
    ).toBeNull();
    expect(
      within(menu).getByRole("menuitem", { name: "Edit bot" }),
    ).toBeInTheDocument();
  });

  // ---- review fixes on #322 -------------------------------------------

  it("counts a bot's unread threads, not cards, and sweeps an ask on its folderless standing thread", async () => {
    // Two unread cards on one code thread, plus a live ask on Grok's
    // standing thread — which has no folder row, so only the host's
    // `threadBots` map can say whose it is.
    events = [
      event("ev-auth", "t-auth", "Auth migration", "grok"),
      {
        ...event("ev-auth-2", "t-auth", "Auth migration", "grok"),
        kind: "failed",
      },
    ];
    asks = [
      {
        requestId: "req-standing",
        threadId: "bot-grok",
        title: "Run a command",
        subject: {},
        options: [],
        createdAt: "2026-11-29T00:00:01Z",
        stale: false,
      },
    ];
    threadBots = { "t-auth": "grok", "bot-grok": "grok" };
    // Three cards' worth of `unread`, but two threads.
    bots = bots.map((row) =>
      row.botId === "grok" ? { ...row, unread: 3, unreadThreads: 2 } : row,
    );
    await renderApp();
    await userEvent.pointer({ keys: "[MouseRight]", target: row(/^Grok/) });
    await userEvent.click(
      await screen.findByRole("menuitem", {
        name: "Mark all bot threads as read (2)",
      }),
    );
    expect(markBotRead).toHaveBeenCalledTimes(1);
    const sent = markBotRead.mock.calls[0][0] as {
      botId: string;
      notificationIds: string[];
    };
    expect(sent.botId).toBe("grok");
    expect([...sent.notificationIds].sort()).toEqual(
      ["ev-auth", "ev-auth-2", "req-standing"].sort(),
    );
  });

  it("keeps a thread's dot when its only unread card is older than the newest 100", async () => {
    // What the host now answers: a page of 100 read cards, plus every unread
    // card past the page (JAB-002).
    events = [
      ...Array.from({ length: 100 }, (_, n) => ({
        ...event(`ev-docs-${n}`, "t-docs", "Docs pass"),
        createdAt: `2026-11-29T01:${String(n % 60).padStart(2, "0")}:00Z`,
        readAt: "earlier",
      })),
      {
        ...event("ev-auth-old", "t-auth", "Auth migration", "grok"),
        createdAt: "2026-01-01T00:00:00Z",
      },
    ];
    await renderApp();
    expect(row(/Docs pass/)).not.toHaveAccessibleName(/unread/);
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Auth migration/),
    });
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Mark as read" }),
    );
    expect(markThreadRead).toHaveBeenCalledWith({
      threadId: "t-auth",
      notificationIds: ["ev-auth-old"],
    });
  });

  it("never names another thread's card when a grouped row is marked read", async () => {
    // One pull request, a card on each thread: the bell groups them into one
    // row whose primary is the newer, t-docs.
    const pr = (id: string, threadId: string, title: string, at: string) => ({
      ...event(id, threadId, title, threadId === "t-auth" ? "grok" : undefined),
      kind: "pr",
      title: "PR #7",
      payload: { prId: "pr-7", event: "checks_failed" },
      createdAt: at,
    });
    events = [
      pr("ev-pr-auth", "t-auth", "Auth migration", "2026-11-29T00:00:00Z"),
      pr("ev-pr-docs", "t-docs", "Docs pass", "2026-11-29T00:05:00Z"),
    ];
    await renderApp();
    expect(row(/Docs pass/)).toHaveAccessibleName(/unread/);
    await userEvent.pointer({ keys: "[MouseRight]", target: row(/Docs pass/) });
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Mark as read" }),
    );
    expect(markThreadRead).toHaveBeenCalledWith({
      threadId: "t-docs",
      notificationIds: ["ev-pr-docs", "pr:pr-7"],
    });
    await waitFor(() =>
      expect(row(/Docs pass/)).not.toHaveAccessibleName(/unread/),
    );
    // t-auth's own card is still unread, so its dot stays.
    expect(row(/Auth migration/)).toHaveAccessibleName(/unread/);
  });

  it("keeps a grouped row's dot off a thread whose own card is already read, after a reload", async () => {
    // Fresh load: t-docs' card (the group's primary) was read earlier, t-auth's
    // is not, and the host holds no `pr:pr-7` marker. The bell row is still
    // unread because of t-auth — but only t-auth should carry the dot.
    const pr = (id: string, threadId: string, title: string, at: string) => ({
      ...event(id, threadId, title, threadId === "t-auth" ? "grok" : undefined),
      kind: "pr",
      title: "PR #7",
      payload: { prId: "pr-7", event: "checks_failed" },
      createdAt: at,
    });
    events = [
      pr("ev-pr-auth", "t-auth", "Auth migration", "2026-11-29T00:00:00Z"),
      {
        ...pr("ev-pr-docs", "t-docs", "Docs pass", "2026-11-29T00:05:00Z"),
        readAt: "earlier",
      },
    ];
    await renderApp();
    expect(row(/Auth migration/)).toHaveAccessibleName(/unread/);
    expect(row(/Docs pass/)).not.toHaveAccessibleName(/unread/);
    const before = bellLabel();

    // Docs has nothing to mark; Auth's Mark as read carries the group's
    // synthesized id along with its own card.
    await userEvent.pointer({ keys: "[MouseRight]", target: row(/Docs pass/) });
    expect(
      screen.getByRole("menuitem", { name: "Mark as read" }),
    ).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Auth migration/),
    });
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Mark as read" }),
    );
    expect(markThreadRead).toHaveBeenCalledWith({
      threadId: "t-auth",
      notificationIds: ["ev-pr-auth", "pr:pr-7"],
    });
    // The bell row was still unread until now: marking Auth read clears it.
    await waitFor(() => expect(bellLabel()).not.toBe(before));
    expect(row(/Auth migration/)).not.toHaveAccessibleName(/unread/);
  });

  it("re-titles a thread's notification from its new name after a rename", async () => {
    events = [
      {
        ...event("ev-auth", "t-auth", "Auth migration", "grok"),
        title: "Auth migration finished",
        payload: { reason: "done" },
      },
      {
        ...event("ev-sched", "t-docs", "Docs pass"),
        title: "Morning triage finished",
        payload: { reason: "done", source: "schedule", scheduleId: "s-1" },
      },
    ];
    renameThread.mockImplementation(
      async ({ threadId, title }: { threadId: string; title: string }) => {
        threads = threads.map((t) =>
          t.threadId === threadId ? { ...t, title } : t,
        );
        // The host stores the old sentence; it answers the new thread title.
        events = events.map((e) =>
          e.threadId === threadId ? { ...e, threadTitle: title } : e,
        );
        return stateOf(threadId, title);
      },
    );
    await renderApp();
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Auth migration/),
    });
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: "Name" });
    await userEvent.clear(field);
    await userEvent.type(field, "Ship OAuth{Enter}");
    await screen.findByRole("button", { name: /^Ship OAuth/ });

    await userEvent.click(
      screen.getByRole("button", { name: /^Notifications/ }),
    );
    await screen.findByRole("heading", { level: 1, name: "Notifications" });
    expect(await screen.findByText("Ship OAuth finished")).toBeVisible();
    expect(screen.queryByText("Auth migration finished")).toBeNull();
    // A scheduled run is named after its schedule, not the thread.
    expect(screen.getByText("Morning triage finished")).toBeVisible();
  });

  /** A promise the test settles by hand — a slow host. */
  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  }

  async function openRenameFor(name: RegExp) {
    await userEvent.pointer({ keys: "[MouseRight]", target: row(name) });
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    return screen.getByRole("dialog", { name: "Rename thread" });
  }

  it("ignores a second Save while one is in flight, and a late success never closes the next card", async () => {
    const slow = deferred<ThreadStateResult>();
    renameThread.mockImplementationOnce(() => slow.promise);
    await renderApp();
    let dialog = await openRenameFor(/Auth migration/);
    const field = within(dialog).getByRole("textbox", { name: "Name" });
    await userEvent.clear(field);
    await userEvent.type(field, "Ship OAuth{Enter}");
    expect(
      within(dialog).getByRole("button", { name: "Saving…" }),
    ).toBeDisabled();
    // A second Enter on the same card sends nothing.
    await userEvent.type(field, "{Enter}");
    expect(renameThread).toHaveBeenCalledTimes(1);

    await userEvent.click(
      within(dialog).getByRole("button", { name: "Cancel" }),
    );
    dialog = await openRenameFor(/Docs pass/);
    expect(within(dialog).getByRole("textbox", { name: "Name" })).toHaveValue(
      "Docs pass",
    );

    // A's answer lands now. B's card is not A's to close.
    slow.resolve(stateOf("t-auth", "Ship OAuth"));
    await screen.findByRole("button", { name: /^Ship OAuth/ });
    dialog = screen.getByRole("dialog", { name: "Rename thread" });
    expect(within(dialog).getByRole("textbox", { name: "Name" })).toHaveValue(
      "Docs pass",
    );
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("never puts a late failure for one thread into the next thread's card", async () => {
    const slow = deferred<ThreadStateResult>();
    renameThread.mockImplementationOnce(() => slow.promise);
    await renderApp();
    let dialog = await openRenameFor(/Auth migration/);
    await userEvent.type(
      within(dialog).getByRole("textbox", { name: "Name" }),
      "!{Enter}",
    );
    await userEvent.keyboard("{Escape}");
    dialog = await openRenameFor(/Docs pass/);

    slow.reject(
      new HostRpcError({
        code: RPC_ERROR.INVALID_PARAMS,
        message: "thread title must be at most 200 characters",
      }),
    );
    // Let the rejection run its handlers.
    await new Promise((settle) => setTimeout(settle, 0));
    dialog = screen.getByRole("dialog", { name: "Rename thread" });
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(within(dialog).getByRole("textbox", { name: "Name" })).toHaveValue(
      "Docs pass",
    );
  });

  describe("focus after Rename (Chromium: select() focuses the input)", () => {
    let restore: () => void;
    beforeEach(() => {
      // jsdom's select() leaves focus alone; Chromium's moves it into the
      // field during mount — before the modal can note who opened it. Model
      // the browser so the test fails the way the app did.
      const original = HTMLInputElement.prototype.select;
      HTMLInputElement.prototype.select = function select(
        this: HTMLInputElement,
      ) {
        this.focus();
        original.call(this);
      };
      restore = () => {
        HTMLInputElement.prototype.select = original;
      };
    });
    afterEach(() => restore());

    it("returns focus to the invoking row on Escape", async () => {
      await renderApp();
      const target = row(/Docs pass/);
      target.focus();
      await userEvent.keyboard("{Shift>}{F10}{/Shift}");
      await userEvent.keyboard("{ArrowDown}{Enter}");
      const field = screen.getByRole("textbox", { name: "Name" });
      expect(field).toHaveFocus();
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(target).toHaveFocus();
    });

    it("returns focus to the invoking row on Cancel, even when opened by a right-click", async () => {
      await renderApp();
      const target = row(/Auth migration/);
      const dialog = await openRenameFor(/Auth migration/);
      await userEvent.click(
        within(dialog).getByRole("button", { name: "Cancel" }),
      );
      expect(target).toHaveFocus();
    });
  });

  it("reconciles unread state on Archive and Unarchive and clears stale Unread filter on restore (JAB-018)", async () => {
    archivedThreads = [
      {
        threadId: "t-pr-archived",
        folderId: "f-jabot",
        harnessId: "claude",
        title: "PR check failure thread",
        state: "archived",
        foldPolicy: "default",
        runState: "succeeded",
      },
    ];
    events = [
      ...events,
      {
        id: "ev-pr-1",
        threadId: "t-pr-archived",
        threadTitle: "PR check failure thread",
        threadState: "archived",
        kind: "pr",
        title: "CI failed on #42",
        summary: "Checks failing",
        payload: {
          prId: "pr-42",
          repo: "jabreeflor/jabot",
          number: 42,
          event: "checks_failed",
        },
        createdAt: "2026-11-29T01:00:00Z",
      },
    ];

    await renderApp();

    // 1. Archiving an active thread triggers inbox snapshot reconciliation.
    const inboxCallsBeforeArchive = inbox.mock.calls.length;
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Docs pass/),
    });
    await userEvent.click(screen.getByRole("menuitem", { name: "Archive" }));
    await waitFor(() => {
      expect(archiveThread).toHaveBeenCalledWith({ threadId: "t-docs" });
      expect(inbox.mock.calls.length).toBeGreaterThan(inboxCallsBeforeArchive);
    }, SETTLE);

    // 2. Filter by Archived + Unread -> shows the archived thread with its unread PR card.
    await userEvent.click(screen.getByRole("button", { name: "Filters" }));
    const bar = screen.getByRole("region", { name: "Thread filters" });
    await userEvent.click(
      within(bar).getByRole("button", { name: /Archived/ }),
    );
    await userEvent.click(within(bar).getByRole("button", { name: /Unread/ }));

    const archivedPrRow = await screen.findByRole("button", {
      name: /PR check failure thread, .*unread/,
    });
    expect(archivedPrRow).toBeVisible();

    // 3. Unarchive it: host clears its unread PR notification (`unread: 0`),
    // so BOTH Archived and Unread filters clear against post-action state, the
    // restored row stays visible, and its unread dot is gone!
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: archivedPrRow,
    });
    await userEvent.click(screen.getByRole("menuitem", { name: "Unarchive" }));

    await waitFor(() => {
      expect(reopenThread).toHaveBeenCalledWith({ threadId: "t-pr-archived" });
      const restored = screen.getByRole("button", {
        name: /PR check failure thread/,
      });
      expect(restored).toBeVisible();
      expect(restored).not.toHaveAccessibleName(/unread/);
      expect(restored.querySelector(".unread-dot")).toBeNull();
    });
  });

  it("keeps the row visible when thread/changed(reopened) arrives before thread/archive resolves", async () => {
    let resolveArchive!: (value: ThreadStateResult) => void;
    archiveThread.mockImplementation(
      () =>
        new Promise<ThreadStateResult>((resolve) => {
          resolveArchive = resolve;
        }),
    );

    await renderApp();

    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Docs pass/),
    });
    await userEvent.click(screen.getByRole("menuitem", { name: "Archive" }));

    await waitFor(() => {
      expect(archiveThread).toHaveBeenCalledWith({ threadId: "t-docs" });
    }, SETTLE);

    // Desktop IPC emits `thread/changed(reopened)` BEFORE the local
    // `thread/archive` response returns; host `folder/list` keeps `t-docs`
    // active and does not move it to `archivedThreads`.
    emitNotification({
      jsonrpc: "2.0",
      method: THREAD_CHANGED,
      params: {
        hostId: "host-1",
        threadId: "t-docs",
        kind: "reopened",
        folderId: "f-jabot",
      },
    });

    const listCallsBeforeResolve = listFolders.mock.calls.length;
    await act(async () => {
      resolveArchive({
        ...stateOf("t-docs", "Docs pass"),
        state: "archived",
        unread: 0,
      });
    });

    await waitFor(() => {
      expect(listFolders.mock.calls.length).toBeGreaterThan(
        listCallsBeforeResolve,
      );
      const docsRow = screen.getByRole("button", { name: /Docs pass/ });
      expect(docsRow).toBeVisible();
      expect(docsRow).not.toHaveClass("leaving");
    }, SETTLE);

    // A stale archived copy must not have been upserted either.
    await userEvent.click(screen.getByRole("button", { name: "Filters" }));
    const bar = screen.getByRole("region", { name: "Thread filters" });
    await userEvent.click(
      within(bar).getByRole("button", { name: /Archived/ }),
    );
    expect(
      screen.queryByRole("button", { name: /Docs pass/ }),
    ).not.toBeInTheDocument();
  });

  it("keeps the row visible when inbox/resurface arrives before thread/fold resolves", async () => {
    threads = [
      thread("t-auth", "Auth migration", "grok"),
      { ...thread("t-docs", "Docs pass"), state: "active" },
    ];
    let resolveFold!: (value: ThreadStateResult) => void;
    fold.mockImplementation(
      () =>
        new Promise<ThreadStateResult>((resolve) => {
          resolveFold = resolve;
        }),
    );

    await renderApp();

    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Docs pass/),
    });
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Disappear until done" }),
    );

    await waitFor(() => {
      expect(fold).toHaveBeenCalledWith({ threadId: "t-docs" });
    }, SETTLE);

    // Folding finished work resurfaces synchronously and Desktop IPC delivers
    // `inbox/resurface` (and `thread/changed(folded)`) BEFORE `thread/fold`
    // resolves. The next `folder/list` includes the resurfaced row.
    threads = threads.map((t) =>
      t.threadId === "t-docs" ? { ...t, state: "resurfaced" } : t,
    );
    emitNotification({
      jsonrpc: "2.0",
      method: INBOX_RESURFACE,
      params: {
        hostId: "host-1",
        threadId: "t-docs",
        seq: 1,
        reason: "done",
      },
    });
    emitNotification({
      jsonrpc: "2.0",
      method: THREAD_CHANGED,
      params: {
        hostId: "host-1",
        threadId: "t-docs",
        kind: "folded",
        folderId: "f-jabot",
      },
    });

    const listCallsBeforeResolve = listFolders.mock.calls.length;
    await act(async () => {
      resolveFold({
        ...stateOf("t-docs", "Docs pass"),
        state: "folded",
      });
    });

    await waitFor(() => {
      expect(listFolders.mock.calls.length).toBeGreaterThan(
        listCallsBeforeResolve,
      );
      const docsRow = screen.getByRole("button", { name: /Docs pass/ });
      expect(docsRow).toBeVisible();
      expect(docsRow).not.toHaveClass("leaving");
    }, SETTLE);
  });

  it("keeps the row visible when thread/fold resolves directly with a resurfaced state", async () => {
    threads = [
      thread("t-auth", "Auth migration", "grok"),
      { ...thread("t-docs", "Docs pass"), state: "active" },
    ];
    fold.mockImplementation(async ({ threadId }: { threadId: string }) => {
      threads = threads.map((t) =>
        t.threadId === threadId ? { ...t, state: "resurfaced" } : t,
      );
      return {
        ...stateOf(threadId, "Docs pass"),
        state: "resurfaced",
      };
    });

    await renderApp();

    const listCallsBeforeFold = listFolders.mock.calls.length;
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Docs pass/),
    });
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Disappear until done" }),
    );

    await waitFor(() => {
      expect(fold).toHaveBeenCalledWith({ threadId: "t-docs" });
      expect(listFolders.mock.calls.length).toBeGreaterThan(
        listCallsBeforeFold,
      );
      const docsRow = screen.getByRole("button", { name: /Docs pass/ });
      expect(docsRow).toBeVisible();
      expect(docsRow).not.toHaveClass("leaving");
    }, SETTLE);
  });
});

describe("context menus in a preview build (fixtures, no host rows)", () => {
  beforeEach(() => {
    vi.mocked(connectHost).mockResolvedValue({
      client: {
        disconnect: vi.fn(),
        onNotification: vi.fn(() => () => {}),
      } as unknown as HostClient,
      hello: HELLO,
    });
  });

  async function renderApp() {
    render(<App />);
    await screen.findByRole("button", { name: "Settings" });
  }

  const row = (name: RegExp) => screen.getByRole("button", { name });

  it("renames, marks read, pins and replaces against the fixtures", async () => {
    await renderApp();

    // Mark as read on the fixture row with an unread card.
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Sidebar overflow fix, .*unread/),
    });
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Mark as read" }),
    );
    expect(row(/Sidebar overflow fix/)).not.toHaveAccessibleName(/unread/);

    // Rename through the reducer.
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Auth migration/),
    });
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: "Name" });
    await userEvent.clear(field);
    await userEvent.type(field, "Auth v2{Enter}");
    expect(row(/Auth v2/)).toBeVisible();

    // Pin, then replace the pinned slot with Chief's only peer — which is
    // impossible (no other bot), so Replace is disabled.
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/^Bot Recruiter/),
    });
    await userEvent.click(screen.getByRole("menuitem", { name: "Pin" }));
    expect(row(/^Bot Recruiter/)).toHaveAccessibleName(/pinned/);
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/^Bot Recruiter/),
    });
    expect(
      screen.getByRole("menuitem", { name: "Replace with different bot" }),
    ).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(
      screen.getByRole("menuitem", { name: /bot threads|No unread/ }),
    );
    await userEvent.click(screen.getByRole("menuitem", { name: "Unpin" }));
    expect(row(/^Bot Recruiter/)).not.toHaveAccessibleName(/pinned/);
  });

  it("deletes a fixture thread only after confirming", async () => {
    await renderApp();
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: row(/Retry logic/),
    });
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Delete thread" }),
    );
    await waitFor(
      () =>
        expect(
          screen.queryByRole("button", { name: /Retry logic/ }),
        ).not.toBeInTheDocument(),
      SETTLE,
    );
    expect(row(/Auth migration/)).toBeVisible();
  });
});
