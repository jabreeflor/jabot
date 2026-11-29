//! In-app Kanban Board state & host persistence hook (JAB-015).
//!
//! Talks to `board/list`, `board/create`, `board/update`, and `board/delete`
//! on the Rust host when connected, and falls back to an in-memory local board
//! (seeded with realistic dev & non-dev fixtures when `fixtures` is true) so
//! preview builds and unit tests stay interactive.

import { useCallback, useEffect, useState } from "react";

import type {
  BoardCard,
  BoardCardDraft,
  BoardPriority,
  BoardStatus,
} from "../components/types";
import type { BoardCardView, BoardUpdateParams, HostClient } from "../host";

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
  /** `null` only while a live host has not answered yet; fixtures fill preview mode. */
  cards: BoardCard[] | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
  create: (draft: BoardCardDraft) => Promise<BoardCard>;
  update: (
    cardId: string,
    patch: Partial<BoardCardDraft>,
  ) => Promise<BoardCard>;
  move: (cardId: string, status: BoardStatus) => Promise<void>;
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
  const reload = useCallback(() => setGeneration((n) => n + 1), []);

  useEffect(() => {
    if (!live) return;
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
    [client, live, localCards],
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
    [client, live],
  );

  const move = useCallback(
    async (cardId: string, status: BoardStatus): Promise<void> => {
      try {
        await update(cardId, { status });
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : String(err));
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
      setLocalCards((prev) => prev.filter((row) => row.id !== cardId));
    },
    [client, live],
  );

  const cards = live ? hostCards : localCards;

  return {
    cards,
    loading,
    error,
    reload,
    create,
    update,
    move,
    remove,
  };
}
