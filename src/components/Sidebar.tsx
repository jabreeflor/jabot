//! The left rail: top header & utility nav, bot chats, code sessions, and you at the bottom.
//!
//! Search filters the code half only. Six faces are found by looking; a dozen
//! thread titles across four repos are not, and hiding a bot you were about to
//! click would be worse than useless.
//!
//! The rail can close. A closed sidebar is a strip wide enough for the traffic
//! lights and the toggle that opens it again — not gone, because overlay
//! chrome still has to sit on something, and because a control that vanished
//! with the thing it reveals is a trap. After that toggle is focused or
//! hovered, moving into the rail's full width peeks the list open as a
//! flyout; the pin (`open`, localStorage, ⌘B) does not change.

import { useEffect, useMemo, useRef, useState } from "react";

import { BotStrip } from "./BotStrip";
import { FolderList } from "./FolderList";
import { initials } from "./format";
import {
  BellIcon,
  BoardIcon,
  ClockIcon,
  FilterIcon,
  GearIcon,
  PlusIcon,
  PullRequestIcon,
  SearchIcon,
  SidebarIcon,
} from "./Icon";
import type { MenuPosition } from "./ContextMenu";
import {
  EMPTY_THREAD_FILTERS,
  ThreadFilterBar,
  activeFilterCount,
  clearConflictingFilters,
  computeFilterFacets,
  hasActiveFilters,
  matchesThreadFilters,
  type ThreadFilterState,
} from "./ThreadFilters";
import type {
  Bot,
  FolderWithThreads,
  HarnessCard,
  Selection,
  ThreadSummary,
} from "./types";
import { uiScale } from "./uiScale";

/** Matches `--sidebar-w`. jsdom has no stylesheet, so the peek hit-region
    falls back to this rather than treating a missing variable as zero. */
const SIDEBAR_PEEK_W = 310;

function peekWidthPx(node: HTMLElement): number {
  const raw = getComputedStyle(node).getPropertyValue("--sidebar-w").trim();
  const px = Number.parseFloat(raw);
  // A CSS length, compared against pointer (screen) pixels below.
  return (Number.isFinite(px) && px > 0 ? px : SIDEBAR_PEEK_W) * uiScale();
}

/** The full rail, not the collapsed strip: after the toggle is armed, a
    pointer in this rectangle slides the list open. jsdom reports a zero
    rect, so a missing height is treated as unbounded rather than as
    "the pointer is never inside". */
function pointerInSidebarRegion(
  event: { clientX: number; clientY: number },
  rail: HTMLElement,
  width: number,
): boolean {
  const rect = rail.getBoundingClientRect();
  const bottom = rect.height > 0 ? rect.bottom : Number.POSITIVE_INFINITY;
  return (
    event.clientX >= rect.left &&
    event.clientX < rect.left + width &&
    event.clientY >= rect.top &&
    event.clientY <= bottom
  );
}

