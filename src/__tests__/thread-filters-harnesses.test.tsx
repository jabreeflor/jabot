/**
 * Thread visibility (JAB-017), five side-rail filters (JAB-018), and
 * participating harness display (JAB-019).
 */
import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Sidebar } from "../components/Sidebar";
import { ThreadContextMenu } from "../components/ThreadContextMenu";
import {
  EMPTY_THREAD_FILTERS,
  NO_BOT_ID,
  UNFOLDERED_PROJECT_ID,
  clearConflictingFilters,
  computeFilterFacets,
  matchesThreadFilters,
} from "../components/ThreadFilters";
import {
  HarnessChipGroup,
  ThreadHarnessBadges,
  harnessLabel,
  threadHarnesses,
} from "../components/ThreadHarnesses";
import type {
  Bot,
  FolderWithThreads,
  HarnessCard,
  HostTarget,
  Selection,
  ThreadSummary,
} from "../components/types";
import {
  INBOX_RESURFACE,
  THREAD_CHANGED,
  type FolderListResult,
  type HostClient,
  type JsonRpcNotification,
  type ThreadStateResult,
} from "../host";
import { ChatView, LiveChatView } from "../views/ChatView";
import { useFolders } from "../views/folders";
import { HARNESSES } from "../views/mock-host";
import { LiveThreadView, ThreadView } from "../views/ThreadView";

const BOTS: Bot[] = [
  {
    id: "chief",
    name: "Chief",
    color: "b-teal",
    instructions: "Route work.",
    tools: [],
    harnessId: "claude",
    isChief: true,
  },
  {
    id: "code",
    name: "Code",
    color: "b-yellow",
    instructions: "Run coding sessions.",
    tools: ["github"],
    harnessId: "codex",
    isChief: false,
  },
];

const FOLDERS: FolderWithThreads[] = [
  {
    id: "jabot-app",
    name: "jabot-app",
    path: "~/code/jabot-app",
    threads: [
      {
        id: "t-auth",
        folderId: "jabot-app",
        botId: "code",
        botIds: ["code"],
        harnessId: "claude",
        harnesses: ["claude", "agy"],
        title: "Auth migration",
        state: "active",
        foldPolicy: "default",
        runState: "running",
      },
      {
        id: "t-overflow",
        folderId: "jabot-app",
        botId: "code",
        botIds: ["code"],
        harnessId: "codex",
        harnesses: ["codex"],
        title: "Sidebar overflow fix",
        state: "active",
        foldPolicy: "default",
        runState: "succeeded",
      },
    ],
  },
  {
    id: "globnet-sync",
    name: "globnet-sync",
    path: "~/code/globnet-sync",
    threads: [
      {
        id: "t-retry",
        folderId: "globnet-sync",
        botId: null,
        botIds: ["chief"],
        harnessId: "gemini",
        harnesses: ["gemini"],
        title: "Retry logic for backups",
        state: "active",
        foldPolicy: "default",
        runState: "needs_you",
      },
    ],
  },
];

const UNFOLDERED: ThreadSummary[] = [
  {
    id: "t-quick",
    folderId: null,
    botId: null,
    botIds: [],
    harnessId: "claude",
    harnesses: ["claude"],
    title: "heyyy",
    state: "active",
    foldPolicy: "default",
    runState: "succeeded",
  },
];

const ARCHIVED: ThreadSummary[] = [
  {
    id: "t-arch-folder",
    folderId: "jabot-app",
    botId: "code",
    botIds: ["code"],
    harnessId: "codex",
    harnesses: ["codex", "claude"],
    title: "Bump dependencies",
    state: "archived",
    foldPolicy: "default",
    runState: "succeeded",
  },
  {
    id: "t-arch-quick",
    folderId: null,
    botId: null,
    botIds: [],
    harnessId: "agy",
    harnesses: ["agy"],
    title: "Quick archived note",
    state: "archived",
    foldPolicy: "default",
    runState: "succeeded",
  },
];

const HOST: HostTarget = { hostId: "local", name: "This Mac", reachable: true };

function renderSidebar(over: Partial<Parameters<typeof Sidebar>[0]> = {}) {
  const props = {
    bots: BOTS,
    folders: FOLDERS,
    unfolderedThreads: UNFOLDERED,
    archivedThreads: ARCHIVED,
    harnesses: HARNESSES,
    unreadThreadIds: new Set(["t-auth", "t-quick"]),
    selection: { view: "bot", botId: "chief" } as Selection,
    inboxCount: 2,
    openPrCount: 1,
    userName: "Jabree Flor",
    hostLine: "",
    onSelectBot: vi.fn(),
    onSelectThread: vi.fn(),
    onOpenBoard: vi.fn(),
    onOpenInbox: vi.fn(),
    onOpenPullRequests: vi.fn(),
    onOpenSchedules: vi.fn(),
    onNewChat: vi.fn(),
    onThreadMenu: vi.fn(),
    ...over,
  };
  return { ...render(<Sidebar {...props} />), props };
}

