//! Side-rail thread filters (JAB-018): all five filters (unread, archived,
//! harness, bot, project) with live faceted counts, active filter chips, and
//! one-click reset.

import { useEffect, useRef, type RefObject } from "react";

import { ArchiveIcon, CrossIcon } from "./Icon";
import { harnessLabel, threadHarnesses } from "./ThreadHarnesses";
import type {
  Bot,
  FolderWithThreads,
  HarnessCard,
  ThreadSummary,
} from "./types";

/** Synthetic project filter value for folderless ("No folder") threads. */
export const UNFOLDERED_PROJECT_ID = "__unfoldered__";
/** Synthetic bot filter value for direct threads with no associated bot. */
export const NO_BOT_ID = "__none__";

export interface ThreadFilterState {
  unread: boolean;
  archived: boolean;
  harnessId: string | null;
  botId: string | null;
  projectId: string | null;
}

export const EMPTY_THREAD_FILTERS: ThreadFilterState = {
  unread: false,
  archived: false,
  harnessId: null,
  botId: null,
  projectId: null,
};

export function hasActiveFilters(filters: ThreadFilterState): boolean {
  return (
    filters.unread ||
    filters.archived ||
    filters.harnessId !== null ||
    filters.botId !== null ||
    filters.projectId !== null
  );
}

export function activeFilterCount(filters: ThreadFilterState): number {
  let count = 0;
  if (filters.unread) count += 1;
  if (filters.archived) count += 1;
  if (filters.harnessId !== null) count += 1;
  if (filters.botId !== null) count += 1;
  if (filters.projectId !== null) count += 1;
  return count;
}

/** Distinct bots associated with a thread (own `botId` + handoffs). */
export function threadBotIds(thread: ThreadSummary): readonly string[] {
  const result: string[] = [];
  if (thread.botId?.trim()) result.push(thread.botId.trim());
  for (const id of thread.botIds ?? []) {
    const trimmed = id.trim();
    if (trimmed && !result.includes(trimmed)) result.push(trimmed);
  }
  return result;
}

/** Whether a thread matches the active filter set (excluding search query). */
export function matchesThreadFilters(
  thread: ThreadSummary,
  filters: ThreadFilterState,
  unreadThreadIds?: ReadonlySet<string>,
): boolean {
  if (
    filters.archived ? thread.state !== "archived" : thread.state === "archived"
  ) {
    return false;
  }
  if (filters.unread && !(unreadThreadIds?.has(thread.id) ?? false)) {
    return false;
  }
  if (filters.harnessId !== null) {
    if (!threadHarnesses(thread).includes(filters.harnessId)) return false;
  }
  if (filters.botId !== null) {
    const bots = threadBotIds(thread);
    if (filters.botId === NO_BOT_ID) {
      if (bots.length > 0) return false;
    } else if (!bots.includes(filters.botId)) {
      return false;
    }
  }
  if (filters.projectId !== null) {
    if (filters.projectId === UNFOLDERED_PROJECT_ID) {
      if (thread.folderId !== null) return false;
    } else if (thread.folderId !== filters.projectId) {
      return false;
    }
  }
  return true;
}

/**
 * Clear ONLY the filters that would hide a newly created thread so a brand-new
 * session is never silently lost in the side rail (JAB-017, JAB-018).
 */
export function clearConflictingFilters(
  filters: ThreadFilterState,
  thread: ThreadSummary,
  unreadThreadIds?: ReadonlySet<string>,
): ThreadFilterState {
  if (matchesThreadFilters(thread, filters, unreadThreadIds)) return filters;
  const next: ThreadFilterState = { ...filters };
  if (next.archived && thread.state !== "archived") next.archived = false;
  if (next.unread && !(unreadThreadIds?.has(thread.id) ?? false)) {
    next.unread = false;
  }
  if (
    next.harnessId !== null &&
    !threadHarnesses(thread).includes(next.harnessId)
  ) {
    next.harnessId = null;
  }
  if (next.botId !== null) {
    const bots = threadBotIds(thread);
    const botMatch =
      next.botId === NO_BOT_ID ? bots.length === 0 : bots.includes(next.botId);
    if (!botMatch) next.botId = null;
  }
  if (next.projectId !== null) {
    const projectMatch =
      next.projectId === UNFOLDERED_PROJECT_ID
        ? thread.folderId === null
        : thread.folderId === next.projectId;
    if (!projectMatch) next.projectId = null;
  }
  return next;
}

export interface FilterFacetOption {
  id: string;
  label: string;
  count: number;
}