export function Sidebar({
  bots,
  folders,
  unfolderedThreads = [],
  archivedThreads = [],
  harnesses = [],
  lastCreatedThread = null,
  selection,
  inboxCount,
  actionRequiredCount = 0,
  boardCount = 0,
  openPrCount,
  userName,
  hostLine,
  hostOffline = false,
  leavingThreadIds,
  foldersEmpty = false,
  onFolderSettings,
  onSelectBot,
  onSelectThread,
  onAddBot,
  onOpenBoard,
  onOpenInbox,
  onOpenPullRequests,
  onOpenSchedules,
  onOpenSettings,
  onReconnect,
  onNewChat,
  onThreadMenu,
  onBotMenu,
  unreadThreadIds,
  unreadBotIds,
  menuThreadId = null,
  menuBotId = null,
  open = true,
  onToggle,
}: {
  bots: readonly Bot[];
  folders: readonly FolderWithThreads[];
  /** Active/resurfaced threads that do not belong to any registered folder (JAB-017). */
  unfolderedThreads?: readonly ThreadSummary[];
  /** Archived threads across all folders & folderless sessions (JAB-018). */
  archivedThreads?: readonly ThreadSummary[];
  /** Harness catalog for filter labels and thread row icon badges (JAB-018, JAB-019). */
  harnesses?: readonly HarnessCard[];
  /** Most recently created thread; conflicting filters clear automatically so
      a newly created session is never silently hidden (JAB-017, JAB-018). */
  lastCreatedThread?: ThreadSummary | null;
  selection: Selection;
  inboxCount: number;
  /** Number of items needing direct human action (approvals, questions, failures). */
  actionRequiredCount?: number;
  /** Open (non-done) cards on the in-app Board, shown as a subtle count. */
  boardCount?: number;
  openPrCount: number;
  userName: string;
  /** Transient connection status. Empty once the host is healthy. */
  hostLine: string;
  hostOffline?: boolean;
  leavingThreadIds?: readonly string[];
  /** The host answered, and it has no folders yet — not the same as a host
      that has not answered, which keeps whatever is already on screen. */
  foldersEmpty?: boolean;
  /** Open a registered folder's settings (#16). Absent before a host has
      answered — a fixture folder has nothing the host could update. */
  onFolderSettings?: (folderId: string) => void;
  onSelectBot: (botId: string) => void;
  onSelectThread: (threadId: string) => void;
  /** Chat-first create from the bot list. */
  onAddBot?: () => void;
  onOpenBoard: () => void;
  onOpenInbox: () => void;
  onOpenPullRequests: () => void;
  onOpenSchedules: () => void;
  /** Retry the host handshake after a mid-session disconnect. */
  onReconnect?: () => void;
  /** App-wide preferences and paired devices (#26, #19, #29). Absent before a
      host has answered: a preview build has nothing to set or revoke. */
  onOpenSettings?: () => void;
  /** null = ask which folder; a folder id = start there. */
  onNewChat: (folderId: string | null) => void;
  onThreadMenu: (
    thread: ThreadSummary,
    position: MenuPosition,
    /** The row the menu was raised from — carried through to whatever the
        menu opens, so focus can go back to it (JAB-001). */
    opener?: HTMLElement,
  ) => void;
  /** Open a bot's context menu (JAB-001). Absent: bot rows have no menu. */
  onBotMenu?: (
    bot: Bot,
    position: MenuPosition,
    /** The row the menu was raised from (JAB-001). */
    opener?: HTMLElement,
  ) => void;
  /** Threads with unread bell rows — drawn with a dot (JAB-002). */
  unreadThreadIds?: ReadonlySet<string>;
  /** Bots with unread bell rows on any of their threads (JAB-007). */
  unreadBotIds?: ReadonlySet<string>;
  /** Whose menu is open, so that row stays highlighted under it. */
  menuThreadId?: string | null;
  menuBotId?: string | null;
  /** Whether the rail is showing its list. Default open: a closed sidebar
      on first launch would hide the only way to pick a conversation. */
  open?: boolean;
  /** Hide or show the list. Absent in a story that is not the shell — the
      fixture tests still render a rail, they just do not fold it. */
  onToggle?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] =
    useState<ThreadFilterState>(EMPTY_THREAD_FILTERS);
  const filtersActive = hasActiveFilters(filters);
  const filterBadgeCount = activeFilterCount(filters);
  const lastHandledCreated = useRef<ThreadSummary | null>(null);
  const filterToggleRef = useRef<HTMLButtonElement | null>(null);

  // Never silently hide a newly created or restored thread behind stale
  // filters or search (JAB-017, JAB-018): clear only the filters that conflict
  // with it against the post-action unread state.
  useEffect(() => {
    if (!lastCreatedThread) return;
    if (lastHandledCreated.current === lastCreatedThread) return;
    lastHandledCreated.current = lastCreatedThread;
    setFilters((current) =>
      clearConflictingFilters(current, lastCreatedThread, unreadThreadIds),
    );
    setQuery((current) => {
      const needle = current.trim().toLowerCase();
      if (!needle) return current;
      const folderName = lastCreatedThread.folderId
        ? folders.find((f) => f.id === lastCreatedThread.folderId)?.name
        : "No folder";
      const matches =
        lastCreatedThread.title.toLowerCase().includes(needle) ||
        (folderName?.toLowerCase().includes(needle) ?? false);
      return matches ? current : "";
    });
  }, [lastCreatedThread, unreadThreadIds, folders]);

  const facets = useMemo(
    () =>
      computeFilterFacets({
        folders,
        unfolderedThreads,
        archivedThreads,
        filters,
        unreadThreadIds,
        bots,
        harnesses,
        query,
      }),
    [
      folders,
      unfolderedThreads,
      archivedThreads,
      filters,
      unreadThreadIds,
      bots,
      harnesses,
      query,
    ],
  );

  const { visibleFolders, visibleUnfoldered } = useMemo(
    () =>
      buildVisibleThreadGroups({
        folders,
        unfolderedThreads,
        archivedThreads,
        filters,
        unreadThreadIds,
        query,
      }),
    [
      folders,
      unfolderedThreads,
      archivedThreads,
      filters,
      unreadThreadIds,
      query,
    ],
  );

  const visibleThreadIds = useMemo(
    () =>
      new Set([
        ...visibleFolders.flatMap((folder) => folder.threads.map((t) => t.id)),
        ...visibleUnfoldered.map((thread) => thread.id),
      ]),
    [visibleFolders, visibleUnfoldered],
  );
  const knownThreadIds = useMemo(
    () =>
      new Set([
        ...folders.flatMap((folder) => folder.threads.map((t) => t.id)),
        ...unfolderedThreads.map((thread) => thread.id),
        ...archivedThreads.map((thread) => thread.id),
      ]),
    [folders, unfolderedThreads, archivedThreads],
  );
  const selectedHiddenByFilter =
    selection.view === "thread" &&
    (filtersActive || query.trim().length > 0) &&
    knownThreadIds.has(selection.threadId) &&
    !visibleThreadIds.has(selection.threadId);

  function resetAllFilters(restoreFocus = false) {
    setFilters(EMPTY_THREAD_FILTERS);
    setQuery("");
    if (restoreFocus) {
      filterToggleRef.current?.focus();
    }
  }
  const railRef = useRef<HTMLElement>(null);
  // After a hide click the pointer is still on the toggle. Peeking from
  // that, or from the leave/enter the layout shift synthesizes, would
  // undo the click. Hold until the pointer actually moves.
  const holdPeekAt = useRef<{ x: number; y: number } | null>(null);
  const [armed, setArmed] = useState(false);
  const [peeked, setPeeked] = useState(false);
  // Peek is a flyout, not a pin. `open` is what localStorage and ⌘B own;
  // this only mounts the list over the chat until the pointer leaves.
  const shown = open || peeked;

  useEffect(() => {
    if (!open) return;
    setPeeked(false);
    setArmed(false);
    holdPeekAt.current = null;
  }, [open]);

  function releasedFromHold(event: {
    clientX: number;
    clientY: number;
  }): boolean {
    const hold = holdPeekAt.current;
    if (!hold) return true;
    if (Math.hypot(event.clientX - hold.x, event.clientY - hold.y) < 12) {
      return false;
    }
    holdPeekAt.current = null;
    return true;
  }

  useEffect(() => {
    if (open || !armed) return;

    function onPointerMove(event: PointerEvent) {
      if (!releasedFromHold(event)) return;
      const rail = railRef.current;
      if (!rail) return;
      setPeeked(pointerInSidebarRegion(event, rail, peekWidthPx(rail)));
    }

    window.addEventListener("pointermove", onPointerMove);
    return () => window.removeEventListener("pointermove", onPointerMove);
  }, [open, armed]);

  function armFromAffordance() {
    if (!open) setArmed(true);
  }

  function handleToggle(event: { clientX: number; clientY: number }) {
    if (open) {
      holdPeekAt.current = { x: event.clientX, y: event.clientY };
      setArmed(true);
      setPeeked(false);
    } else {
      setPeeked(false);
      setArmed(false);
      holdPeekAt.current = null;
    }
    onToggle?.();
  }

  const railClass = [
    "sidebar",
    !open ? "is-collapsed" : "",
    peeked ? "is-peeking" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const bellBadgeCount = Math.max(inboxCount, actionRequiredCount);
  const hasActionRequired = actionRequiredCount > 0;
  const bellLabel =
    bellBadgeCount > 0
      ? hasActionRequired
        ? `Notifications — ${bellBadgeCount} waiting (${actionRequiredCount} action required)`
        : `Notifications — ${bellBadgeCount} waiting`
      : "Notifications";

  return (
    <div className={open ? "sidebar-slot" : "sidebar-slot is-collapsed"}>
      <aside
        ref={railRef}
        className={railClass}
        onPointerLeave={() => {
          if (open) return;
          setPeeked(false);
          const active = document.activeElement;
          if (railRef.current?.contains(active)) return;
          setArmed(false);
        }}
      >
        {/* 1. Top Header: rail toggle, search field, bell notification center */}
        <div className="sidebar-search">
          {onToggle && (
            <button
              type="button"
              className="sidebar-toggle"
              aria-expanded={open}
              aria-label={open ? "Hide sidebar" : "Show sidebar"}
              title={open ? "Hide sidebar" : "Show sidebar"}
              onClick={handleToggle}
              onFocus={armFromAffordance}
              onPointerEnter={(event) => {
                if (open || !releasedFromHold(event)) return;
                setArmed(true);
                setPeeked(true);
              }}
            >
              <SidebarIcon />
            </button>
          )}
          {shown && (
            <>
              <div className="field">
                <SearchIcon />
                <input
                  type="search"
                  value={query}
                  placeholder="Search"
                  aria-label="Search threads"
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <button
                type="button"
                className={
                  hasActionRequired ? "sidebar-bell has-urgent" : "sidebar-bell"
                }
                aria-label={bellLabel}
                title={bellLabel}
                aria-current={selection.view === "inbox"}
                onClick={onOpenInbox}
              >
                <BellIcon />
                {bellBadgeCount > 0 && (
                  <span
                    className={
                      hasActionRequired
                        ? "bell-badge urgent"
                        : "bell-badge unread"
                    }
                    aria-hidden="true"
                  >
                    {bellBadgeCount > 99 ? "99+" : bellBadgeCount}
                  </span>
                )}
              </button>
            </>
          )}
        </div>

        {shown && (
          <div className="sidebar-list">
            {/* 1b. Upper Utility Nav Group: Board, Pull requests, Schedules */}
            <nav className="sidebar-utility" aria-label="Workspace utilities">
              <button
                type="button"
                className="nav-row utility-row"
                aria-current={selection.view === "board"}
                aria-label={
                  boardCount > 0 ? `Board — ${boardCount} open` : undefined
                }
                onClick={onOpenBoard}
              >
                <span className="ic">
                  <BoardIcon />
                </span>
                Board
                {boardCount > 0 && (
                  <span className="count" aria-hidden="true">
                    {boardCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                className="nav-row utility-row"
                aria-current={selection.view === "prs"}
                aria-label={
                  openPrCount > 0
                    ? `Pull requests — ${openPrCount} open`
                    : undefined
                }
                onClick={onOpenPullRequests}
              >
                <span className="ic">
                  <PullRequestIcon />
                </span>
                Pull requests
                {openPrCount > 0 && (
                  <span className="count" aria-hidden="true">
                    {openPrCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                className="nav-row utility-row"
                aria-current={selection.view === "schedules"}
                onClick={onOpenSchedules}
              >
                <span className="ic">
                  <ClockIcon />
                </span>
                Schedules
              </button>
            </nav>

            {/* 2. Bot chats Section */}
            <div className="sidebar-section">
              <div className="section-header">Bot chats</div>
              <BotStrip
                bots={bots}
                selection={selection}
                unreadBotIds={unreadBotIds}
                menuBotId={menuBotId}
                onSelectBot={onSelectBot}
                onAddBot={onAddBot}
                onBotMenu={onBotMenu}
              />
            </div>

            {/* 3. Code / Sessions Section */}
            <div className="sidebar-section">
              <div className="section-header section-header-code">
                <span>Code</span>
                <button
                  ref={filterToggleRef}
                  type="button"
                  className={
                    filtersActive || filtersOpen
                      ? "filter-toggle-btn is-active"
                      : "filter-toggle-btn"
                  }
                  aria-expanded={filtersOpen}
                  aria-controls="thread-filter-bar"
                  aria-label={
                    filterBadgeCount > 0
                      ? `Filters (${filterBadgeCount} active)`
                      : "Filters"
                  }
                  onClick={() => setFiltersOpen((was) => !was)}
                >
                  <FilterIcon className="filter-toggle-ic" />
                  <span>Filters</span>
                  {filterBadgeCount > 0 && (
                    <span className="filter-toggle-badge" aria-hidden="true">
                      {filterBadgeCount}
                    </span>
                  )}
                </button>
              </div>

              <button
                type="button"
                className="nav-row new-chat-row"
                aria-current={selection.view === "new-chat"}
                onClick={() => onNewChat(null)}
              >
                <span className="ic">
                  <PlusIcon />
                </span>
                New chat
              </button>

              <ThreadFilterBar
                open={filtersOpen}
                filters={filters}
                facets={facets}
                returnFocusRef={filterToggleRef}
                onChange={setFilters}
                onReset={() => resetAllFilters(false)}
              />

              {selectedHiddenByFilter && (
                <div className="filter-hidden-banner" role="status">
                  <span>Current thread hidden by active filters.</span>
                  <button
                    type="button"
                    className="filter-hidden-show"
                    onClick={() => resetAllFilters(true)}
                  >
                    Show all
                  </button>
                </div>
              )}

              <FolderList
                folders={visibleFolders}
                unfolderedThreads={visibleUnfoldered}
                harnesses={harnesses}
                revealThread={lastCreatedThread}
                selection={selection}
                leavingThreadIds={leavingThreadIds}
                unreadThreadIds={unreadThreadIds}
                menuThreadId={menuThreadId}
                onSelectThread={onSelectThread}
                onNewThread={onNewChat}
                onFolderSettings={onFolderSettings}
                onThreadMenu={onThreadMenu}
              />
              {filtersActive &&
                visibleFolders.length === 0 &&
                visibleUnfoldered.length === 0 && (
                  <div className="page-empty filter-empty">
                    <span>
                      {filters.archived &&
                      !filters.unread &&
                      !filters.harnessId &&
                      !filters.botId &&
                      !filters.projectId &&
                      !query.trim()
                        ? "No archived threads yet."
                        : "No threads match the active filters."}
                    </span>
                    <button
                      type="button"
                      className="filter-empty-reset"
                      onClick={() => resetAllFilters(true)}
                    >
                      Reset filters
                    </button>
                  </div>
                )}
              {!filtersActive &&
                query &&
                visibleFolders.length === 0 &&
                visibleUnfoldered.length === 0 && (
                  <div className="page-empty">No threads match “{query}”.</div>
                )}
              {!filtersActive &&
                !query &&
                foldersEmpty &&
                unfolderedThreads.length === 0 && (
                  <div className="page-empty">
                    No folders yet. Add one to start a code thread in it.
                  </div>
                )}
            </div>
          </div>
        )}

        {shown && (
          <div className="me-row">
            <div className="me-face" aria-hidden="true">
              {initials(userName)}
            </div>
            <div className="who">
              <div className="name">{userName}</div>
              {hostLine && (
                <div className={hostOffline ? "host bad" : "host"}>
                  <span>{hostLine}</span>
                  {hostOffline && onReconnect && (
                    <button
                      type="button"
                      className="host-reconnect"
                      onClick={onReconnect}
                    >
                      Reconnect
                    </button>
                  )}
                </div>
              )}
            </div>
            {onOpenSettings && (
              <button
                type="button"
                className="me-settings"
                aria-label="Settings"
                title="Settings"
                aria-current={selection.view === "settings"}
                onClick={onOpenSettings}
              >
                <GearIcon />
              </button>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

/** Build the visible folder groups & unfoldered list after applying search +
    all five side-rail thread filters (JAB-017, JAB-018). */
function buildVisibleThreadGroups({
  folders,
  unfolderedThreads,
  archivedThreads,
  filters,
  unreadThreadIds,
  query,
}: {
  folders: readonly FolderWithThreads[];
  unfolderedThreads: readonly ThreadSummary[];
  archivedThreads: readonly ThreadSummary[];
  filters: ThreadFilterState;
  unreadThreadIds?: ReadonlySet<string>;
  query: string;
}): {
  visibleFolders: FolderWithThreads[];
  visibleUnfoldered: ThreadSummary[];
} {
  const needle = query.trim().toLowerCase();
  const filtering = hasActiveFilters(filters);

  if (filters.archived) {
    const folderById = new Map(folders.map((folder) => [folder.id, folder]));
    const grouped = new Map<string, ThreadSummary[]>();
    const unfoldered: ThreadSummary[] = [];

    for (const thread of archivedThreads) {
      if (!matchesThreadFilters(thread, filters, unreadThreadIds)) continue;
      const folder = thread.folderId ? folderById.get(thread.folderId) : null;
      const folderMatches =
        needle.length > 0 &&
        (folder
          ? folder.name.toLowerCase().includes(needle)
          : "no folder".includes(needle));
      if (
        needle.length > 0 &&
        !folderMatches &&
        !thread.title.toLowerCase().includes(needle)
      ) {
        continue;
      }
      if (folder) {
        const list = grouped.get(folder.id) ?? [];
        list.push(thread);
        grouped.set(folder.id, list);
      } else {
        unfoldered.push(thread);
      }
    }

    const visibleFolders: FolderWithThreads[] = [];
    for (const folder of folders) {
      const threads = grouped.get(folder.id);
      if (threads && threads.length > 0) {
        visibleFolders.push({ ...folder, threads });
      }
    }
    return { visibleFolders, visibleUnfoldered: unfoldered };
  }

  const visibleFolders: FolderWithThreads[] = [];
  for (const folder of folders) {
    const folderMatchesQuery =
      needle.length > 0 && folder.name.toLowerCase().includes(needle);
    const matchingThreads = folder.threads.filter((thread) => {
      if (!matchesThreadFilters(thread, filters, unreadThreadIds)) return false;
      if (!needle || folderMatchesQuery) return true;
      return thread.title.toLowerCase().includes(needle);
    });
    if (matchingThreads.length > 0 || (!needle && !filtering)) {
      visibleFolders.push({ ...folder, threads: matchingThreads });
    } else if (!filtering && folderMatchesQuery) {
      visibleFolders.push(folder);
    }
  }

  const unfolderedMatchesQuery =
    needle.length > 0 && "no folder".includes(needle);
  const visibleUnfoldered = unfolderedThreads.filter((thread) => {
    if (!matchesThreadFilters(thread, filters, unreadThreadIds)) return false;
    if (!needle || unfolderedMatchesQuery) return true;
    return thread.title.toLowerCase().includes(needle);
  });

  return { visibleFolders, visibleUnfoldered };
}

/**
 * The shell's memory of whether the rail is open. Only an explicit "0" hides
 * it: a missing key, private mode, or garbage must not launch someone into a
 * window with no navigation.
 */
export const SIDEBAR_OPEN_KEY = "jabot.sidebarOpen";

export function loadSidebarOpen(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_OPEN_KEY) !== "0";
  } catch {
    return true;
  }
}

export function saveSidebarOpen(open: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_OPEN_KEY, open ? "1" : "0");
  } catch {
    // Quota / private mode: the session still toggles; the next launch will
    // open, which is the same default as a first run.
  }
}
