//! Notification Center — unified feed behind the sidebar Bell button (JAB-012).
//!
//! Aggregates all event types (chat/thread updates, pending approvals &
//! questions, schedule fires, pull request activity, and failures) with
//! category filters and clear visual separation between:
//!   1. Action required (pinned at top with amber/red indicator)
//!   2. Unread updates (blue unread dot)
//!   3. Read & earlier / Still sleeping (quiet styling)

import { useMemo, useState } from "react";

import { Avatar } from "../components/avatar";
import {
  CheckIcon,
  ClockIcon,
  CodeSessionIcon,
  PullRequestIcon,
  PullRequestMergedIcon,
} from "../components/Icon";
import { formatWhen } from "../components/format";
import { inboxTag, prTag, type Tag } from "../components/status";
import { Tabs, tabButtonId, type TabSpec } from "../components/Tabs";
import type { NotifyStatusResult, ScheduleView } from "../host";
import type {
  CardSource,
  InboxCard,
  InboxDetail,
  InboxKind,
  PullRequest,
} from "../components/types";

export type NotificationCategory =
  "all" | "action" | "chats" | "schedules" | "prs" | "failures";

export const ACTION_REQUIRED_KINDS: readonly InboxKind[] = [
  "permission",
  "question",
  "plan",
  "judgment_call",
  "needs_you",
];

export const FAILURE_KINDS: readonly InboxKind[] = ["failed", "lost", "stuck"];

interface NotificationItem {
  id: string;
  /** Underlying inbox card id when backed by `inbox_events` / live ask. */
  cardId?: string;
  threadId?: string;
  title: string;
  summary: string;
  createdAt: string;
  tag: Tag;
  categories: readonly NotificationCategory[];
  actionRequired: boolean;
  failure: boolean;
  sleeping: boolean;
  read: boolean;
  /** Icon / avatar visual for the row. */
  visual:
    | { type: "card"; source: CardSource }
    | { type: "schedule" }
    | { type: "pr"; status: PullRequest["status"] };
  /** What primary click-through navigates to. */
  target: "thread" | "schedules" | "prs";
  detail?: InboxDetail;
}

function bannersRefused(notify?: NotifyStatusResult | null): boolean {
  return notify?.supported === true && notify.authorization === "denied";
}

function classifyCardCategories(card: InboxCard): NotificationCategory[] {
  const cats = new Set<NotificationCategory>();
  if (ACTION_REQUIRED_KINDS.includes(card.kind)) {
    cats.add("action");
  }
  if (FAILURE_KINDS.includes(card.kind)) {
    cats.add("failures");
  }
  if (card.kind === "pr") {
    cats.add("prs");
  } else {
    cats.add("chats");
  }
  const combined = `${card.title} ${card.summary}`.toLowerCase();
  if (
    combined.includes("schedule") ||
    combined.includes("digest") ||
    combined.includes("nightly") ||
    combined.includes("cron")
  ) {
    cats.add("schedules");
  }
  return [...cats];
}

/** Count how many inbox cards require direct human action. */
export function countActionRequired(
  cards: readonly InboxCard[],
  pullRequests: readonly PullRequest[] = [],
): number {
  const cardActions = cards.filter(
    (card) =>
      ACTION_REQUIRED_KINDS.includes(card.kind) ||
      FAILURE_KINDS.includes(card.kind),
  ).length;
  const prThreads = new Set(
    cards.filter((card) => card.kind === "pr").map((card) => card.threadId),
  );
  const failingPrs = pullRequests.filter(
    (pr) =>
      pr.status === "open" &&
      pr.checkState === "failing" &&
      (!pr.threadId || !prThreads.has(pr.threadId)),
  ).length;
  return cardActions + failingPrs;
}