export interface ThreadFilterFacets {
  unreadCount: number;
  archivedCount: number;
  harnessOptions: FilterFacetOption[];
  botOptions: FilterFacetOption[];
  projectOptions: FilterFacetOption[];
  matchedCount: number;
}

/**
 * Compute live faceted counts for all five filters. Each facet evaluates
 * against the remaining active filters so every count predicts what selecting
 * that option will actually display.
 */
export function computeFilterFacets({
  folders,
  unfolderedThreads,
  archivedThreads,
  filters,
  unreadThreadIds,
  bots,
  harnesses,
  query,
}: {
  folders: readonly FolderWithThreads[];
  unfolderedThreads: readonly ThreadSummary[];
  archivedThreads: readonly ThreadSummary[];
  filters: ThreadFilterState;
  unreadThreadIds?: ReadonlySet<string>;
  bots: readonly Bot[];
  harnesses: readonly HarnessCard[];
  query: string;
}): ThreadFilterFacets {
  const folderNames = new Map(
    folders.map((folder) => [folder.id, folder.name]),
  );
  const needle = query.trim().toLowerCase();
  const matchesQuery = (thread: ThreadSummary): boolean => {
    if (!needle) return true;
    if (thread.title.toLowerCase().includes(needle)) return true;
    if (thread.folderId) {
      const name = folderNames.get(thread.folderId);
      if (name && name.toLowerCase().includes(needle)) return true;
    } else if ("no folder".includes(needle)) {
      return true;
    }
    return false;
  };

  const activePool = [
    ...folders.flatMap((folder) => folder.threads),
    ...unfolderedThreads,
  ];
  const archivedPool = [...archivedThreads];
  const currentPool = filters.archived ? archivedPool : activePool;

  const matchedCount = currentPool.filter(
    (thread) =>
      matchesQuery(thread) &&
      matchesThreadFilters(thread, filters, unreadThreadIds),
  ).length;

  const unreadCount = currentPool.filter(
    (thread) =>
      matchesQuery(thread) &&
      matchesThreadFilters(
        thread,
        { ...filters, unread: true },
        unreadThreadIds,
      ),
  ).length;

  const archivedCount = archivedPool.filter(
    (thread) =>
      matchesQuery(thread) &&
      matchesThreadFilters(
        thread,
        { ...filters, archived: true },
        unreadThreadIds,
      ),
  ).length;

  // Harness facet: collect harnesses across both pools + catalog, count in current pool
  const harnessBase = currentPool.filter(
    (thread) =>
      matchesQuery(thread) &&
      matchesThreadFilters(
        thread,
        { ...filters, harnessId: null },
        unreadThreadIds,
      ),
  );
  const harnessCounts = new Map<string, number>();
  for (const thread of harnessBase) {
    for (const id of threadHarnesses(thread)) {
      harnessCounts.set(id, (harnessCounts.get(id) ?? 0) + 1);
    }
  }
  const seenHarnesses = new Set<string>([
    ...harnessCounts.keys(),
    ...activePool.flatMap((t) => threadHarnesses(t)),
    ...archivedPool.flatMap((t) => threadHarnesses(t)),
    ...(filters.harnessId ? [filters.harnessId] : []),
  ]);
  const harnessOrder = new Map(harnesses.map((h, i) => [h.id, i]));
  const harnessOptions: FilterFacetOption[] = [...seenHarnesses]
    .sort((a, b) => {
      const oa = harnessOrder.get(a) ?? Number.MAX_SAFE_INTEGER;
      const ob = harnessOrder.get(b) ?? Number.MAX_SAFE_INTEGER;
      if (oa !== ob) return oa - ob;
      return harnessLabel(a, harnesses).localeCompare(
        harnessLabel(b, harnesses),
      );
    })
    .map((id) => ({
      id,
      label: harnessLabel(id, harnesses),
      count: harnessCounts.get(id) ?? 0,
    }));

  // Bot facet: count bots present on threads + crew bots + "No bot"
  const botBase = currentPool.filter(
    (thread) =>
      matchesQuery(thread) &&
      matchesThreadFilters(
        thread,
        { ...filters, botId: null },
        unreadThreadIds,
      ),
  );
  const botCounts = new Map<string, number>();
  let noBotCount = 0;
  for (const thread of botBase) {
    const associated = threadBotIds(thread);
    if (associated.length === 0) {
      noBotCount += 1;
    } else {
      for (const id of associated) {
        botCounts.set(id, (botCounts.get(id) ?? 0) + 1);
      }
    }
  }
  const botNames = new Map<string, string>();
  for (const bot of bots) botNames.set(bot.id, bot.name);
  if (!botNames.has("code")) botNames.set("code", "Code");
  const seenBots = new Set<string>([
    ...bots.map((bot) => bot.id),
    ...botCounts.keys(),
    ...activePool.flatMap((t) => threadBotIds(t)),
    ...archivedPool.flatMap((t) => threadBotIds(t)),
    ...(filters.botId && filters.botId !== NO_BOT_ID ? [filters.botId] : []),
  ]);
  const botOptions: FilterFacetOption[] = [...seenBots].map((id) => ({
    id,
    label: botNames.get(id) ?? id,
    count: botCounts.get(id) ?? 0,
  }));
  const hasAnyUnbotted =
    noBotCount > 0 ||
    filters.botId === NO_BOT_ID ||
    activePool.some((t) => threadBotIds(t).length === 0) ||
    archivedPool.some((t) => threadBotIds(t).length === 0);
  if (hasAnyUnbotted) {
    botOptions.push({
      id: NO_BOT_ID,
      label: "No bot",
      count: noBotCount,
    });
  }

  // Project / Folder facet: every registered folder + "No folder"
  const projectBase = currentPool.filter(
    (thread) =>
      matchesQuery(thread) &&
      matchesThreadFilters(
        thread,
        { ...filters, projectId: null },
        unreadThreadIds,
      ),
  );
  const projectCounts = new Map<string, number>();
  let unfolderedCount = 0;
  for (const thread of projectBase) {
    if (thread.folderId) {
      projectCounts.set(
        thread.folderId,
        (projectCounts.get(thread.folderId) ?? 0) + 1,
      );
    } else {
      unfolderedCount += 1;
    }
  }
  const projectOptions: FilterFacetOption[] = folders.map((folder) => ({
    id: folder.id,
    label: folder.name,
    count: projectCounts.get(folder.id) ?? 0,
  }));
  const hasAnyUnfoldered =
    unfolderedCount > 0 ||
    filters.projectId === UNFOLDERED_PROJECT_ID ||
    unfolderedThreads.length > 0 ||
    archivedPool.some((t) => t.folderId === null);
  if (hasAnyUnfoldered) {
    projectOptions.push({
      id: UNFOLDERED_PROJECT_ID,
      label: "No folder",
      count: unfolderedCount,
    });
  }

  return {
    unreadCount,
    archivedCount,
    harnessOptions,
    botOptions,
    projectOptions,
    matchedCount,
  };
}

