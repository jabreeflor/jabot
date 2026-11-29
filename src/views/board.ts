//! In-app Kanban Board state & host persistence hook (JAB-015).
//!
//! Talks to `board/list`, `board/create`, `board/update`, and `board/delete`
//! on the Rust host when connected. In-memory local writes are strictly
//! restricted to preview builds (`fixtures === true`); inside the desktop app
//! (`fixtures === false`), writes are refused until durable SQLite host
//! storage is connected so cards can never silently vanish on connect/reload.

import { useCallback, useEffect, useMemo, useState } from "react";

import type {
  BoardCard,
  BoardCardDraft,
  BoardPriority,
  BoardStatus,
  ThreadState,
  ThreadSummary,
} from "../components/types";
import type {
  BoardCardView,
  BoardUpdateParams,
  HostClient,
  ThreadOverlayState,
  ThreadStateResult,
} from "../host";

export interface BoardColumnSpec {
  id: BoardStatus;
  label: string;
  tone: "backlog" | "ready" | "progress" | "review" | "done";
}

export const BOARD_COLUMNS: readonly BoardColumnSpec[] = [
  { id: "backlog", label: "Backlog", tone: "backlog" },
  { id: "ready", label: "Ready", tone: "ready" },
  { id: "in_progress", label: "In progress", tone: "progress" },
  { id: "in_review", label: "In review", tone: "review" },
  { id: "done", label: "Done", tone: "done" },
];

export const BOARD_CATEGORIES = [
  "Dev",
  "Design",
  "Ops",
  "Personal",
  "Research",
] as const;

export const BOARD_PRIORITIES: readonly BoardPriority[] = ["P1", "P2", "P3"];

export const BOARD_UNAVAILABLE_ERROR =
  "Board storage is unavailable until the host connects.";

