//! Unified Notification Center feed projection (JAB-012).
//!
//! Aggregates `inbox_events` + live asks/interactions, recent schedule fires,
//! and pull requests into one canonical list so the Sidebar Bell badge and the
//! Notifications view always agree on counts, grouping, classification, and
//! persisted read state.

import { inboxTag, prTag, type Tag } from "../components/status";
import type {
  CardSource,
  InboxCard,
  InboxDetail,
  InboxKind,
  PullRequest,
} from "../components/types";
import type { ScheduleFireView, ScheduleView } from "../host";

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

export interface NotificationItem {
  id: string;
  /** Every stable notification ID that should be marked read when this row is read. */
  readTargetIds: readonly string[];
  /** Underlying inbox card id when backed by `inbox_events` / live ask. */
  cardId?: string;
  threadId?: string;
  /** Linked pull request ID for direct detail navigation when known. */
  prId?: string;
  title: string;
  summary: string;
  createdAt: string;
  tag: Tag;
  categories: readonly NotificationCategory[];
  actionRequired: boolean;
  failure: boolean;
  sleeping: boolean;
  read: boolean;
  visual:
    | { type: "card"; source: CardSource }
    | { type: "schedule" }
    | { type: "pr"; status: PullRequest["status"] };
  target: "thread" | "schedules" | "prs";
  detail?: InboxDetail;
}