function buildItems(
  cards: readonly InboxCard[],
  schedules: readonly ScheduleView[],
  pullRequests: readonly PullRequest[],
  localReadIds: ReadonlySet<string>,
): NotificationItem[] {
  const items: NotificationItem[] = [];
  const coveredPrThreads = new Set<string>();
  const coveredThreads = new Set<string>();

  for (const card of cards) {
    coveredThreads.add(card.threadId);
    if (card.kind === "pr") coveredPrThreads.add(card.threadId);
    const actionRequired = ACTION_REQUIRED_KINDS.includes(card.kind);
    const failure = FAILURE_KINDS.includes(card.kind);
    const sleeping = card.kind === "folded";
    const read =
      !sleeping && (Boolean(card.readAt) || localReadIds.has(card.id));

    items.push({
      id: card.id,
      cardId: card.id,
      threadId: card.threadId,
      title: card.title,
      summary: card.summary,
      createdAt: card.createdAt,
      tag: inboxTag(card.kind),
      categories: classifyCardCategories(card),
      actionRequired,
      failure,
      sleeping,
      read,
      visual: { type: "card", source: card.source },
      target: "thread",
      detail: card.detail,
    });
  }

  for (const schedule of schedules) {
    const recentFires = schedule.recentFires.slice(0, 3);
    for (const fire of recentFires) {
      const id = `schedule:${schedule.scheduleId}:${fire.fireId}`;
      const isFailed = fire.state === "failed";
      const cats: NotificationCategory[] = isFailed
        ? ["schedules", "failures"]
        : ["schedules"];
      const tag: Tag = isFailed
        ? { label: "Schedule failed", tone: "bad" }
        : fire.state === "delivered"
          ? { label: "Scheduled run", tone: "done" }
          : fire.state === "skipped"
            ? { label: "Skipped", tone: "quiet" }
            : { label: "Running", tone: "needs" };
      const summary =
        fire.detail ||
        (fire.caughtUp
          ? `Caught up · ${schedule.botName}`
          : `${schedule.botName} · ${schedule.cron}`);
      const read = localReadIds.has(id) || fire.state === "skipped";
      items.push({
        id,
        threadId: fire.threadId ?? schedule.threadId,
        title: `${schedule.name}`,
        summary,
        createdAt: fire.firedAt,
        tag,
        categories: cats,
        actionRequired: false,
        failure: isFailed,
        sleeping: false,
        read,
        visual: { type: "schedule" },
        target: fire.threadId || schedule.threadId ? "thread" : "schedules",
      });
    }
  }

  for (const pr of pullRequests) {
    if (pr.threadId && coveredPrThreads.has(pr.threadId)) continue;
    const isFailing = pr.status === "open" && pr.checkState === "failing";
    const isOpen = pr.status === "open";
    if (!isOpen && pr.status !== "merged") continue;
    const id = `pr:${pr.id}`;
    const cats: NotificationCategory[] = ["prs"];
    if (isFailing) {
      cats.push("failures", "action");
    }
    const read = localReadIds.has(id) || (pr.status === "merged" && !isFailing);
    items.push({
      id,
      threadId: pr.threadId,
      title: `${pr.repo}#${pr.number} · ${pr.title}`,
      summary:
        pr.summary ??
        (isFailing
          ? "CI checks failing — needs attention"
          : pr.status === "merged"
            ? "Pull request merged"
            : `${pr.headRef ?? "branch"} → ${pr.baseRef ?? "main"}`),
      createdAt: pr.updatedAt,
      tag: prTag(pr),
      categories: cats,
      actionRequired: isFailing,
      failure: isFailing,
      sleeping: false,
      read,
      visual: { type: "pr", status: pr.status },
      target: "prs",
    });
  }

  // Keep original thread coverage variable used for future extensibility
  void coveredThreads;

  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function InboxView({
  cards,
  schedules = [],
  pullRequests = [],
  now,
  error,
  loading,
  onOpenThread,
  onOpenSchedules,
  onOpenPullRequests,
  onAction,
  onMarkRead,
  onMarkAllRead,
  notify,
}: {
  cards: readonly InboxCard[];
  /** Recent schedule fires aggregated into the unified notification feed. */
  schedules?: readonly ScheduleView[];
  /** Pull requests aggregated into the unified notification feed. */
  pullRequests?: readonly PullRequest[];
  /** Injected so "10:12" is not a moving target in tests. */
  now?: Date;
  error?: string | null;
  loading?: boolean;
  onOpenThread: (threadId: string) => void;
  onOpenSchedules?: () => void;
  onOpenPullRequests?: () => void;
  onAction?: (cardId: string, actionId: string) => void;
  onMarkRead?: (cardId: string) => void;
  onMarkAllRead?: () => void;
  notify?: NotifyStatusResult | null;
}) {
  const [category, setCategory] = useState<NotificationCategory>("all");
  const [localReadIds, setLocalReadIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [openId, setOpenId] = useState<string | null>(
    cards.find((card) => card.detail)?.id ?? null,
  );

  const allItems = useMemo(
    () => buildItems(cards, schedules, pullRequests, localReadIds),
    [cards, schedules, pullRequests, localReadIds],
  );

  const counts = useMemo(() => {
    const byCategory: Record<NotificationCategory, number> = {
      all: allItems.filter((item) => !item.sleeping).length,
      action: 0,
      chats: 0,
      schedules: 0,
      prs: 0,
      failures: 0,
    };
    let unreadTotal = 0;
    for (const item of allItems) {
      if (!item.sleeping && !item.read) unreadTotal += 1;
      for (const cat of item.categories) {
        if (cat === "all") continue;
        if (item.sleeping && cat !== "chats") continue;
        byCategory[cat] += 1;
      }
    }
    return { byCategory, unreadTotal };
  }, [allItems]);

  const tabs: readonly TabSpec<NotificationCategory>[] = useMemo(
    () => [
      { id: "all", label: "All" },
      {
        id: "action",
        label: "Action required",
        count: counts.byCategory.action || undefined,
      },
      {
        id: "chats",
        label: "Chats",
        count: counts.byCategory.chats || undefined,
      },
      {
        id: "schedules",
        label: "Schedules",
        count: counts.byCategory.schedules || undefined,
      },
      {
        id: "prs",
        label: "Pull requests",
        count: counts.byCategory.prs || undefined,
      },
      {
        id: "failures",
        label: "Failures",
        count: counts.byCategory.failures || undefined,
      },
    ],
    [counts.byCategory],
  );

  const matching = useMemo(() => {
    if (category === "all") return allItems;
    return allItems.filter((item) => {
      if (item.sleeping) return category === "chats";
      return item.categories.includes(category);
    });
  }, [allItems, category]);

  const actionGroup = matching.filter(
    (item) => !item.sleeping && (item.actionRequired || item.failure),
  );
  const unreadGroup = matching.filter(
    (item) =>
      !item.sleeping && !item.actionRequired && !item.failure && !item.read,
  );
  const readGroup = matching.filter(
    (item) =>
      !item.sleeping && !item.actionRequired && !item.failure && item.read,
  );
  const sleepingGroup =
    category === "all" || category === "chats"
      ? matching.filter((item) => item.sleeping)
      : [];

  function handleMarkRead(item: NotificationItem) {
    setLocalReadIds((prev) => {
      const next = new Set(prev);
      next.add(item.id);
      return next;
    });
    if (item.cardId) onMarkRead?.(item.cardId);
  }

  function handleMarkAllRead() {
    setLocalReadIds((prev) => {
      const next = new Set(prev);
      for (const item of allItems) {
        if (!item.sleeping) next.add(item.id);
      }
      return next;
    });
    onMarkAllRead?.();
  }

  function handleOpenSource(item: NotificationItem) {
    if (!item.sleeping && !item.read) {
      handleMarkRead(item);
    }
    if (item.target === "prs" && onOpenPullRequests) {
      onOpenPullRequests();
      return;
    }
    if (item.target === "schedules" && onOpenSchedules) {
      onOpenSchedules();
      return;
    }
    if (item.threadId) {
      onOpenThread(item.threadId);
    }
  }

  const hasAnyVisible =
    actionGroup.length > 0 ||
    unreadGroup.length > 0 ||
    readGroup.length > 0 ||
    sleepingGroup.length > 0;

  return (
    <div className="view">
      <div className="page-scroll">
        <div className="page notif-page">
          <div className="page-top notif-top">
            <div className="notif-head">
              <div>
                <h1>Notifications</h1>
                <p>
                  All events across chats, schedules, and pull requests — action
                  required stays pinned at top.
                </p>
              </div>
              <div className="notif-head-actions">
                {counts.byCategory.action > 0 && (
                  <span className="notif-stat urgent">
                    {counts.byCategory.action} action required
                  </span>
                )}
                {counts.unreadTotal > 0 && (
                  <span className="notif-stat unread">
                    {counts.unreadTotal} unread
                  </span>
                )}
                <button
                  type="button"
                  className="btn"
                  disabled={counts.unreadTotal === 0}
                  onClick={handleMarkAllRead}
                >
                  Mark all read
                </button>
              </div>
            </div>
            {bannersRefused(notify) && (
              <p className="page-note" role="status">
                Notifications are turned off for JaBot in System Settings, so
                nothing here will interrupt you. Every card still arrives — this
                list is complete either way.
              </p>
            )}
          </div>

          <Tabs
            label="Notification category filter"
            panelId="notifications-panel"
            tabs={tabs}
            value={category}
            onChange={setCategory}
          />

          {error && (
            <div className="page-empty" role="alert">
              {error}
            </div>
          )}

          <div
            id="notifications-panel"
            role="tabpanel"
            aria-labelledby={tabButtonId("notifications-panel", category)}
          >
            {loading && !hasAnyVisible && (
              <div className="page-empty">Checking notifications…</div>
            )}

            {!loading && !hasAnyVisible && (
              <div className="page-empty">
                {category === "all"
                  ? "Nothing waiting. You’re all caught up."
                  : "No notifications in this category."}
              </div>
            )}

            {actionGroup.length > 0 && (
              <section
                className="notif-group"
                aria-label="Action required notifications"
              >
                <div className="page-section notif-section-urgent">
                  <span className="notif-dot urgent" aria-hidden="true" />
                  Action required ({actionGroup.length})
                </div>
                {actionGroup.map((item) => (
                  <NotificationRow
                    key={item.id}
                    item={item}
                    now={now}
                    open={openId === item.id}
                    onToggle={() => {
                      if (item.detail) {
                        setOpenId(openId === item.id ? null : item.id);
                      } else {
                        handleOpenSource(item);
                      }
                    }}
                    onOpenSource={() => handleOpenSource(item)}
                    onMarkRead={() => handleMarkRead(item)}
                    onAction={onAction}
                  />
                ))}
              </section>
            )}

            {unreadGroup.length > 0 && (
              <section className="notif-group" aria-label="Unread updates">
                <div className="page-section notif-section-unread">
                  <span className="notif-dot unread" aria-hidden="true" />
                  Unread ({unreadGroup.length})
                </div>
                {unreadGroup.map((item) => (
                  <NotificationRow
                    key={item.id}
                    item={item}
                    now={now}
                    open={openId === item.id}
                    onToggle={() => {
                      if (item.detail) {
                        setOpenId(openId === item.id ? null : item.id);
                      } else {
                        handleOpenSource(item);
                      }
                    }}
                    onOpenSource={() => handleOpenSource(item)}
                    onMarkRead={() => handleMarkRead(item)}
                    onAction={onAction}
                  />
                ))}
              </section>
            )}

            {readGroup.length > 0 && (
              <section className="notif-group" aria-label="Read notifications">
                <div className="page-section">
                  Read &amp; earlier ({readGroup.length})
                </div>
                {readGroup.map((item) => (
                  <NotificationRow
                    key={item.id}
                    item={item}
                    now={now}
                    open={openId === item.id}
                    onToggle={() => {
                      if (item.detail) {
                        setOpenId(openId === item.id ? null : item.id);
                      } else {
                        handleOpenSource(item);
                      }
                    }}
                    onOpenSource={() => handleOpenSource(item)}
                    onMarkRead={() => handleMarkRead(item)}
                    onAction={onAction}
                  />
                ))}
              </section>
            )}

            {sleepingGroup.length > 0 && (
              <section
                className="notif-group"
                aria-label="Still sleeping threads"
              >
                <div className="page-section">Still sleeping</div>
                {sleepingGroup.map((item) => (
                  <NotificationRow
                    key={item.id}
                    item={item}
                    now={now}
                    open={false}
                    onToggle={() => handleOpenSource(item)}
                    onOpenSource={() => handleOpenSource(item)}
                    onMarkRead={() => handleMarkRead(item)}
                    onAction={onAction}
                  />
                ))}
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function NotificationRow({
  item,
  now,
  open,
  onToggle,
  onOpenSource,
  onMarkRead,
  onAction,
}: {
  item: NotificationItem;
  now?: Date;
  open: boolean;
  onToggle: () => void;
  onOpenSource: () => void;
  onMarkRead: () => void;
  onAction?: (cardId: string, actionId: string) => void;
}) {
  const rowClasses = [
    "card-row",
    "notif-row",
    open ? "open" : "",
    item.sleeping || (item.read && !item.actionRequired && !item.failure)
      ? "dim"
      : "",
    item.actionRequired || item.failure
      ? "is-action-required"
      : !item.read && !item.sleeping
        ? "is-unread"
        : "is-read",
  ]
    .filter(Boolean)
    .join(" ");

  const openLabel =
    item.target === "prs"
      ? "View pull requests"
      : item.target === "schedules"
        ? "View schedules"
        : "Open thread";

  return (
    <div className={rowClasses}>
      <NotificationVisual visual={item.visual} />
      <div className="bd">
        <div className="notif-row-main">
          <button
            type="button"
            className="card-summary"
            aria-expanded={item.detail ? open : undefined}
            onClick={onToggle}
          >
            <span className="r1">
              {(item.actionRequired || item.failure) && (
                <span
                  className={
                    item.failure ? "notif-dot failure" : "notif-dot urgent"
                  }
                  aria-hidden="true"
                />
              )}
              {!item.actionRequired &&
                !item.failure &&
                !item.sleeping &&
                !item.read && (
                  <span className="notif-dot unread" aria-hidden="true" />
                )}
              <span className="ti">{item.title}</span>
              <span className="when">{formatWhen(item.createdAt, now)}</span>
            </span>
            <span className="de">{item.summary}</span>
            <span className="notif-meta-row">
              <span className={`tagpill ${item.tag.tone}`}>
                {item.tag.label}
              </span>
              {item.read && !item.sleeping && (
                <span className="notif-state-label">Read</span>
              )}
            </span>
          </button>

          {!item.sleeping && (
            <div className="notif-row-controls">
              {!item.read && (
                <button
                  type="button"
                  className="notif-icon-btn"
                  aria-label={`Mark "${item.title}" read`}
                  title="Mark read"
                  onClick={onMarkRead}
                >
                  <CheckIcon />
                </button>
              )}
              {!item.detail && (
                <button
                  type="button"
                  className="notif-open-btn"
                  onClick={onOpenSource}
                >
                  {openLabel}
                </button>
              )}
            </div>
          )}
        </div>

        {open && item.detail && (
          <div className="card-detail">
            <div className="path">{item.detail.path}</div>
            {item.detail.bullets.length > 0 && (
              <ul>
                {item.detail.bullets.map((bullet) => (
                  <li key={bullet}>{bullet}</li>
                ))}
              </ul>
            )}
            <div className="acts">
              {item.detail.actions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  className={action.primary ? "btn primary" : "btn"}
                  onClick={() =>
                    action.id === "reopen"
                      ? onOpenSource()
                      : item.cardId && onAction?.(item.cardId, action.id)
                  }
                >
                  {action.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function NotificationVisual({
  visual,
}: {
  visual: NotificationItem["visual"];
}) {
  if (visual.type === "schedule") {
    return (
      <div className="codeav notif-av-schedule" aria-hidden="true">
        <ClockIcon />
      </div>
    );
  }
  if (visual.type === "pr") {
    return (
      <div
        className={
          visual.status === "merged"
            ? "prav merged"
            : visual.status === "open"
              ? "prav open"
              : "prav"
        }
        aria-hidden="true"
      >
        {visual.status === "merged" ? (
          <PullRequestMergedIcon />
        ) : (
          <PullRequestIcon />
        )}
      </div>
    );
  }
  if (visual.source.type === "code") {
    return (
      <div className="codeav">
        <CodeSessionIcon />
      </div>
    );
  }
  return (
    <Avatar
      name={visual.source.name}
      color={visual.source.color}
      image={visual.source.image}
      labelled
    />
  );
}