export function initialBoardFixtures(): BoardCard[] {
  const now = "2026-08-20T14:00:00.000Z";
  return [
    {
      id: "card-auth",
      title: "Finish session auth migration",
      description:
        "Migrate token store to sliding session cookies and verify refresh edge cases.",
      status: "in_progress",
      category: "Dev",
      priority: "P1",
      linkedThreadId: "auth",
      linkedPrId: "pr-23",
      linkedPrLabel: "jabot-app#23",
      linkedPrUrl: "https://github.com/jabreeflor/jabot-app/pull/23",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "card-design",
      title: "Refine dark & light sidebar contrast",
      description:
        "Audit hover states, section dividers, and unread badge readability at 67% scale.",
      status: "in_review",
      category: "Design",
      priority: "P2",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "card-ops",
      title: "Book Q4 offsite venue & travel",
      description:
        "Compare three shortlisted venues and send deposit invoice to finance.",
      status: "ready",
      category: "Ops",
      priority: "P2",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "card-research",
      title: "Evaluate local embedding models",
      description:
        "Benchmark recall and latency on Apple Silicon for offline note retrieval.",
      status: "backlog",
      category: "Research",
      priority: "P3",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "card-personal",
      title: "Renew passport before autumn trip",
      description:
        "Fill DS-82 renewal form, print photos, and drop off priority envelope.",
      status: "done",
      category: "Personal",
      priority: "P3",
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export interface BoardState {
  /** `null` while a live host has not answered yet or when desktop storage is unavailable. */
  cards: BoardCard[] | null;
  /** True when durable host storage (or preview mode) is ready for writes. */
  ready: boolean;
  /** True inside the desktop app when the host is disconnected/connecting. */
  unavailable: boolean;
  loading: boolean;
  error: string | null;
  reload: () => void;
  create: (draft: BoardCardDraft) => Promise<BoardCard>;
  update: (
    cardId: string,
    patch: Partial<BoardCardDraft>,
  ) => Promise<BoardCard>;
  move: (cardId: string, status: BoardStatus) => Promise<boolean>;
  remove: (cardId: string) => Promise<void>;
}

function fromWire(row: BoardCardView): BoardCard {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    category: row.category,
    priority: row.priority,
    linkedThreadId: row.linkedThreadId,
    linkedPrId: row.linkedPrId,
    linkedPrLabel: row.linkedPrLabel,
    linkedPrUrl: row.linkedPrUrl,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function hasBoardHost(client: HostClient | null): client is HostClient {
  return (
    client !== null &&
    typeof client.listBoardCards === "function" &&
    typeof client.createBoardCard === "function" &&
    typeof client.updateBoardCard === "function" &&
    typeof client.deleteBoardCard === "function"
  );
}

export function useBoard(
  client: HostClient | null,
  fixtures: boolean,
): BoardState {
  const [hostCards, setHostCards] = useState<BoardCard[] | null>(null);
  const [localCards, setLocalCards] = useState<BoardCard[]>(() =>
    fixtures ? initialBoardFixtures() : [],
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);

  const live = hasBoardHost(client);
  const preview = !live && fixtures;
  const ready = live || preview;
  const unavailable = !ready;
  const reload = useCallback(() => setGeneration((n) => n + 1), []);

  useEffect(() => {
    if (!live) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    client
      .listBoardCards()
      .then((res) => {
        if (cancelled) return;
        setHostCards(res.cards.map(fromWire));
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client, live, generation]);

  const create = useCallback(
    async (draft: BoardCardDraft): Promise<BoardCard> => {
      const title = draft.title.trim();
      if (!title) throw new Error("Card title is required.");
      if (live) {
        const created = await client.createBoardCard({
          title,
          description: draft.description.trim(),
          status: draft.status,
          category: draft.category.trim() || "Dev",
          priority: draft.priority,
          linkedThreadId: draft.linkedThreadId ?? undefined,
          linkedPrId: draft.linkedPrId ?? undefined,
          linkedPrLabel: draft.linkedPrLabel ?? undefined,
          linkedPrUrl: draft.linkedPrUrl ?? undefined,
        });
        const card = fromWire(created);
        setHostCards((prev) => (prev ? [...prev, card] : [card]));
        setError(null);
        return card;
      }
      if (!preview) {
        setError(BOARD_UNAVAILABLE_ERROR);
        throw new Error(BOARD_UNAVAILABLE_ERROR);
      }
      const now = new Date().toISOString();
      const card: BoardCard = {
        id: `local-card-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title,
        description: draft.description.trim(),
        status: draft.status,
        category: draft.category.trim() || "Dev",
        priority: draft.priority,
        linkedThreadId: draft.linkedThreadId ?? undefined,
        linkedPrId: draft.linkedPrId ?? undefined,
        linkedPrLabel: draft.linkedPrLabel ?? undefined,
        linkedPrUrl: draft.linkedPrUrl ?? undefined,
        sortOrder: localCards.filter((c) => c.status === draft.status).length,
        createdAt: now,
        updatedAt: now,
      };
      setLocalCards((prev) => [...prev, card]);
      return card;
    },
    [client, live, preview, localCards],
  );

  const update = useCallback(
    async (
      cardId: string,
      patch: Partial<BoardCardDraft>,
    ): Promise<BoardCard> => {
      if (live) {
        const params: BoardUpdateParams = { cardId };
        if (patch.title !== undefined) params.title = patch.title.trim();
        if (patch.description !== undefined) {
          params.description = patch.description.trim();
        }
        if (patch.status !== undefined) params.status = patch.status;
        if (patch.category !== undefined) {
          params.category = patch.category.trim() || "Dev";
        }
        if (patch.priority !== undefined) params.priority = patch.priority;
        if ("linkedThreadId" in patch) {
          params.linkedThreadId = patch.linkedThreadId ?? null;
        }
        if ("linkedPrId" in patch) {
          params.linkedPrId = patch.linkedPrId ?? null;
        }
        if ("linkedPrLabel" in patch) {
          params.linkedPrLabel = patch.linkedPrLabel ?? null;
        }
        if ("linkedPrUrl" in patch) {
          params.linkedPrUrl = patch.linkedPrUrl ?? null;
        }
        const saved = fromWire(await client.updateBoardCard(params));
        setHostCards((prev) =>
          prev ? prev.map((row) => (row.id === cardId ? saved : row)) : [saved],
        );
        setError(null);
        return saved;
      }
      if (!preview) {
        setError(BOARD_UNAVAILABLE_ERROR);
        throw new Error(BOARD_UNAVAILABLE_ERROR);
      }
      let updatedCard: BoardCard | null = null;
      const now = new Date().toISOString();
      setLocalCards((prev) =>
        prev.map((row) => {
          if (row.id !== cardId) return row;
          updatedCard = {
            ...row,
            title: patch.title !== undefined ? patch.title.trim() : row.title,
            description:
              patch.description !== undefined
                ? patch.description.trim()
                : row.description,
            status: patch.status ?? row.status,
            category:
              patch.category !== undefined
                ? patch.category.trim() || "Dev"
                : row.category,
            priority: patch.priority ?? row.priority,
            linkedThreadId:
              "linkedThreadId" in patch
                ? (patch.linkedThreadId ?? undefined)
                : row.linkedThreadId,
            linkedPrId:
              "linkedPrId" in patch
                ? (patch.linkedPrId ?? undefined)
                : row.linkedPrId,
            linkedPrLabel:
              "linkedPrLabel" in patch
                ? (patch.linkedPrLabel ?? undefined)
                : row.linkedPrLabel,
            linkedPrUrl:
              "linkedPrUrl" in patch
                ? (patch.linkedPrUrl ?? undefined)
                : row.linkedPrUrl,
            updatedAt: now,
          };
          return updatedCard;
        }),
      );
      if (!updatedCard) throw new Error("Board card not found.");
      return updatedCard;
    },
    [client, live, preview],
  );

  const move = useCallback(
    async (cardId: string, status: BoardStatus): Promise<boolean> => {
      try {
        await update(cardId, { status });
        return true;
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : String(err));
        return false;
      }
    },
    [update],
  );

  const remove = useCallback(
    async (cardId: string): Promise<void> => {
      if (live) {
        await client.deleteBoardCard({ cardId });
        setHostCards((prev) =>
          prev ? prev.filter((row) => row.id !== cardId) : [],
        );
        setError(null);
        return;
      }
      if (!preview) {
        setError(BOARD_UNAVAILABLE_ERROR);
        throw new Error(BOARD_UNAVAILABLE_ERROR);
      }
      setLocalCards((prev) => prev.filter((row) => row.id !== cardId));
    },
    [client, live, preview],
  );

  const cards = live ? hostCards : preview ? localCards : null;

  return {
    cards,
    ready,
    unavailable,
    loading,
    error,
    reload,
    create,
    update,
    move,
    remove,
  };
}

function overlayToThreadState(state: ThreadOverlayState): ThreadState {
  switch (state) {
    case "folded":
    case "resurfaced":
    case "archived":
      return state;
    default:
      return "active";
  }
}

function summaryFromThreadState(state: ThreadStateResult): ThreadSummary {
  return {
    id: state.threadId,
    folderId: state.folderId ?? null,
    botId: state.botId ?? null,
    harnessId: state.harnessId,
    title: state.title,
    state: overlayToThreadState(state.state),
    foldPolicy: state.foldPolicy,
    runState: state.latestRun?.state ?? null,
  };
}

export interface BoardLinkedThreads {
  /** Known sidebar threads merged with host-resolved folded/archived threads. */
  threads: ThreadSummary[];
  /** Linked thread IDs confirmed deleted or missing on the host. */
  deletedThreadIds: ReadonlySet<string>;
  /** Linked thread IDs currently being queried from the host. */
  resolvingThreadIds: ReadonlySet<string>;
}

/**
 * Resolve Board cards' linked threads beyond the active sidebar rows.
 *
 * `folder/list` hides folded and archived threads by design, so looking up a
 * linked session only in sidebar rows drops its title and live status the
 * moment it is folded or archived. This hook queries `thread/state` for any
 * linked thread absent from `knownThreads`, preserving folded/archived
 * activity and distinguishing deleted threads without mutating card status.
 */
export function useBoardLinkedThreads(
  client: HostClient | null,
  cards: readonly BoardCard[] | null,
  knownThreads: readonly ThreadSummary[],
  refreshKey = 0,
): BoardLinkedThreads {
  const [resolved, setResolved] = useState<ReadonlyMap<string, ThreadSummary>>(
    () => new Map(),
  );
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [resolvingIds, setResolvingIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const knownIdSet = useMemo(
    () => new Set(knownThreads.map((t) => t.id)),
    [knownThreads],
  );

  const missingIds = useMemo(() => {
    if (!cards) return [] as string[];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const card of cards) {
      const id = card.linkedThreadId;
      if (!id || knownIdSet.has(id) || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out.sort();
  }, [cards, knownIdSet]);

  const missingKey = missingIds.join("\0");

  useEffect(() => {
    if (
      !client ||
      typeof client.threadState !== "function" ||
      missingIds.length === 0
    ) {
      setResolvingIds((prev) => (prev.size === 0 ? prev : new Set()));
      if (missingIds.length === 0) {
        setResolved((prev) => (prev.size === 0 ? prev : new Map()));
        setDeletedIds((prev) => (prev.size === 0 ? prev : new Set()));
      }
      return;
    }

    let cancelled = false;
    setResolvingIds(new Set(missingIds));

    void Promise.all(
      missingIds.map(async (threadId) => {
        try {
          const state = await client.threadState({ threadId });
          if (state.state === "deleted" || Boolean(state.deletedAt)) {
            return { threadId, summary: null as ThreadSummary | null };
          }
          return { threadId, summary: summaryFromThreadState(state) };
        } catch {
          return { threadId, summary: null as ThreadSummary | null };
        }
      }),
    ).then((results) => {
      if (cancelled) return;
      const nextResolved = new Map<string, ThreadSummary>();
      const nextDeleted = new Set<string>();
      for (const { threadId, summary } of results) {
        if (summary) nextResolved.set(threadId, summary);
        else nextDeleted.add(threadId);
      }
      setResolved(nextResolved);
      setDeletedIds(nextDeleted);
      setResolvingIds(new Set());
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, missingKey, refreshKey]);

  const threads = useMemo(() => {
    if (resolved.size === 0) return [...knownThreads];
    const merged = [...knownThreads];
    for (const [id, summary] of resolved.entries()) {
      if (!knownIdSet.has(id)) merged.push(summary);
    }
    return merged;
  }, [knownThreads, knownIdSet, resolved]);

  return {
    threads,
    deletedThreadIds: deletedIds,
    resolvingThreadIds: resolvingIds,
  };
}