describe("JAB-017: unfoldered thread visibility in side rail", () => {
  it("shows folderless threads in a No folder group even when no folders are registered", async () => {
    const { props } = renderSidebar({
      folders: [],
      foldersEmpty: true,
      unfolderedThreads: UNFOLDERED,
    });

    expect(
      screen.queryByText(/No folders yet\. Add one to start a code thread/),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "No folder" }),
    ).toBeInTheDocument();
    const quickRow = screen.getByRole("button", { name: /heyyy/ });
    expect(quickRow).toBeInTheDocument();

    // Context menu works identically on folderless threads
    await userEvent.pointer({ keys: "[MouseRight]", target: quickRow });
    expect(props.onThreadMenu).toHaveBeenCalledWith(
      expect.objectContaining({ id: "t-quick", folderId: null }),
      expect.objectContaining({ x: expect.any(Number) }),
      quickRow,
    );

    // Collapsing the No folder group shows its count
    await userEvent.click(screen.getByRole("button", { name: "No folder" }));
    expect(
      screen.queryByRole("button", { name: /heyyy/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^No folder/ }),
    ).toHaveTextContent("1");

    // Plus button starts a new thread without a folder
    await userEvent.click(
      screen.getByRole("button", { name: "New thread without a folder" }),
    );
    expect(props.onNewChat).toHaveBeenCalledWith(null);
  });

  it("shows the empty folders message only when both folders and unfoldered threads are empty", () => {
    renderSidebar({
      folders: [],
      foldersEmpty: true,
      unfolderedThreads: [],
      archivedThreads: [],
    });

    expect(
      screen.getByText(/No folders yet\. Add one to start a code thread/),
    ).toBeInTheDocument();
  });

  it("expands a collapsed No folder group or registered folder on create, branch, and restore", async () => {
    const { rerender, props } = renderSidebar();

    // Collapse "No folder" first
    const noFolderToggle = screen.getByRole("button", { name: /^No folder/ });
    await userEvent.click(noFolderToggle);
    expect(noFolderToggle).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("button", { name: /heyyy/ }),
    ).not.toBeInTheDocument();

    // Create a new folderless thread -> No folder expands automatically
    const createdQuick: ThreadSummary = {
      id: "t-new-quick",
      folderId: null,
      botId: null,
      botIds: [],
      harnessId: "claude",
      harnesses: ["claude"],
      title: "Fresh scratch chat",
      state: "active",
      foldPolicy: "default",
      runState: "queued",
    };
    rerender(
      <Sidebar
        {...props}
        unfolderedThreads={[createdQuick, ...UNFOLDERED]}
        lastCreatedThread={createdQuick}
        selection={{ view: "thread", threadId: createdQuick.id }}
      />,
    );
    expect(screen.getByRole("button", { name: /^No folder/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(
      screen.getByRole("button", { name: /Fresh scratch chat/ }),
    ).toBeInTheDocument();

    // Collapse registered folder "jabot-app" and restore an archived thread into it
    const folderToggle = screen.getByRole("button", { name: /^jabot-app/ });
    await userEvent.click(folderToggle);
    expect(folderToggle).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("button", { name: /Auth migration/ }),
    ).not.toBeInTheDocument();

    const restoredFolderThread: ThreadSummary = {
      ...ARCHIVED[0],
      state: "active",
    };
    const nextFolders = FOLDERS.map((f) =>
      f.id === "jabot-app"
        ? { ...f, threads: [restoredFolderThread, ...f.threads] }
        : f,
    );
    rerender(
      <Sidebar
        {...props}
        folders={nextFolders}
        archivedThreads={ARCHIVED.slice(1)}
        lastCreatedThread={restoredFolderThread}
        selection={{ view: "thread", threadId: restoredFolderThread.id }}
      />,
    );
    expect(screen.getByRole("button", { name: /^jabot-app/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(
      screen.getByRole("button", { name: /Bump dependencies/ }),
    ).toBeInTheDocument();
  });
});

describe("JAB-018: five side-rail thread filters", () => {
  it("supports all five filters with live counts, active chips, empty state, and one-click reset", async () => {
    renderSidebar();

    await userEvent.click(screen.getByRole("button", { name: "Filters" }));
    const bar = screen.getByRole("region", { name: "Thread filters" });

    // 1. Unread filter with live count (t-auth + t-quick = 2)
    const unreadBtn = within(bar).getByRole("button", { name: /Unread/ });
    expect(unreadBtn).toHaveTextContent("2");
    await userEvent.click(unreadBtn);
    expect(
      screen.getByRole("button", { name: /Auth migration/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /heyyy/ })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Sidebar overflow fix/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("2 matches")).toBeInTheDocument();

    // 2. Harness filter composes with Unread (agy matches multi-harness t-auth!)
    await userEvent.selectOptions(
      within(bar).getByLabelText("Filter by harness"),
      "agy",
    );
    expect(
      screen.getByRole("button", { name: /Auth migration/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /heyyy/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("1 match")).toBeInTheDocument();

    // Remove individual active chip
    await userEvent.click(
      screen.getByRole("button", { name: "Remove Antigravity CLI filter" }),
    );
    expect(screen.getByText("2 matches")).toBeInTheDocument();

    // 3. Bot filter ("No bot" matches t-quick)
    await userEvent.selectOptions(
      within(bar).getByLabelText("Filter by bot"),
      NO_BOT_ID,
    );
    expect(screen.getByRole("button", { name: /heyyy/ })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Auth migration/ }),
    ).not.toBeInTheDocument();

    // 4. Project filter ("globnet-sync" + Unread + No bot -> 0 matches empty state!)
    await userEvent.selectOptions(
      within(bar).getByLabelText("Filter by project"),
      "globnet-sync",
    );
    expect(
      screen.getByText("No threads match the active filters."),
    ).toBeInTheDocument();

    // One-click Reset from empty state restores all active threads
    await userEvent.click(
      screen.getByRole("button", { name: "Reset filters" }),
    );
    expect(
      screen.getByRole("button", { name: /Auth migration/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Sidebar overflow fix/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /heyyy/ })).toBeInTheDocument();

    // 5. Archived filter reveals archived foldered + folderless threads
    const archivedBtn = within(bar).getByRole("button", { name: /Archived/ });
    expect(archivedBtn).toHaveTextContent("2");
    await userEvent.click(archivedBtn);
    expect(
      screen.getByRole("button", { name: /Bump dependencies/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Quick archived note/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Auth migration/ }),
    ).not.toBeInTheDocument();

    // Project filter "No folder" on archived threads shows only the folderless archived thread
    await userEvent.selectOptions(
      within(bar).getByLabelText("Filter by project"),
      UNFOLDERED_PROJECT_ID,
    );
    expect(
      screen.getByRole("button", { name: /Quick archived note/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Bump dependencies/ }),
    ).not.toBeInTheDocument();

    // One-click Reset in active bar clears everything
    await userEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(
      screen.getByRole("button", { name: /Auth migration/ }),
    ).toBeInTheDocument();
  });

  it("never silently hides a newly created thread when conflicting filters are active", async () => {
    const newQuickThread: ThreadSummary = {
      id: "t-brand-new",
      folderId: null,
      botId: null,
      botIds: [],
      harnessId: "codex",
      harnesses: ["codex"],
      title: "Brand new scratch",
      state: "active",
      foldPolicy: "default",
      runState: "queued",
    };

    const { rerender, props } = renderSidebar();
    await userEvent.click(screen.getByRole("button", { name: "Filters" }));
    await userEvent.click(screen.getByRole("button", { name: /Archived/ }));
    expect(
      screen.queryByRole("button", { name: /Brand new scratch/ }),
    ).toBeNull();

    rerender(
      <Sidebar
        {...props}
        unfolderedThreads={[newQuickThread, ...UNFOLDERED]}
        lastCreatedThread={newQuickThread}
        selection={{ view: "thread", threadId: "t-brand-new" }}
      />,
    );

    expect(
      screen.getByRole("button", { name: /Brand new scratch/ }),
    ).toBeInTheDocument();
  });

  it("shows an inline banner when the currently selected thread is hidden by active filters", async () => {
    renderSidebar({
      selection: { view: "thread", threadId: "t-overflow" },
    });

    await userEvent.click(screen.getByRole("button", { name: "Filters" }));
    await userEvent.click(screen.getByRole("button", { name: /Unread/ }));

    expect(
      screen.getByText("Current thread hidden by active filters."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(
      screen.getByRole("button", { name: /Sidebar overflow fix/ }),
    ).toBeInTheDocument();
  });

  it("offers Unarchive in ThreadContextMenu for archived threads", async () => {
    const onUnarchive = vi.fn();
    render(
      <ThreadContextMenu
        threadTitle="Bump dependencies"
        threadState="archived"
        position={{ x: 20, y: 20 }}
        onFold={vi.fn()}
        onArchive={vi.fn()}
        onUnarchive={onUnarchive}
        onDelete={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("menuitem", { name: /Unarchive/ }));
    expect(onUnarchive).toHaveBeenCalledTimes(1);
  });

  it("pure filter helpers handle facets, conflicts, and multi-harness matching", () => {
    const t = FOLDERS[0].threads[0];
    expect(
      matchesThreadFilters(
        t,
        { ...EMPTY_THREAD_FILTERS, harnessId: "agy" },
        new Set(),
      ),
    ).toBe(true);
    const cleared = clearConflictingFilters(
      {
        unread: true,
        archived: true,
        harnessId: "codex",
        botId: "chief",
        projectId: UNFOLDERED_PROJECT_ID,
      },
      t,
      new Set(),
    );
    expect(cleared).toEqual(EMPTY_THREAD_FILTERS);

    const facets = computeFilterFacets({
      folders: FOLDERS,
      unfolderedThreads: UNFOLDERED,
      archivedThreads: ARCHIVED,
      filters: EMPTY_THREAD_FILTERS,
      unreadThreadIds: new Set(["t-auth"]),
      bots: BOTS,
      harnesses: HARNESSES,
      query: "",
    });
    expect(facets.unreadCount).toBe(1);
    expect(facets.archivedCount).toBe(2);
    expect(facets.matchedCount).toBe(4);
    expect(
      facets.projectOptions.find((o) => o.id === UNFOLDERED_PROJECT_ID)?.count,
    ).toBe(1);
    expect(facets.botOptions.find((o) => o.id === "chief")?.count).toBe(1);
  });
});

describe("JAB-019: participating harnesses on rail rows and thread headers", () => {
  it("renders paired harness badges on multi-harness side-rail rows with explicit accessible labels", () => {
    renderSidebar();

    const multiRow = screen.getByRole("button", { name: /Auth migration/ });
    const badges = within(multiRow).getByRole("img", {
      name: "Harnesses: Claude Code, Antigravity CLI",
    });
    expect(badges).toHaveAttribute("title", "Claude Code, Antigravity CLI");
    expect(badges.querySelectorAll(".thread-harness-badge")).toHaveLength(2);

    const singleRow = screen.getByRole("button", { name: /heyyy/ });
    const singleBadge = within(singleRow).getByRole("img", {
      name: "Harness: Claude Code",
    });
    expect(singleBadge.querySelectorAll(".thread-harness-badge")).toHaveLength(
      1,
    );
  });

  it("caps rail badges at 3 with a +N overflow count while keeping all names in the accessible label", () => {
    render(
      <ThreadHarnessBadges
        harnessIds={["claude", "codex", "agy", "gemini"]}
        harnesses={HARNESSES}
      />,
    );
    const group = screen.getByRole("img", {
      name: "Harnesses: Claude Code, Codex, Antigravity CLI, Gemini CLI",
    });
    expect(group.querySelectorAll(".thread-harness-badge")).toHaveLength(2);
    expect(group).toHaveTextContent("+2");
  });

  it("renders unambiguous participating harness pills in ThreadView and ChatView headers", () => {
    const { rerender } = render(
      <ThreadView
        thread={FOLDERS[0].threads[0]}
        harnesses={HARNESSES}
        host={HOST}
        items={[]}
        onSend={vi.fn()}
      />,
    );
    const headerGroup = screen.getByRole("group", {
      name: "Participating harnesses: Claude Code, Antigravity CLI",
    });
    expect(within(headerGroup).getByText("Claude Code")).toBeInTheDocument();
    expect(
      within(headerGroup).getByText("Antigravity CLI"),
    ).toBeInTheDocument();

    rerender(
      <ChatView
        bot={BOTS[0]}
        bots={BOTS}
        harnesses={HARNESSES}
        participatingHarnesses={["claude", "codex"]}
        host={HOST}
        items={[]}
        onSend={vi.fn()}
      />,
    );
    const botHeaderGroup = screen.getByRole("group", {
      name: "Participating harnesses: Claude Code, Codex",
    });
    expect(within(botHeaderGroup).getByText("Claude Code")).toBeInTheDocument();
    expect(within(botHeaderGroup).getByText("Codex")).toBeInTheDocument();
  });

  it("deduplicates harness IDs and falls back cleanly for unknown IDs", () => {
    expect(
      threadHarnesses(
        { harnessId: "claude", harnesses: ["claude", "agy", "claude"] },
        ["codex", "agy"],
      ),
    ).toEqual(["claude", "agy", "codex"]);
    expect(harnessLabel("custom-engine", HARNESSES)).toBe("custom-engine");
    const { container } = render(
      <HarnessChipGroup harnessIds={[]} harnesses={HARNESSES} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("uses persisted standing-thread harnesses in LiveChatView even after changing a bot's default harness", async () => {
    const fakeAcp: HarnessCard = {
      ...HARNESSES[0],
      id: "fake-acp",
      label: "Fake ACP",
      accent: "var(--h-codex)",
    };
    const catalog: HarnessCard[] = [...HARNESSES, fakeAcp];
    // Chief's default harness was changed from Fake ACP to Codex, while its
    // persisted standing thread still only ran on Fake ACP.
    const chiefUpdatedDefault: Bot = {
      ...BOTS[0],
      harnessId: "codex",
    };

    const listeners: Array<(n: JsonRpcNotification) => void> = [];
    let currentThread: ThreadStateResult = {
      threadId: "bot-chief",
      title: "Chief",
      state: "active",
      foldPolicy: "default",
      cwd: "/tmp/chief",
      harnessId: "fake-acp",
      harnesses: ["fake-acp"],
      botId: "chief",
      process: {
        connected: false,
        acpState: "idle",
        pendingPermissions: 0,
        resumable: false,
      },
      runs: [],
      unread: 0,
    };
    const client = {
      botThread: vi.fn(async () => currentThread),
      threadState: vi.fn(async () => currentThread),
      threadTranscript: vi.fn(async () => ({
        threadId: "bot-chief",
        headSeq: 0,
        events: [],
        truncated: false,
        queued: [],
      })),
      pendingPermissions: vi.fn(async () => ({ requests: [] })),
      pendingInteractions: vi.fn(async () => ({ requests: [] })),
      onNotification: vi.fn((fn: (n: JsonRpcNotification) => void) => {
        listeners.push(fn);
        return () => {};
      }),
    } as unknown as HostClient;

    render(
      <LiveChatView
        client={client}
        bot={chiefUpdatedDefault}
        bots={[chiefUpdatedDefault, BOTS[1]]}
        harnesses={catalog}
        host={HOST}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Fake ACP")).toBeInTheDocument();
    });
    expect(client.botThread).toHaveBeenCalledTimes(1);
    expect(client.threadState).not.toHaveBeenCalled();
    expect(screen.queryByText("Codex")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: /Participating harnesses/ }),
    ).not.toBeInTheDocument();

    // When a host-side handoff later adds Claude to Chief's standing thread
    // and emits thread/changed, the open header refreshes live via read-only
    // thread/state without re-calling crew/thread.
    currentThread = {
      ...currentThread,
      harnesses: ["fake-acp", "claude"],
    };
    act(() => {
      for (const listener of listeners) {
        listener({
          jsonrpc: "2.0",
          method: THREAD_CHANGED,
          params: {
            hostId: "local",
            threadId: "bot-chief",
            kind: "handoff",
            botId: "chief",
          },
        });
      }
    });

    await waitFor(() => {
      const group = screen.getByRole("group", {
        name: "Participating harnesses: Fake ACP, Claude Code",
      });
      expect(within(group).getByText("Fake ACP")).toBeInTheDocument();
      expect(within(group).getByText("Claude Code")).toBeInTheDocument();
    });
    expect(client.threadState).toHaveBeenCalledWith({ threadId: "bot-chief" });
    expect(client.botThread).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Codex")).not.toBeInTheDocument();
  });

  it("keeps Chief's standing thread archived when archived while LiveChatView is mounted", async () => {
    const listeners: Array<(n: JsonRpcNotification) => void> = [];
    let hostState: ThreadStateResult["state"] = "active";
    const makeThread = (): ThreadStateResult => ({
      threadId: "bot-chief",
      title: "Chief",
      state: hostState,
      foldPolicy: "default",
      cwd: "/tmp/chief",
      harnessId: "claude",
      harnesses: ["claude"],
      botId: "chief",
      process: {
        connected: false,
        acpState: "idle",
        pendingPermissions: 0,
        resumable: false,
      },
      runs: [],
      unread: 0,
    });

    // Mirror the real host contract (standing.rs): `crew/thread` reopens an
    // archived standing thread back to `active`, whereas `thread/state` is
    // strictly read-only.
    const botThread = vi.fn(async () => {
      if (hostState === "archived") {
        hostState = "active";
      }
      return makeThread();
    });
    const threadState = vi.fn(async () => makeThread());

    const client = {
      botThread,
      threadState,
      threadTranscript: vi.fn(async () => ({
        threadId: "bot-chief",
        headSeq: 0,
        events: [],
        truncated: false,
        queued: [],
      })),
      pendingPermissions: vi.fn(async () => ({ requests: [] })),
      pendingInteractions: vi.fn(async () => ({ requests: [] })),
      onNotification: vi.fn((fn: (n: JsonRpcNotification) => void) => {
        listeners.push(fn);
        return () => {};
      }),
    } as unknown as HostClient;

    render(
      <LiveChatView
        client={client}
        bot={BOTS[0]}
        bots={BOTS}
        harnesses={HARNESSES}
        host={HOST}
      />,
    );

    await waitFor(() => {
      expect(botThread).toHaveBeenCalledTimes(1);
    });
    expect(hostState).toBe("active");

    // Archive Chief's standing thread while LiveChatView remains mounted.
    hostState = "archived";
    act(() => {
      for (const listener of listeners) {
        listener({
          jsonrpc: "2.0",
          method: THREAD_CHANGED,
          params: {
            hostId: "local",
            threadId: "bot-chief",
            kind: "archived",
            botId: "chief",
          },
        });
      }
    });

    await waitFor(() => {
      expect(threadState).toHaveBeenCalledWith({ threadId: "bot-chief" });
    });
    // Read-only refresh never calls crew/thread, so the standing thread stays archived.
    expect(botThread).toHaveBeenCalledTimes(1);
    expect(hostState).toBe("archived");
  });

  it("refreshes open side rail folders and open thread headers on host thread/changed notifications", async () => {
    const listeners: Array<(n: JsonRpcNotification) => void> = [];
    let folderResponse: FolderListResult = {
      folders: [
        {
          folderId: "f-demo",
          name: "demo",
          path: "/tmp/demo",
          cwd: "/tmp/demo",
          isGit: true,
          filesToCopy: [],
          sortOrder: 0,
          threads: [],
        },
      ],
      unfolderedThreads: [],
      archivedThreads: [],
    };
    let threadStateResponse: ThreadStateResult = {
      threadId: "t-live",
      title: "Live thread",
      state: "active",
      foldPolicy: "default",
      cwd: "/tmp/demo",
      harnessId: "claude",
      harnesses: ["claude"],
      folderId: "f-demo",
      process: {
        connected: false,
        acpState: "idle",
        pendingPermissions: 0,
        resumable: false,
      },
      runs: [],
      unread: 0,
    };

    const client = {
      listFolders: vi.fn(async () => folderResponse),
      threadState: vi.fn(async () => threadStateResponse),
      threadTranscript: vi.fn(async () => ({
        threadId: "t-live",
        headSeq: 0,
        events: [],
        truncated: false,
        queued: [],
      })),
      pendingPermissions: vi.fn(async () => ({ requests: [] })),
      pendingInteractions: vi.fn(async () => ({ requests: [] })),
      onNotification: vi.fn((fn: (n: JsonRpcNotification) => void) => {
        listeners.push(fn);
        return () => {};
      }),
    } as unknown as HostClient;

    const { result } = renderHook(() => useFolders(client));
    await waitFor(() => {
      expect(result.current.folders?.[0].threads).toHaveLength(0);
    });

    const summary: ThreadSummary = {
      id: "t-live",
      folderId: "f-demo",
      botId: "code",
      botIds: ["code"],
      harnessId: "claude",
      harnesses: ["claude"],
      title: "Live thread",
      state: "active",
      foldPolicy: "default",
      runState: null,
    };
    render(
      <LiveThreadView
        client={client}
        thread={summary}
        harnesses={HARNESSES}
        host={HOST}
      />,
    );
    await waitFor(() => {
      expect(screen.getByText("Claude Code")).toBeInTheDocument();
    });

    // Host creates a Chief-spawned code thread and records Codex on t-live
    folderResponse = {
      ...folderResponse,
      folders: [
        {
          ...folderResponse.folders[0],
          threads: [
            {
              threadId: "code-chief-1",
              folderId: "f-demo",
              botId: "code",
              botIds: ["code", "chief"],
              harnessId: "codex",
              harnesses: ["codex", "claude"],
              title: "Chief spawned job",
              state: "active",
              foldPolicy: "default",
            },
          ],
        },
      ],
    };
    threadStateResponse = {
      ...threadStateResponse,
      harnesses: ["claude", "codex"],
    };

    act(() => {
      for (const listener of listeners) {
        listener({
          jsonrpc: "2.0",
          method: THREAD_CHANGED,
          params: {
            hostId: "local",
            threadId: "t-live",
            kind: "harnesses",
            folderId: "f-demo",
          },
        });
      }
    });

    await waitFor(() => {
      expect(result.current.folders?.[0].threads[0]?.id).toBe("code-chief-1");
      expect(result.current.folders?.[0].threads[0]?.harnesses).toEqual([
        "codex",
        "claude",
      ]);
      expect(result.current.folders?.[0].threads[0]?.botIds).toEqual([
        "code",
        "chief",
      ]);
    });
    await waitFor(() => {
      expect(
        screen.getByRole("group", {
          name: "Participating harnesses: Claude Code, Codex",
        }),
      ).toBeInTheDocument();
    });
  });

  it("clears dropped guards on authoritative reopen, resurface, and archive events", async () => {
    const listeners: Array<(n: JsonRpcNotification) => void> = [];
    const folderThread = {
      threadId: "t-reopen",
      folderId: "f-demo",
      botId: "code",
      botIds: ["code"],
      harnessId: "claude",
      harnesses: ["claude"],
      title: "Reopen me",
      state: "active" as const,
      foldPolicy: "default" as const,
    };
    const unfolderedThread = {
      threadId: "t-fold",
      botId: "chief",
      botIds: ["chief"],
      harnessId: "codex",
      harnesses: ["codex"],
      title: "Resurface me",
      state: "active" as const,
      foldPolicy: "default" as const,
    };
    const archivedThread = {
      threadId: "t-arch",
      folderId: "f-demo",
      botId: "code",
      botIds: ["code"],
      harnessId: "claude",
      harnesses: ["claude"],
      title: "Re-archive me",
      state: "archived" as const,
      foldPolicy: "default" as const,
    };

    let folderResponse: FolderListResult = {
      folders: [
        {
          folderId: "f-demo",
          name: "demo",
          path: "/tmp/demo",
          cwd: "/tmp/demo",
          isGit: true,
          filesToCopy: [],
          sortOrder: 0,
          threads: [folderThread],
        },
      ],
      unfolderedThreads: [unfolderedThread],
      archivedThreads: [archivedThread],
    };

    const client = {
      listFolders: vi.fn(async () => folderResponse),
      onNotification: vi.fn((fn: (n: JsonRpcNotification) => void) => {
        listeners.push(fn);
        return () => {};
      }),
    } as unknown as HostClient;

    const { result } = renderHook(() => useFolders(client));
    await waitFor(() => {
      expect(result.current.folders?.[0].threads.map((t) => t.id)).toEqual([
        "t-reopen",
      ]);
      expect(result.current.unfolderedThreads.map((t) => t.id)).toEqual([
        "t-fold",
      ]);
      expect(result.current.archivedThreads.map((t) => t.id)).toEqual([
        "t-arch",
      ]);
    });

    // 1. Local drop (e.g. archive/fold) followed by host reopen BEFORE any
    // intermediate folder/list omitting `t-reopen` is observed.
    act(() => {
      result.current.dropThread("t-reopen", "active");
    });
    expect(result.current.folders?.[0].threads).toHaveLength(0);

    act(() => {
      for (const listener of listeners) {
        listener({
          jsonrpc: "2.0",
          method: THREAD_CHANGED,
          params: {
            hostId: "local",
            threadId: "t-reopen",
            kind: "reopened",
            folderId: "f-demo",
          },
        });
      }
    });

    await waitFor(() => {
      expect(result.current.folders?.[0].threads.map((t) => t.id)).toEqual([
        "t-reopen",
      ]);
    });

    // 2. Local fold drop followed by INBOX_RESURFACE before an intermediate
    // folded folder/list snapshot is observed.
    act(() => {
      result.current.dropThread("t-fold", "active");
    });
    expect(result.current.unfolderedThreads).toHaveLength(0);

    folderResponse = {
      ...folderResponse,
      unfolderedThreads: [{ ...unfolderedThread, state: "resurfaced" }],
    };
    act(() => {
      for (const listener of listeners) {
        listener({
          jsonrpc: "2.0",
          method: INBOX_RESURFACE,
          params: {
            hostId: "local",
            threadId: "t-fold",
            seq: 1,
            reason: "done",
          },
        });
      }
    });

    await waitFor(() => {
      expect(result.current.unfolderedThreads.map((t) => t.id)).toEqual([
        "t-fold",
      ]);
      expect(result.current.unfolderedThreads[0]?.state).toBe("resurfaced");
    });

    // 3. Symmetric archived guard: local drop from archived followed by host
    // re-archive before an intermediate snapshot without it is observed.
    act(() => {
      result.current.dropThread("t-arch", "archived");
    });
    expect(result.current.archivedThreads).toHaveLength(0);

    act(() => {
      for (const listener of listeners) {
        listener({
          jsonrpc: "2.0",
          method: THREAD_CHANGED,
          params: {
            hostId: "local",
            threadId: "t-arch",
            kind: "archived",
            folderId: "f-demo",
          },
        });
      }
    });

    await waitFor(() => {
      expect(result.current.archivedThreads.map((t) => t.id)).toEqual([
        "t-arch",
      ]);
    });

    // 4. Removal lifecycle events (e.g. folded) must NOT clear the active drop
    // guard while a stale folder/list still lists the dropped row.
    act(() => {
      result.current.dropThread("t-reopen", "active");
    });
    const listCallsBeforeFold = vi.mocked(client.listFolders).mock.calls.length;
    act(() => {
      for (const listener of listeners) {
        listener({
          jsonrpc: "2.0",
          method: THREAD_CHANGED,
          params: {
            hostId: "local",
            threadId: "t-reopen",
            kind: "folded",
            folderId: "f-demo",
          },
        });
      }
    });

    await waitFor(() => {
      expect(vi.mocked(client.listFolders).mock.calls.length).toBeGreaterThan(
        listCallsBeforeFold,
      );
    });
    expect(result.current.folders?.[0].threads).toHaveLength(0);

    // 5. Notification-before-response epoch guard: capturing `lifecycleEpoch()`
    // before an RPC skips `dropThread` when a newer authoritative event for
    // that scope arrived in between, while opposite-scope notifications (like
    // `archived` during a normal archive) still allow dropping the active row.
    act(() => {
      for (const listener of listeners) {
        listener({
          jsonrpc: "2.0",
          method: THREAD_CHANGED,
          params: {
            hostId: "local",
            threadId: "t-reopen",
            kind: "reopened",
            folderId: "f-demo",
          },
        });
      }
    });
    await waitFor(() => {
      expect(result.current.folders?.[0].threads.map((t) => t.id)).toEqual([
        "t-reopen",
      ]);
    });

    const beforeNormalArchive = result.current.lifecycleEpoch();
    act(() => {
      for (const listener of listeners) {
        listener({
          jsonrpc: "2.0",
          method: THREAD_CHANGED,
          params: {
            hostId: "local",
            threadId: "t-reopen",
            kind: "archived",
            folderId: "f-demo",
          },
        });
      }
    });
    let dropped = false;
    act(() => {
      dropped = result.current.dropThread("t-reopen", "active", {
        ifNotSupersededSince: beforeNormalArchive,
      });
    });
    expect(dropped).toBe(true);
    expect(result.current.folders?.[0].threads).toHaveLength(0);

    // Restore row, then verify an intervening `reopened` DOES supersede.
    act(() => {
      for (const listener of listeners) {
        listener({
          jsonrpc: "2.0",
          method: THREAD_CHANGED,
          params: {
            hostId: "local",
            threadId: "t-reopen",
            kind: "reopened",
            folderId: "f-demo",
          },
        });
      }
    });
    await waitFor(() => {
      expect(result.current.folders?.[0].threads.map((t) => t.id)).toEqual([
        "t-reopen",
      ]);
    });

    const beforeRacedArchive = result.current.lifecycleEpoch();
    const listCallsBeforeRaced = vi.mocked(client.listFolders).mock.calls
      .length;
    act(() => {
      for (const listener of listeners) {
        listener({
          jsonrpc: "2.0",
          method: THREAD_CHANGED,
          params: {
            hostId: "local",
            threadId: "t-reopen",
            kind: "reopened",
            folderId: "f-demo",
          },
        });
      }
    });
    act(() => {
      dropped = result.current.dropThread("t-reopen", "active", {
        ifNotSupersededSince: beforeRacedArchive,
      });
    });
    expect(dropped).toBe(false);
    await waitFor(() => {
      expect(vi.mocked(client.listFolders).mock.calls.length).toBeGreaterThan(
        listCallsBeforeRaced,
      );
      expect(result.current.folders?.[0].threads.map((t) => t.id)).toEqual([
        "t-reopen",
      ]);
    });
  });
});

describe("Keyboard focus preservation in side-rail filters", () => {
  it("moves focus to a stable filter control on keyboard Reset and when removing active chips", async () => {
    const user = userEvent.setup();
    renderSidebar();

    // Open filter panel and activate two filters
    const filtersToggle = screen.getByRole("button", { name: "Filters" });
    await user.click(filtersToggle);
    const bar = screen.getByRole("region", { name: "Thread filters" });
    const unreadToggle = within(bar).getByRole("button", { name: /Unread/ });
    await user.click(unreadToggle);
    await user.selectOptions(
      within(bar).getByLabelText("Filter by harness"),
      "claude",
    );

    // Removing the first of two chips by keyboard moves focus to the remaining chip
    const removeUnreadChip = screen.getByRole("button", {
      name: "Remove Unread filter",
    });
    removeUnreadChip.focus();
    await user.keyboard("{Enter}");
    const removeClaudeChip = screen.getByRole("button", {
      name: "Remove Claude Code filter",
    });
    expect(document.activeElement).toBe(removeClaudeChip);

    // Removing the LAST chip while panel is open moves focus to Unread toggle (not body)
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(unreadToggle);
    expect(document.activeElement).not.toBe(document.body);

    // Activating Reset by keyboard while panel is open moves focus to Unread toggle
    await user.click(unreadToggle);
    const resetBtn = screen.getByRole("button", { name: "Reset" });
    resetBtn.focus();
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(unreadToggle);
    expect(document.activeElement).not.toBe(document.body);

    // Activating Reset by keyboard when the panel is collapsed moves focus to Filters toggle
    await user.click(unreadToggle);
    await user.click(
      screen.getByRole("button", { name: "Filters (1 active)" }),
    );
    const collapsedReset = screen.getByRole("button", { name: "Reset" });
    collapsedReset.focus();
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(filtersToggle);
    expect(document.activeElement).not.toBe(document.body);
  });
});
