//! Notification Center — unified feed behind the sidebar Bell button (JAB-012).
//!
//! Aggregates all event types (chat/thread updates, pending approvals &
//! questions, schedule fires, pull request activity, and failures) with
//! category filters and clear visual separation between:
//!   1. Action required (pinned at top with amber/red indicator)
//!   2. Unread updates (blue unread dot)
//!   3. Read & earlier / Still sleeping (quiet styling)

import { useEffect, useMemo, useState } from "react";

import { Avatar } from "../components/avatar";
import {
  CheckIcon,
  ClockIcon,
  CodeSessionIcon,
  PullRequestIcon,
  PullRequestMergedIcon,
} from "../components/Icon";
import { formatWhen } from "../components/format";
import { Tabs, tabButtonId, type TabSpec } from "../components/Tabs";
import type { NotifyStatusResult, ScheduleView } from "../host";
import type { InboxCard, PullRequest } from "../components/types";
import {
  ACTION_REQUIRED_KINDS,
  FAILURE_KINDS,
  buildNotificationFeed,
  collectUnreadTargetIds,
  summarizeNotificationFeed,
  type NotificationCategory,
  type NotificationItem,
} from "./notifications";

export { ACTION_REQUIRED_KINDS, FAILURE_KINDS, type NotificationCategory };

/** Refresh schedule fires while Notifications is open (mirrors SchedulesView). */
const SCHEDULE_POLL_MS = 10_000;

function bannersRefused(notify?: NotifyStatusResult | null): boolean {
  return notify?.supported === true && notify.authorization === "denied";
}

/** Count how many unified notifications require direct human action. */
export function countActionRequired(
  cards: readonly InboxCard[],
  pullRequests: readonly PullRequest[] = [],
  schedules: readonly ScheduleView[] = [],
  readIds?: ReadonlySet<string>,
): number {
  const feed = buildNotificationFeed({
    cards,
    schedules,
    pullRequests,
    readIds,
  });
  return summarizeNotificationFeed(feed).actionRequiredTotal;
}

export function InboxView({
  cards,
  schedules = [],
  pullRequests = [],
  readIds,
  now,
  error,
  loading,
  onOpenThread,
  onOpenSchedules,
  onOpenPullRequests,
  onRefreshSchedules,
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
  /** Persisted read notification IDs from host or shell state. */
  readIds?: ReadonlySet<string>;
  /** Injected so "10:12" is not a moving target in tests. */
  now?: Date;
  error?: string | null;
  loading?: boolean;
  onOpenThread: (threadId: string) => void;
  onOpenSchedules?: () => void;
  onOpenPullRequests?: (prId?: string) => void;
  /** Re-read schedule runs while Notifications stays open. */
  onRefreshSchedules?: () => void;
  onAction?: (cardId: string, actionId: string) => void;
  /** Mark a notification read; returning `false` or rejecting reconciles without marking read. */
  onMarkRead?: (
    notificationId: string,
    targetIds?: readonly string[],
  ) => void | boolean | Promise<void | boolean>;
  /** Bulk mark all unread notifications read (receives every unread target ID). */
  onMarkAllRead?: (
    targetIds?: readonly string[],
  ) => void | boolean | Promise<void | boolean>;
  notify?: NotifyStatusResult | null;
}) {
  const [category, setCategory] = useState<NotificationCategory>("all");
  const [fallbackReadIds, setFallbackReadIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(
    cards.find((card) => card.detail)?.id ?? null,
  );

  // Refresh schedule activity on open and periodically while Notifications is mounted.
  useEffect(() => {
    if (!onRefreshSchedules) return;
    onRefreshSchedules();
    const timer = window.setInterval(onRefreshSchedules, SCHEDULE_POLL_MS);
    return () => window.clearInterval(timer);
  }, [onRefreshSchedules]);

  const controlledRead = readIds !== undefined;
  const effectiveReadIds = readIds ?? fallbackReadIds;

  const allItems = useMemo(
    () =>
      buildNotificationFeed({
        cards,
        schedules,
        pullRequests,
        readIds: effectiveReadIds,
      }),
    [cards, schedules, pullRequests, effectiveReadIds],
  );

  const counts = useMemo(() => summarizeNotificationFeed(allItems), [allItems]);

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

  async function handleMarkRead(item: NotificationItem) {
    setLocalError(null);
    const targets =
      item.readTargetIds.length > 0 ? item.readTargetIds : [item.id];
    const extraTargets =
      targets.length === 1 && targets[0] === item.id ? undefined : targets;
    try {
      const result = onMarkRead
        ? await (extraTargets
            ? onMarkRead(item.id, extraTargets)
            : onMarkRead(item.id))
        : true;
      if (result === false) return;
      if (!controlledRead) {
        setFallbackReadIds((prev) => {
          const next = new Set(prev);
          next.add(item.id);
          for (const target of targets) next.add(target);
          return next;
        });
      }
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleMarkAllRead() {
    setLocalError(null);
    const targets = collectUnreadTargetIds(allItems);
    try {
      const result = onMarkAllRead ? await onMarkAllRead(targets) : true;
      if (result === false) return;
      if (!controlledRead) {
        setFallbackReadIds((prev) => {
          const next = new Set(prev);
          for (const item of allItems) {
            if (!item.sleeping) next.add(item.id);
          }
          for (const target of targets) next.add(target);
          return next;
        });
      }
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : String(err));
    }
  }

  function handleOpenSource(item: NotificationItem) {
    if (!item.sleeping && !item.read) {
      void handleMarkRead(item);
    }
    if (item.target === "prs" && onOpenPullRequests) {
      onOpenPullRequests(item.prId);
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

  const displayError = error ?? localError;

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
                  onClick={() => {
                    void handleMarkAllRead();
                  }}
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

          {displayError && (
            <div className="page-empty" role="alert">
              {displayError}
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
                    onMarkRead={() => {
                      void handleMarkRead(item);
                    }}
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
                    onMarkRead={() => {
                      void handleMarkRead(item);
                    }}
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
                    onMarkRead={() => {
                      void handleMarkRead(item);
                    }}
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
                    onMarkRead={() => {
                      void handleMarkRead(item);
                    }}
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
