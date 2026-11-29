/**
 * Thread visibility (JAB-017), five side-rail filters (JAB-018), and
 * participating harness display (JAB-019).
 */
import { render, screen, within } from "@testing-library/react";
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
  HostTarget,
  Selection,
  ThreadSummary,
} from "../components/types";
import { ChatView } from "../views/ChatView";
import { HARNESSES } from "../views/mock-host";
import { ThreadView } from "../views/ThreadView";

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
});