/**
 * Compact collapsible five-filter bar + active chips/counts/reset summary.
 */
export function ThreadFilterBar({
  open,
  filters,
  facets,
  returnFocusRef,
  onChange,
  onReset,
}: {
  open: boolean;
  filters: ThreadFilterState;
  facets: ThreadFilterFacets;
  /** Stable control outside the bar (e.g., the Filters toolbar toggle) to
      receive focus when Reset or removing the last chip unmounts the bar. */
  returnFocusRef?: RefObject<HTMLButtonElement | null>;
  onChange: (next: ThreadFilterState) => void;
  onReset: () => void;
}) {
  const active = hasActiveFilters(filters);
  const unreadButtonRef = useRef<HTMLButtonElement | null>(null);
  const chipRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pendingFocusRef = useRef<"stable" | { chipIndex: number } | null>(null);

  const activeChips: { key: string; label: string; remove: () => void }[] = [];
  if (filters.unread) {
    activeChips.push({
      key: "unread",
      label: "Unread",
      remove: () => onChange({ ...filters, unread: false }),
    });
  }
  if (filters.archived) {
    activeChips.push({
      key: "archived",
      label: "Archived",
      remove: () => onChange({ ...filters, archived: false }),
    });
  }
  if (filters.harnessId !== null) {
    const label =
      facets.harnessOptions.find((o) => o.id === filters.harnessId)?.label ??
      filters.harnessId;
    activeChips.push({
      key: `harness:${filters.harnessId}`,
      label,
      remove: () => onChange({ ...filters, harnessId: null }),
    });
  }
  if (filters.botId !== null) {
    const label =
      facets.botOptions.find((o) => o.id === filters.botId)?.label ??
      filters.botId;
    activeChips.push({
      key: `bot:${filters.botId}`,
      label,
      remove: () => onChange({ ...filters, botId: null }),
    });
  }
  if (filters.projectId !== null) {
    const label =
      facets.projectOptions.find((o) => o.id === filters.projectId)?.label ??
      (filters.projectId === UNFOLDERED_PROJECT_ID
        ? "No folder"
        : filters.projectId);
    activeChips.push({
      key: `project:${filters.projectId}`,
      label,
      remove: () => onChange({ ...filters, projectId: null }),
    });
  }

  // Keep keyboard focus on a stable filter control whenever Reset or removing
  // an active chip unmounts the previously focused button.
  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    pendingFocusRef.current = null;
    if (target !== "stable") {
      const chip = chipRefs.current[target.chipIndex];
      if (chip) {
        chip.focus();
        return;
      }
    }
    const stable = unreadButtonRef.current ?? returnFocusRef?.current ?? null;
    stable?.focus();
  }, [filters, open, returnFocusRef]);

  chipRefs.current.length = activeChips.length;

  if (!open && !active) return null;

  return (
    <div
      id="thread-filter-bar"
      className="thread-filters"
      role="region"
      aria-label="Thread filters"
    >
      {open && (
        <div className="thread-filters-controls">
          <div className="thread-filters-toggles">
            <button
              ref={unreadButtonRef}
              type="button"
              className="filter-toggle-chip"
              aria-pressed={filters.unread}
              onClick={() => onChange({ ...filters, unread: !filters.unread })}
            >
              <span>Unread</span>
              <span className="filter-count">{facets.unreadCount}</span>
            </button>
            <button
              type="button"
              className="filter-toggle-chip"
              aria-pressed={filters.archived}
              onClick={() =>
                onChange({ ...filters, archived: !filters.archived })
              }
            >
              <ArchiveIcon className="filter-chip-ic" />
              <span>Archived</span>
              <span className="filter-count">{facets.archivedCount}</span>
            </button>
          </div>

          <div className="thread-filters-selects">
            <label className="filter-select-wrap">
              <span className="sr-only">Filter by harness</span>
              <select
                className={
                  filters.harnessId !== null
                    ? "filter-select is-active"
                    : "filter-select"
                }
                aria-label="Filter by harness"
                value={filters.harnessId ?? ""}
                onChange={(event) =>
                  onChange({
                    ...filters,
                    harnessId: event.target.value || null,
                  })
                }
              >
                <option value="">Harness</option>
                {facets.harnessOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label} ({option.count})
                  </option>
                ))}
              </select>
            </label>

            <label className="filter-select-wrap">
              <span className="sr-only">Filter by bot</span>
              <select
                className={
                  filters.botId !== null
                    ? "filter-select is-active"
                    : "filter-select"
                }
                aria-label="Filter by bot"
                value={filters.botId ?? ""}
                onChange={(event) =>
                  onChange({
                    ...filters,
                    botId: event.target.value || null,
                  })
                }
              >
                <option value="">Bot</option>
                {facets.botOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label} ({option.count})
                  </option>
                ))}
              </select>
            </label>

            <label className="filter-select-wrap">
              <span className="sr-only">Filter by project</span>
              <select
                className={
                  filters.projectId !== null
                    ? "filter-select is-active"
                    : "filter-select"
                }
                aria-label="Filter by project"
                value={filters.projectId ?? ""}
                onChange={(event) =>
                  onChange({
                    ...filters,
                    projectId: event.target.value || null,
                  })
                }
              >
                <option value="">Project</option>
                {facets.projectOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label} ({option.count})
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      )}

      {active && (
        <div className="thread-filters-active" role="status" aria-live="polite">
          <div className="thread-filters-chips">
            {activeChips.map((chip, index) => (
              <button
                key={chip.key}
                ref={(node) => {
                  chipRefs.current[index] = node;
                }}
                type="button"
                className="active-filter-chip"
                aria-label={`Remove ${chip.label} filter`}
                onClick={() => {
                  pendingFocusRef.current =
                    activeChips.length <= 1
                      ? "stable"
                      : { chipIndex: Math.min(index, activeChips.length - 2) };
                  chip.remove();
                }}
              >
                <span>{chip.label}</span>
                <CrossIcon className="chip-x" />
              </button>
            ))}
          </div>
          <div className="thread-filters-meta">
            <span className="thread-filters-matches">
              {facets.matchedCount}{" "}
              {facets.matchedCount === 1 ? "match" : "matches"}
            </span>
            <button
              type="button"
              className="filter-reset-btn"
              onClick={() => {
                pendingFocusRef.current = "stable";
                onReset();
              }}
            >
              Reset
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
