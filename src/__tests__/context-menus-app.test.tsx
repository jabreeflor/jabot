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
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import App from "../App";
import {
  connectHost,
  HostRpcError,
  RPC_ERROR,
  type BotView,
  type CrewListResult,
  type FolderListResult,
  type FolderThreadView,
  type FolderView,
  type HelloResult,
  type HostClient,
  type InboxEventView,
  type InboxListResult,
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
  let bots: BotView[];
  let events: InboxEventView[];
  /** When true, `folder/list` keeps answering with deleted rows — a host
      that has not caught up yet. */
  let staleList: boolean;

  const listFolders = vi.fn<() => Promise<FolderListResult>>();
  const listCrew = vi.fn<() => Promise<CrewListResult>>();
  const inbox = vi.fn<() => Promise<InboxListResult>>();
  const markThreadRead = vi.fn();
  const renameThread = vi.fn();
  const deleteThread = vi.fn();
  const pinBot = vi.fn();
  const replacePinnedBot = vi.fn();
  const markBotRead = vi.fn();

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
      deleteThread,
      pinBot,
      replacePinnedBot,
      markBotRead,
      onNotification: vi.fn(() => () => {}),
      threadTranscript: vi.fn(async () => ({
        threadId: "t-auth",
        headSeq: 0,
        events: [],
        truncated: false,
        queued: [],
      })),
      pendingPermissions: vi.fn(async () => ({ requests: [] })),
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
    for (const fn of [
      listFolders,
      listCrew,
      inbox,
      markThreadRead,
      renameThread,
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
      readIds: [],
    }));
    markThreadRead.mockImplementation(
      async ({ threadId }: { threadId: string }) => {
        events = events.map((e) =>
          e.threadId === threadId ? { ...e, readAt: "now" } : e,
        );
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