export interface NotificationFeedSummary {
  byCategory: Record<NotificationCategory, number>;
  unreadTotal: number;
  actionRequiredTotal: number;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function uniqueIds(ids: readonly (string | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function repoNumberKey(repo: string, number: number): string {
  return `${repo.toLowerCase()}#${number}`;
}

export function scheduleNotificationId(
  scheduleId: string,
  fireId: string,
): string {
  return `schedule:${scheduleId}:${fireId}`;
}

export function prNotificationId(prId: string): string {
  return `pr:${prId}`;
}

interface MatchedFire {
  schedule: ScheduleView;
  fire: ScheduleFireView;
}

/**
 * Project all notification sources into one deduplicated, identity-grouped feed.
 *
 * Grouping & classification rely strictly on host metadata (fire/run IDs, PR
 * IDs, `payload.source`, `payload.event`, `checkState`, `reviewState`) — never
 * keyword matching against chat copy or thread-level PR suppression.
 */
export function buildNotificationFeed({
  cards,
  schedules = [],
  pullRequests = [],
  readIds = EMPTY_READ_IDS,
}: {
  cards: readonly InboxCard[];
  schedules?: readonly ScheduleView[];
  pullRequests?: readonly PullRequest[];
  readIds?: ReadonlySet<string>;
}): NotificationItem[] {
  const fireById = new Map<string, MatchedFire>();
  const fireByRunId = new Map<string, MatchedFire>();
  for (const schedule of schedules) {
    for (const fire of schedule.recentFires) {
      fireById.set(fire.fireId, { schedule, fire });
      if (fire.runId) {
        fireByRunId.set(fire.runId, { schedule, fire });
      }
    }
  }

  const prById = new Map<string, PullRequest>();
  const prByRepoNum = new Map<string, PullRequest>();
  const prByUrl = new Map<string, PullRequest>();
  for (const pr of pullRequests) {
    prById.set(pr.id, pr);
    prByRepoNum.set(repoNumberKey(pr.repo, pr.number), pr);
    if (pr.url) prByUrl.set(pr.url, pr);
  }

  const items: NotificationItem[] = [];
  const coveredFireIds = new Set<string>();
  const coveredRunIds = new Set<string>();
  const coveredPrIds = new Set<string>();

  const scheduleGroups = new Map<
    string,
    { cards: InboxCard[]; matched?: MatchedFire }
  >();
  const prGroups = new Map<
    string,
    {
      cards: InboxCard[];
      matchedPr?: PullRequest;
      payloadPrId?: string;
    }
  >();

  for (const card of cards) {
    if (card.kind === "pr") {
      const payloadPrId = asString(card.payload?.prId);
      const payloadRepo = asString(card.payload?.repo);
      const payloadNumber = asNumber(card.payload?.number);
      const payloadUrl = asString(card.payload?.url);
      const matchedPr =
        (payloadPrId ? prById.get(payloadPrId) : undefined) ??
        (payloadRepo && payloadNumber !== undefined
          ? prByRepoNum.get(repoNumberKey(payloadRepo, payloadNumber))
          : undefined) ??
        (payloadUrl ? prByUrl.get(payloadUrl) : undefined);

      const groupKey = matchedPr
        ? prNotificationId(matchedPr.id)
        : payloadPrId
          ? prNotificationId(payloadPrId)
          : payloadRepo && payloadNumber !== undefined
            ? `pr:${repoNumberKey(payloadRepo, payloadNumber)}`
            : payloadUrl
              ? `pr:${payloadUrl}`
              : card.id;

      if (matchedPr) coveredPrIds.add(matchedPr.id);
      const existing = prGroups.get(groupKey);
      if (existing) {
        existing.cards.push(card);
        if (!existing.matchedPr && matchedPr) existing.matchedPr = matchedPr;
        if (!existing.payloadPrId && payloadPrId) {
          existing.payloadPrId = payloadPrId;
        }
      } else {
        prGroups.set(groupKey, {
          cards: [card],
          matchedPr,
          payloadPrId,
        });
      }
      continue;
    }

    const payloadSource = asString(card.payload?.source);
    const payloadScheduleId = asString(card.payload?.scheduleId);
    const payloadFireId = asString(card.payload?.fireId);
    const matchedFire =
      (payloadFireId ? fireById.get(payloadFireId) : undefined) ??
      (card.runId ? fireByRunId.get(card.runId) : undefined);
    const isScheduleEvent =
      payloadSource === "schedule" ||
      payloadScheduleId !== undefined ||
      payloadFireId !== undefined ||
      matchedFire !== undefined;

    if (isScheduleEvent) {
      if (matchedFire) {
        coveredFireIds.add(matchedFire.fire.fireId);
        if (matchedFire.fire.runId) coveredRunIds.add(matchedFire.fire.runId);
      }
      if (payloadFireId) coveredFireIds.add(payloadFireId);
      if (card.runId) coveredRunIds.add(card.runId);

      const groupKey = matchedFire
        ? scheduleNotificationId(
            matchedFire.schedule.scheduleId,
            matchedFire.fire.fireId,
          )
        : payloadScheduleId && payloadFireId
          ? scheduleNotificationId(payloadScheduleId, payloadFireId)
          : payloadFireId
            ? `schedule-fire:${payloadFireId}`
            : card.runId
              ? `schedule-run:${card.runId}`
              : card.id;

      const existing = scheduleGroups.get(groupKey);
      if (existing) {
        existing.cards.push(card);
        if (!existing.matched && matchedFire) existing.matched = matchedFire;
      } else {
        scheduleGroups.set(groupKey, {
          cards: [card],
          matched: matchedFire,
        });
      }
      continue;
    }

    // Standard chat / approval / question / plan / failure / sleeping card.
    const actionRequired = ACTION_REQUIRED_KINDS.includes(card.kind);
    const failure = FAILURE_KINDS.includes(card.kind);
    const sleeping = card.kind === "folded";
    const categories: NotificationCategory[] = ["chats"];
    if (actionRequired) categories.push("action");
    if (failure) categories.push("failures");
    const readTargetIds = sleeping
      ? []
      : uniqueIds([card.id, ...(card.backingEventIds ?? [])]);
    const read = !sleeping && (Boolean(card.readAt) || readIds.has(card.id));

    items.push({
      id: card.id,
      readTargetIds,
      cardId: card.id,
      threadId: card.threadId,
      title: card.title,
      summary: card.summary,
      createdAt: card.createdAt,
      tag: inboxTag(card.kind),
      categories,
      actionRequired,
      failure,
      sleeping,
      read,
      visual: { type: "card", source: card.source },
      target: "thread",
      detail: card.detail,
    });
  }

  // Emit grouped schedule-backed cards (one row per schedule fire/run).
  for (const [groupKey, group] of scheduleGroups.entries()) {
    const sorted = [...group.cards].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
    const primary = sorted[0];
    const matched = group.matched;
    const actionRequired = sorted.some((c) =>
      ACTION_REQUIRED_KINDS.includes(c.kind),
    );
    const failure =
      sorted.some((c) => FAILURE_KINDS.includes(c.kind)) ||
      matched?.fire.state === "failed";
    const categories: NotificationCategory[] = ["schedules"];
    if (actionRequired) categories.push("action");
    if (failure) categories.push("failures");
    const canonicalFireId = matched
      ? scheduleNotificationId(matched.schedule.scheduleId, matched.fire.fireId)
      : groupKey.startsWith("schedule:")
        ? groupKey
        : undefined;
    const readTargetIds = uniqueIds([
      ...sorted.flatMap((c) => [c.id, ...(c.backingEventIds ?? [])]),
      canonicalFireId,
    ]);
    const isCardRead = (c: InboxCard) => Boolean(c.readAt) || readIds.has(c.id);
    const allCardsRead = sorted.every(isCardRead);
    const firePersistedRead =
      canonicalFireId !== undefined && readIds.has(canonicalFireId);
    // Keep a schedule fire read once its running fire ID was marked read,
    // unless a genuinely new unread failure or action-required event arrived.
    const hasUnreadUrgentEvent = sorted.some(
      (c) =>
        (ACTION_REQUIRED_KINDS.includes(c.kind) ||
          FAILURE_KINDS.includes(c.kind)) &&
        !isCardRead(c),
    );
    const read = allCardsRead || (firePersistedRead && !hasUnreadUrgentEvent);
    const tag: Tag = failure
      ? { label: "Schedule failed", tone: "bad" }
      : actionRequired
        ? inboxTag(primary.kind)
        : { label: "Scheduled run", tone: "done" };

    items.push({
      id: primary.id,
      readTargetIds,
      cardId: primary.id,
      threadId:
        primary.threadId ||
        matched?.fire.threadId ||
        matched?.schedule.threadId,
      title: primary.title,
      summary: primary.summary,
      createdAt: primary.createdAt,
      tag,
      categories,
      actionRequired,
      failure,
      sleeping: false,
      read,
      visual: { type: "schedule" },
      target:
        primary.threadId || matched?.fire.threadId || matched?.schedule.threadId
          ? "thread"
          : "schedules",
      detail: primary.detail,
    });
  }

  // Emit grouped PR-backed cards (one row per PR identity).
  for (const group of prGroups.values()) {
    const sorted = [...group.cards].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
    const primary = sorted[0];
    const matchedPr = group.matchedPr;
    const resolvedPrId = matchedPr?.id ?? group.payloadPrId;
    const prSynthId = resolvedPrId ? prNotificationId(resolvedPrId) : undefined;

    const eventSubtypes = new Set(
      sorted
        .map((c) => asString(c.payload?.event))
        .filter((ev): ev is string => Boolean(ev)),
    );
    const liveFailing =
      matchedPr?.status === "open" && matchedPr.checkState === "failing";
    const liveChangesRequested =
      matchedPr?.status === "open" &&
      matchedPr.reviewState === "changes_requested";

    // When the current PR state is known, it is authoritative for active
    // urgency/failure classification; historical events stay in the feed
    // without keeping the bell urgent after checks re-run or reviews move on.
    const isChecksFailed = matchedPr
      ? liveFailing
      : eventSubtypes.has("checks_failed");
    const isChangesRequested = matchedPr
      ? liveChangesRequested
      : eventSubtypes.has("changes_requested");

    const actionRequired = isChecksFailed || isChangesRequested;
    const failure = isChecksFailed;
    const categories: NotificationCategory[] = ["prs"];
    if (actionRequired) categories.push("action");
    if (failure) categories.push("failures");

    const tag: Tag = isChecksFailed
      ? { label: "Checks failed", tone: "bad" }
      : isChangesRequested
        ? { label: "Changes requested", tone: "needs" }
        : matchedPr
          ? prTag(matchedPr)
          : inboxTag("pr");

    const allEventsRead = sorted.every(
      (c) => Boolean(c.readAt) || readIds.has(c.id),
    );
    const liveUrgentNotInEvents =
      (liveFailing && !eventSubtypes.has("checks_failed")) ||
      (liveChangesRequested && !eventSubtypes.has("changes_requested"));
    const read =
      allEventsRead &&
      (!liveUrgentNotInEvents ||
        (prSynthId !== undefined && readIds.has(prSynthId)));

    const readTargetIds = uniqueIds([
      ...sorted.flatMap((c) => [c.id, ...(c.backingEventIds ?? [])]),
      prSynthId,
    ]);

    const summary =
      liveUrgentNotInEvents && matchedPr?.summary
        ? matchedPr.summary
        : primary.summary;

    items.push({
      id: primary.id,
      readTargetIds,
      cardId: primary.id,
      threadId: primary.threadId || matchedPr?.threadId,
      prId: resolvedPrId,
      title: primary.title,
      summary,
      createdAt: primary.createdAt,
      tag,
      categories,
      actionRequired,
      failure,
      sleeping: false,
      read,
      visual: { type: "pr", status: matchedPr?.status ?? "open" },
      target: "prs",
      detail: primary.detail,
    });
  }

  // Synthesize uncovered schedule fires (e.g., running, skipped, or failed before run).
  for (const schedule of schedules) {
    const recentFires = schedule.recentFires.slice(0, 3);
    for (const fire of recentFires) {
      if (coveredFireIds.has(fire.fireId)) continue;
      if (fire.runId && coveredRunIds.has(fire.runId)) continue;

      const id = scheduleNotificationId(schedule.scheduleId, fire.fireId);
      const isFailed = fire.state === "failed";
      const categories: NotificationCategory[] = isFailed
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
      const read = readIds.has(id) || fire.state === "skipped";

      items.push({
        id,
        readTargetIds: [id],
        threadId: fire.threadId ?? schedule.threadId,
        title: schedule.name,
        summary,
        createdAt: fire.firedAt,
        tag,
        categories,
        actionRequired: false,
        failure: isFailed,
        sleeping: false,
        read,
        visual: { type: "schedule" },
        target: fire.threadId || schedule.threadId ? "thread" : "schedules",
      });
    }
  }

  // Synthesize uncovered open/merged pull requests (deduped strictly by PR identity).
  for (const pr of pullRequests) {
    if (coveredPrIds.has(pr.id)) continue;
    const isOpen = pr.status === "open";
    if (!isOpen && pr.status !== "merged") continue;

    const isFailing = isOpen && pr.checkState === "failing";
    const isChangesRequested = isOpen && pr.reviewState === "changes_requested";
    const actionRequired = isFailing || isChangesRequested;
    const failure = isFailing;
    const id = prNotificationId(pr.id);
    const categories: NotificationCategory[] = ["prs"];
    if (failure) categories.push("failures");
    if (actionRequired) categories.push("action");

    const tag: Tag =
      isChangesRequested && !isFailing
        ? { label: "Changes requested", tone: "needs" }
        : prTag(pr);
    const read = readIds.has(id) || (pr.status === "merged" && !actionRequired);

    items.push({
      id,
      readTargetIds: [id],
      threadId: pr.threadId,
      prId: pr.id,
      title: `${pr.repo}#${pr.number} · ${pr.title}`,
      summary:
        pr.summary ??
        (isFailing
          ? "CI checks failing — needs attention"
          : isChangesRequested
            ? "Changes requested — needs attention"
            : pr.status === "merged"
              ? "Pull request merged"
              : `${pr.headRef ?? "branch"} → ${pr.baseRef ?? "main"}`),
      createdAt: pr.updatedAt,
      tag,
      categories,
      actionRequired,
      failure,
      sleeping: false,
      read,
      visual: { type: "pr", status: pr.status },
      target: "prs",
    });
  }

  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function summarizeNotificationFeed(
  items: readonly NotificationItem[],
): NotificationFeedSummary {
  const byCategory: Record<NotificationCategory, number> = {
    all: 0,
    action: 0,
    chats: 0,
    schedules: 0,
    prs: 0,
    failures: 0,
  };
  let unreadTotal = 0;
  let actionRequiredTotal = 0;

  for (const item of items) {
    if (!item.sleeping) {
      byCategory.all += 1;
      if (!item.read) unreadTotal += 1;
      if (item.actionRequired || item.failure) actionRequiredTotal += 1;
    }
    for (const cat of item.categories) {
      if (cat === "all") continue;
      if (item.sleeping && cat !== "chats") continue;
      byCategory[cat] += 1;
    }
  }

  return { byCategory, unreadTotal, actionRequiredTotal };
}

/** Collect every stable ID needed for a bulk "Mark all read" call. */
export function collectUnreadTargetIds(
  items: readonly NotificationItem[],
): string[] {
  return uniqueIds(
    items.flatMap((item) =>
      !item.sleeping && !item.read ? item.readTargetIds : [],
    ),
  );
}

const EMPTY_READ_IDS: ReadonlySet<string> = new Set();
