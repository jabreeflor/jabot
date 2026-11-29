//! In-app Kanban Board (JAB-015).
//!
//! Linear-inspired five-column task board (`Backlog`, `Ready`, `In progress`,
//! `In review`, `Done`) supporting both dev and non-dev work (`Dev`, `Design`,
//! `Ops`, `Personal`, `Research`, etc.). Cards may link to an existing Jabot
//! thread and/or Pull Request to show live activity without ever silently
//! changing the card's explicit column status.

import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";

import {
  CodeSessionIcon,
  PlusIcon,
  PullRequestIcon,
  PullRequestMergedIcon,
  SearchIcon,
} from "../components/Icon";
import { FieldLabel, Modal } from "../components/Modal";
import { prTag, threadStatus } from "../components/status";
import type {
  BoardCard,
  BoardCardDraft,
  BoardPriority,
  BoardStatus,
  PullRequest,
  ThreadSummary,
} from "../components/types";
import { BOARD_CATEGORIES, BOARD_COLUMNS, BOARD_PRIORITIES } from "./board";
import { resolvePullRequest } from "./pulls";

type EditorMode =
  | { open: false }
  | { open: true; mode: "create"; initialStatus: BoardStatus }
  | { open: true; mode: "edit"; card: BoardCard };

export function BoardView({
  cards,
  threads = [],
  deletedThreadIds,
  resolvingThreadIds,
  pullRequests = [],
  pullsLoading = false,
  loading = false,
  unavailable = false,
  unavailableMessage = null,
  onReconnect,
  error = null,
  onCreate,
  onUpdate,
  onMove,
  onDelete,
  onOpenThread,
  onOpenPullRequests,
}: {
  cards: readonly BoardCard[];
  threads?: readonly ThreadSummary[];
  /** Linked thread IDs confirmed deleted or missing on the host. */
  deletedThreadIds?: ReadonlySet<string>;
  /** Linked thread IDs currently being queried from the host. */
  resolvingThreadIds?: ReadonlySet<string>;
  pullRequests?: readonly PullRequest[];
  /** True while the host's PR list is still loading for the first time. */
  pullsLoading?: boolean;
  loading?: boolean;
  /** True on desktop builds before SQLite host storage is ready. */
  unavailable?: boolean;
  unavailableMessage?: string | null;
  onReconnect?: () => void;
  error?: string | null;
  onCreate: (draft: BoardCardDraft) => Promise<unknown>;
  onUpdate: (
    cardId: string,
    patch: Partial<BoardCardDraft>,
  ) => Promise<unknown>;
  onMove: (cardId: string, status: BoardStatus) => Promise<boolean | void>;
  onDelete: (cardId: string) => Promise<void>;
  onOpenThread: (threadId: string) => void;
  onOpenPullRequests: (prId?: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [editor, setEditor] = useState<EditorMode>({ open: false });
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropColumn, setDropColumn] = useState<BoardStatus | null>(null);

  const selectRefs = useRef(new Map<string, HTMLSelectElement>());
  const pendingFocusRef = useRef<{
    cardId: string;
    targetStatus: BoardStatus;
  } | null>(null);

  // Restore focus to a moved card's status select after React mounts it in the
  // destination column, and scroll the moved card into view across the
  // horizontally scrolling board (including at 900x600 minimum viewport).
  useLayoutEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    const moved = cards.find((card) => card.id === pending.cardId);
    if (!moved || moved.status !== pending.targetStatus) return;
    pendingFocusRef.current = null;
    const selectEl = selectRefs.current.get(pending.cardId);
    if (!selectEl) return;
    selectEl.focus({ preventScroll: true });
    const cardEl = selectEl.closest(".board-card") ?? selectEl;
    if (typeof cardEl.scrollIntoView === "function") {
      cardEl.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [cards]);

  const availableCategories = useMemo(() => {
    const known = new Set<string>(BOARD_CATEGORIES);
    for (const card of cards) {
      if (card.category.trim()) known.add(card.category.trim());
    }
    return [...known];
  }, [cards]);

  const threadById = useMemo(
    () => new Map(threads.map((thread) => [thread.id, thread])),
    [threads],
  );

  const filteredCards = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return cards.filter((card) => {
      if (categoryFilter !== "all" && card.category !== categoryFilter) {
        return false;
      }
      if (priorityFilter !== "all" && card.priority !== priorityFilter) {
        return false;
      }
      if (!needle) return true;
      return (
        card.title.toLowerCase().includes(needle) ||
        card.description.toLowerCase().includes(needle) ||
        card.category.toLowerCase().includes(needle) ||
        (card.linkedPrLabel?.toLowerCase().includes(needle) ?? false)
      );
    });
  }, [cards, categoryFilter, priorityFilter, query]);

  const cardsByStatus = useMemo(() => {
    const map = new Map<BoardStatus, BoardCard[]>();
    for (const col of BOARD_COLUMNS) map.set(col.id, []);
    for (const card of filteredCards) {
      map.get(card.status)?.push(card);
    }
    return map;
  }, [filteredCards]);

  function handleDragStart(event: DragEvent<HTMLElement>, cardId: string) {
    if (unavailable) return;
    setDraggingId(cardId);
    event.dataTransfer.setData("text/plain", cardId);
    event.dataTransfer.effectAllowed = "move";
  }

  function handleDragOver(event: DragEvent<HTMLElement>, status: BoardStatus) {
    if (unavailable) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dropColumn !== status) setDropColumn(status);
  }

  function handleDrop(event: DragEvent<HTMLElement>, status: BoardStatus) {
    if (unavailable) return;
    event.preventDefault();
    const cardId = draggingId ?? event.dataTransfer.getData("text/plain");
    setDraggingId(null);
    setDropColumn(null);
    if (!cardId) return;
    const card = cards.find((row) => row.id === cardId);
    if (!card || card.status === status) return;
    void onMove(cardId, status);
  }

  function handleDragEnd() {
    setDraggingId(null);
    setDropColumn(null);
  }

  function handleStatusMove(card: BoardCard, nextStatus: BoardStatus) {
    if (unavailable || nextStatus === card.status) return;
    pendingFocusRef.current = { cardId: card.id, targetStatus: nextStatus };
    void Promise.resolve(onMove(card.id, nextStatus)).then(
      (ok) => {
        if (ok === false) pendingFocusRef.current = null;
      },
      () => {
        pendingFocusRef.current = null;
      },
    );
  }

  const openCount = cards.filter((card) => card.status !== "done").length;

  return (
    <div className="view board-view">
      <div className="board-header">
        <div className="board-title-row">
          <div>
            <h1>Board</h1>
            <p>
              Track dev and non-dev tasks alongside linked sessions and PRs —
              status stays explicit.
            </p>
          </div>
          <div className="board-header-actions">
            <span className="board-summary-pill">
              {openCount} open · {cards.length} total
            </span>
            <button
              type="button"
              className="btn primary board-new-btn"
              disabled={unavailable}
              onClick={() =>
                setEditor({
                  open: true,
                  mode: "create",
                  initialStatus: "ready",
                })
              }
            >
              <PlusIcon />
              New card
            </button>
          </div>
        </div>

        <div className="board-toolbar" role="region" aria-label="Board filters">
          <div className="board-search">
            <SearchIcon />
            <input
              type="search"
              value={query}
              placeholder="Filter cards…"
              aria-label="Filter board cards"
              disabled={unavailable}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>

          <div
            className="board-cat-pills"
            role="group"
            aria-label="Filter by category"
          >
            <button
              type="button"
              className="board-filter-pill"
              aria-pressed={categoryFilter === "all"}
              disabled={unavailable}
              onClick={() => setCategoryFilter("all")}
            >
              All
            </button>
            {availableCategories.map((cat) => (
              <button
                key={cat}
                type="button"
                className="board-filter-pill"
                aria-pressed={categoryFilter === cat}
                disabled={unavailable}
                onClick={() => setCategoryFilter(cat)}
              >
                {cat}
              </button>
            ))}
          </div>

          <label className="board-priority-filter">
            <span className="sr-only">Filter by priority</span>
            <select
              aria-label="Filter by priority"
              value={priorityFilter}
              disabled={unavailable}
              onChange={(event) => setPriorityFilter(event.target.value)}
            >
              <option value="all">All priorities</option>
              {BOARD_PRIORITIES.map((priority) => (
                <option key={priority} value={priority}>
                  {priority}
                </option>
              ))}
            </select>
          </label>
        </div>

        {error && (
          <div className="board-error" role="alert">
            {error}
          </div>
        )}
      </div>

      {unavailable ? (
        <div className="board-unavailable" role="status">
          <strong>Host storage unavailable</strong>
          <p>
            {unavailableMessage ??
              "Connecting to the host database. Cards cannot be created or edited until durable storage is ready."}
          </p>
          {onReconnect && (
            <button type="button" className="btn primary" onClick={onReconnect}>
              Reconnect
            </button>
          )}
        </div>
      ) : loading && cards.length === 0 ? (
        <div className="board-loading">Loading board…</div>
      ) : (
        <div className="board-columns-scroll">
          <div className="board-columns">
            {BOARD_COLUMNS.map((col) => {
              const colCards = cardsByStatus.get(col.id) ?? [];
              const isDropTarget = dropColumn === col.id;
              return (
                <section
                  key={col.id}
                  className={
                    isDropTarget ? "board-col is-drop-target" : "board-col"
                  }
                  aria-label={`${col.label} column`}
                  onDragOver={(event) => handleDragOver(event, col.id)}
                  onDragLeave={() => {
                    if (dropColumn === col.id) setDropColumn(null);
                  }}
                  onDrop={(event) => handleDrop(event, col.id)}
                >
                  <header className="board-col-head">
                    <span
                      className={`board-col-dot tone-${col.tone}`}
                      aria-hidden="true"
                    />
                    <h2>{col.label}</h2>
                    <span className="board-col-count">{colCards.length}</span>
                    <button
                      type="button"
                      className="board-col-add"
                      aria-label={`Add card to ${col.label}`}
                      title={`Add card to ${col.label}`}
                      disabled={unavailable}
                      onClick={() =>
                        setEditor({
                          open: true,
                          mode: "create",
                          initialStatus: col.id,
                        })
                      }
                    >
                      <PlusIcon />
                    </button>
                  </header>

                  <div className="board-col-cards">
                    {colCards.length === 0 ? (
                      <div className="board-col-empty">No cards</div>
                    ) : (
                      colCards.map((card) => {
                        const linkedThread = card.linkedThreadId
                          ? threadById.get(card.linkedThreadId)
                          : undefined;
                        const threadResolving = Boolean(
                          card.linkedThreadId &&
                          resolvingThreadIds?.has(card.linkedThreadId),
                        );
                        const threadUnavailable = Boolean(
                          card.linkedThreadId &&
                          !linkedThread &&
                          !threadResolving &&
                          (deletedThreadIds === undefined ||
                            deletedThreadIds.has(card.linkedThreadId)),
                        );
                        const hasPrLink = Boolean(
                          card.linkedPrId ||
                          card.linkedPrLabel ||
                          card.linkedPrUrl,
                        );
                        const linkedPr = hasPrLink
                          ? resolvePullRequest(pullRequests, {
                              id: card.linkedPrId,
                              url: card.linkedPrUrl,
                              label: card.linkedPrLabel,
                            })
                          : undefined;
                        const prUnavailable = Boolean(
                          hasPrLink && !linkedPr && !pullsLoading,
                        );
                        const tStatus = linkedThread
                          ? threadStatus(linkedThread)
                          : null;
                        const pTag = linkedPr ? prTag(linkedPr) : null;

                        return (
                          <article
                            key={card.id}
                            className={
                              draggingId === card.id
                                ? "board-card is-dragging"
                                : "board-card"
                            }
                            draggable={!unavailable}
                            onDragStart={(event) =>
                              handleDragStart(event, card.id)
                            }
                            onDragEnd={handleDragEnd}
                          >
                            <div className="board-card-top">
                              <span
                                className={`board-priority priority-${card.priority.toLowerCase()}`}
                              >
                                {card.priority}
                              </span>
                              <span
                                className={`board-category cat-${card.category.toLowerCase().replace(/[^a-z0-9]/g, "-")}`}
                              >
                                {card.category}
                              </span>
                              <select
                                ref={(node) => {
                                  if (node) {
                                    selectRefs.current.set(card.id, node);
                                  } else {
                                    selectRefs.current.delete(card.id);
                                  }
                                }}
                                className="board-card-move"
                                aria-label={`Status for ${card.title}`}
                                value={card.status}
                                disabled={unavailable}
                                onChange={(event) => {
                                  handleStatusMove(
                                    card,
                                    event.target.value as BoardStatus,
                                  );
                                }}
                              >
                                {BOARD_COLUMNS.map((opt) => (
                                  <option key={opt.id} value={opt.id}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <button
                              type="button"
                              className="board-card-title"
                              disabled={unavailable}
                              onClick={() =>
                                setEditor({ open: true, mode: "edit", card })
                              }
                            >
                              {card.title}
                            </button>

                            {card.description && (
                              <p className="board-card-desc">
                                {card.description}
                              </p>
                            )}

                            {(card.linkedThreadId || hasPrLink) && (
                              <div className="board-card-links">
                                {card.linkedThreadId &&
                                  (linkedThread ? (
                                    <button
                                      type="button"
                                      className="board-link-chip"
                                      onClick={() =>
                                        onOpenThread(card.linkedThreadId!)
                                      }
                                      title="Open linked session"
                                    >
                                      <CodeSessionIcon />
                                      <span className="board-link-text">
                                        {linkedThread.title}
                                      </span>
                                      {tStatus && (
                                        <span
                                          className={`board-live-pill tone-${tStatus.tone}`}
                                        >
                                          {tStatus.label}
                                        </span>
                                      )}
                                    </button>
                                  ) : threadResolving ? (
                                    <div className="board-link-chip is-unavailable">
                                      <CodeSessionIcon />
                                      <span className="board-link-text">
                                        {card.linkedThreadId}
                                      </span>
                                      <span className="board-live-pill tone-quiet">
                                        Checking…
                                      </span>
                                    </div>
                                  ) : threadUnavailable ? (
                                    <div
                                      className="board-link-chip is-unavailable"
                                      title="Linked session was deleted"
                                    >
                                      <CodeSessionIcon />
                                      <span className="board-link-text">
                                        {card.linkedThreadId}
                                      </span>
                                      <span className="board-live-pill tone-quiet">
                                        Session deleted
                                      </span>
                                      {!unavailable && (
                                        <button
                                          type="button"
                                          className="board-link-clear"
                                          aria-label={`Clear deleted session link on ${card.title}`}
                                          onClick={() => {
                                            void onUpdate(card.id, {
                                              linkedThreadId: null,
                                            });
                                          }}
                                        >
                                          Clear
                                        </button>
                                      )}
                                    </div>
                                  ) : null)}

                                {hasPrLink &&
                                  (linkedPr ? (
                                    <button
                                      type="button"
                                      className="board-link-chip"
                                      onClick={() =>
                                        onOpenPullRequests(linkedPr.id)
                                      }
                                      title={`Open ${linkedPr.repo}#${linkedPr.number}`}
                                    >
                                      {linkedPr.status === "merged" ? (
                                        <PullRequestMergedIcon />
                                      ) : (
                                        <PullRequestIcon />
                                      )}
                                      <span className="board-link-text">
                                        {linkedPr.repo}#{linkedPr.number}
                                      </span>
                                      {pTag && (
                                        <span
                                          className={`board-live-pill pr-${pTag.tone}`}
                                        >
                                          {pTag.label}
                                        </span>
                                      )}
                                    </button>
                                  ) : pullsLoading ? (
                                    <div className="board-link-chip is-unavailable">
                                      <PullRequestIcon />
                                      <span className="board-link-text">
                                        {card.linkedPrLabel ?? card.linkedPrId}
                                      </span>
                                      <span className="board-live-pill tone-quiet">
                                        Checking…
                                      </span>
                                    </div>
                                  ) : prUnavailable ? (
                                    <div
                                      className="board-link-chip is-unavailable"
                                      title="Linked pull request is unavailable"
                                    >
                                      <PullRequestIcon />
                                      <span className="board-link-text">
                                        {card.linkedPrLabel ?? card.linkedPrId}
                                      </span>
                                      <span className="board-live-pill tone-quiet">
                                        PR unavailable
                                      </span>
                                      {!unavailable && (
                                        <button
                                          type="button"
                                          className="board-link-clear"
                                          aria-label={`Clear unavailable PR link on ${card.title}`}
                                          onClick={() => {
                                            void onUpdate(card.id, {
                                              linkedPrId: null,
                                              linkedPrLabel: null,
                                              linkedPrUrl: null,
                                            });
                                          }}
                                        >
                                          Clear
                                        </button>
                                      )}
                                    </div>
                                  ) : null)}
                              </div>
                            )}
                          </article>
                        );
                      })
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}

      {editor.open && !unavailable && (
        <BoardCardModal
          mode={editor.mode}
          initialStatus={
            editor.mode === "create" ? editor.initialStatus : editor.card.status
          }
          card={editor.mode === "edit" ? editor.card : null}
          threads={threads}
          pullRequests={pullRequests}
          categories={availableCategories}
          onSave={async (draft) => {
            if (editor.mode === "create") {
              await onCreate(draft);
            } else {
              await onUpdate(editor.card.id, draft);
            }
            setEditor({ open: false });
          }}
          onDelete={
            editor.mode === "edit"
              ? async () => {
                  await onDelete(editor.card.id);
                  setEditor({ open: false });
                }
              : undefined
          }
          onClose={() => setEditor({ open: false })}
        />
      )}
    </div>
  );
}

type SelectedPrRef = {
  id: string;
  label: string | null;
  url: string | null;
};

function BoardCardModal({
  mode,
  initialStatus,
  card,
  threads,
  pullRequests,
  categories,
  onSave,
  onDelete,
  onClose,
}: {
  mode: "create" | "edit";
  initialStatus: BoardStatus;
  card: BoardCard | null;
  threads: readonly ThreadSummary[];
  pullRequests: readonly PullRequest[];
  categories: readonly string[];
  onSave: (draft: BoardCardDraft) => Promise<void>;
  onDelete?: () => Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(card?.title ?? "");
  const [description, setDescription] = useState(card?.description ?? "");
  const [status, setStatus] = useState<BoardStatus>(
    card?.status ?? initialStatus,
  );
  const [category, setCategory] = useState(card?.category ?? "Dev");
  const [priority, setPriority] = useState<BoardPriority>(
    card?.priority ?? "P2",
  );
  const [linkedThreadId, setLinkedThreadId] = useState(
    card?.linkedThreadId ?? "",
  );
  const [selectedPr, setSelectedPr] = useState<SelectedPrRef | null>(() => {
    if (!card) return null;
    const hasPrLink = Boolean(
      card.linkedPrId || card.linkedPrLabel || card.linkedPrUrl,
    );
    if (!hasPrLink) return null;
    const resolved = resolvePullRequest(pullRequests, {
      id: card.linkedPrId,
      url: card.linkedPrUrl,
      label: card.linkedPrLabel,
    });
    if (resolved) {
      return {
        id: resolved.id,
        label: `${resolved.repo}#${resolved.number}`,
        url: resolved.url,
      };
    }
    return {
      id: card.linkedPrId ?? card.linkedPrLabel ?? card.linkedPrUrl ?? "",
      label: card.linkedPrLabel ?? null,
      url: card.linkedPrUrl ?? null,
    };
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const resolvedSelectedPr = selectedPr
    ? resolvePullRequest(pullRequests, selectedPr)
    : undefined;
  const selectedPrValue = resolvedSelectedPr?.id ?? selectedPr?.id ?? "";

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!title.trim()) {
      setFormError("Give this card a title.");
      return;
    }
    setSaving(true);
    setFormError(null);
    const pr = selectedPr
      ? resolvePullRequest(pullRequests, selectedPr)
      : undefined;
    try {
      await onSave({
        title: title.trim(),
        description: description.trim(),
        status,
        category: category.trim() || "Dev",
        priority,
        linkedThreadId: linkedThreadId || null,
        linkedPrId: pr ? pr.id : (selectedPr?.id ?? null),
        linkedPrLabel: pr
          ? `${pr.repo}#${pr.number}`
          : selectedPr
            ? (selectedPr.label ?? selectedPr.id)
            : null,
        linkedPrUrl: pr ? pr.url : (selectedPr?.url ?? null),
      });
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  }

  async function handleConfirmDelete() {
    if (!onDelete) return;
    setSaving(true);
    setFormError(null);
    try {
      await onDelete();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  }

  return (
    <Modal
      title={mode === "create" ? "New board card" : "Edit board card"}
      onClose={onClose}
    >
      <form
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
      >
        <FieldLabel htmlFor="board-card-title">Title</FieldLabel>
        <input
          id="board-card-title"
          type="text"
          value={title}
          placeholder="e.g. Ship auth migration or Book Q4 offsite"
          aria-invalid={Boolean(formError && !title.trim())}
          onChange={(event) => setTitle(event.target.value)}
        />

        <FieldLabel htmlFor="board-card-desc">
          Description &amp; notes
        </FieldLabel>
        <textarea
          id="board-card-desc"
          value={description}
          placeholder="Optional context, checklist, or acceptance notes…"
          onChange={(event) => setDescription(event.target.value)}
        />

        <div className="board-modal-row">
          <div>
            <FieldLabel htmlFor="board-card-status">Status</FieldLabel>
            <select
              id="board-card-status"
              value={status}
              onChange={(event) => setStatus(event.target.value as BoardStatus)}
            >
              {BOARD_COLUMNS.map((col) => (
                <option key={col.id} value={col.id}>
                  {col.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <FieldLabel htmlFor="board-card-category">Category</FieldLabel>
            <select
              id="board-card-category"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        <FieldLabel>Priority</FieldLabel>
        <div
          className="board-priority-group"
          role="group"
          aria-label="Card priority"
        >
          {BOARD_PRIORITIES.map((p) => (
            <button
              key={p}
              type="button"
              className="toolchip"
              aria-pressed={priority === p}
              onClick={() => setPriority(p)}
            >
              {p}
            </button>
          ))}
        </div>

        <FieldLabel htmlFor="board-card-thread">Linked session</FieldLabel>
        <select
          id="board-card-thread"
          value={linkedThreadId}
          onChange={(event) => setLinkedThreadId(event.target.value)}
        >
          <option value="">None</option>
          {threads.map((thread) => (
            <option key={thread.id} value={thread.id}>
              {thread.title}
            </option>
          ))}
          {linkedThreadId && !threads.some((t) => t.id === linkedThreadId) && (
            <option value={linkedThreadId}>{linkedThreadId} (deleted)</option>
          )}
        </select>

        <FieldLabel htmlFor="board-card-pr">Linked pull request</FieldLabel>
        <select
          id="board-card-pr"
          value={selectedPrValue}
          onChange={(event) => {
            const nextId = event.target.value;
            if (!nextId) {
              setSelectedPr(null);
              return;
            }
            const nextPr = pullRequests.find((row) => row.id === nextId);
            if (nextPr) {
              setSelectedPr({
                id: nextPr.id,
                label: `${nextPr.repo}#${nextPr.number}`,
                url: nextPr.url,
              });
            } else {
              setSelectedPr((prev) =>
                prev && prev.id === nextId
                  ? prev
                  : { id: nextId, label: null, url: null },
              );
            }
          }}
        >
          <option value="">None</option>
          {pullRequests.map((pr) => (
            <option key={pr.id} value={pr.id}>
              {pr.repo}#{pr.number} — {pr.title}
            </option>
          ))}
          {selectedPr && !resolvedSelectedPr && (
            <option value={selectedPr.id}>
              {selectedPr.label ?? selectedPr.id} (unavailable)
            </option>
          )}
        </select>

        <p className="modal-note">
          Linked sessions and PRs show live status on the card without changing
          its column automatically.
        </p>

        {formError && (
          <p className="modal-error" role="alert">
            {formError}
          </p>
        )}

        <div className="macts">
          {onDelete &&
            (confirmDelete ? (
              <>
                <button
                  type="button"
                  className="btn danger"
                  disabled={saving}
                  onClick={() => {
                    void handleConfirmDelete();
                  }}
                >
                  Confirm delete
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={saving}
                  onClick={() => setConfirmDelete(false)}
                >
                  Keep card
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn danger"
                disabled={saving}
                onClick={() => setConfirmDelete(true)}
              >
                Delete
              </button>
            ))}
          <button
            type="button"
            className="btn"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={saving}>
            {mode === "create" ? "Create card" : "Save changes"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
