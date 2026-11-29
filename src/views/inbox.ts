//! The Inbox on real data (#22).
//!
//! Decision #5 makes the Inbox a *projection*: `inbox_events` for what came
//! back, `threads.state = folded` for what is still asleep, and the host owns
//! both. So this hook is the same shape as `folders.ts`, `crew.ts` and
//! `pulls.ts` — ask the host, rename the wire rows into the props the view
//! already takes, and let the fixtures stand only until the first answer.
//!
//! Two things here are not a rename.
//!
//! **An outstanding permission is a card.** The desktop draws an ask inline in
//! the transcript (#20), which is the right place when you are reading the
//! thread — and no place at all when you are not. `permission/pending` is
//! folded into the list by the same [`projectInbox`] the phone uses, so the
//! two devices cannot end up with different ideas of what needs you. Where a
//! thread has both an ask and a `needs_you` card they collapse to one row: the
//! answerable one.
//!
//! **Opening a card is a state change.** `thread/reopen` is what clears a
//! thread's badge (`resurface.md`), puts an archived thread's worktree back
//! (#23), and moves the row out of Still Sleeping and into the sidebar. So the
//! Inbox opens threads through the host rather than by pointing the main pane
//! at an id — and only when the thread is somewhere `reopen` is legal from:
//! the transition table refuses it on a thread that is already active, and a
//! `pr` card's thread very often is.

import { useCallback, useEffect, useMemo, useState } from "react";

import {
  INBOX_EVENT,
  INBOX_RESURFACE,
  INTERACTION_ASK,
  INTERACTION_RESOLVED,
  PERMISSION_ASK,
  PERMISSION_RESOLVED,
  THREAD_CHANGED,
  type HostClient,
  type InboxEventView,
  type InteractionPendingResult,
  type NotifyStatusResult,
  type PermissionPendingResult,
  type ThreadChangedParams,
  type ThreadOverlayState,
} from "../host";
import type {
  Bot,
  CardSource,
  InboxCard,
  InboxDetail,
  InteractionReply,
  NoticeAction,
} from "../components/types";
// The projection lives under `src/mobile/` because #29 needed it first, and it
// is deliberately device-neutral: its own module docs say two devices
// disagreeing about what needs you would be two products. Importing it is what
// keeps that true — a second copy here is exactly the drift it warns about.
import {
  projectInbox,
  type MobileCard as ProjectedCard,
} from "../mobile/inbox";

/** Open the card's thread. The view raises it through `onOpenThread`. */
export const CARD_REOPEN = "reopen";
/** Close the card's thread out for good. */
export const CARD_ARCHIVE = "archive";
/** `ask:<optionId>` — answer the permission this card *is*, with the agent's
    own option id. Prefixed because a card's other buttons are ours. */
export const ASK_PREFIX = "ask:";
/** `decide:<verb>` — settle the question or plan this card *is* (#298):
    `accept`, `reject`, `skip`, `cancel`, or `option:<optionId>` for a
    single-choice question. Its own prefix, never `ask:`, so a plan's Accept
    can never reach `permission/reply`. */
export const DECIDE_PREFIX = "decide:";

/** The states `thread/reopen` is legal from. Anything else is already open. */
const REOPENABLE: readonly ThreadOverlayState[] = [
  "folded",
  "resurfaced",
  "archived",
];

export interface HostInbox {
  /** `null` until the host answers; `[]` is a real answer and a good day. */
  cards: InboxCard[] | null;
  /** The host's own badge count, not a second classification of these rows. */
  unread: number | null;
  /** Non-`inbox_events` notification IDs persisted as read on the host (JAB-012). */
  readIds: ReadonlySet<string>;
  /** Owning bot per live bot thread, from the host (JAB-007). Complete, unlike
      the `botId` on whichever cards happen to be loaded. */
  threadBots: ReadonlyMap<string, string>;
  /** Why the last load failed, for the pane that would otherwise look empty. */
  error: string | null;
  loading: boolean;
  reload: () => void;
  /** Open a card's thread, reopening it on the host when it is asleep. */
  open: (threadId: string) => Promise<void>;
  /** Whatever the card's own buttons do. Unknown ids are ignored. */
  act: (cardId: string, actionId: string) => Promise<void>;
  /** Mark one or more stable notification IDs read on the host (JAB-012). */
  markRead: (ids: string | readonly string[]) => Promise<boolean>;
  /** Mark all unread notifications (including synthesized IDs) read on the host (JAB-012). */
  markAllRead: (notificationIds?: readonly string[]) => Promise<boolean>;
  /** `thread/markRead`: one thread's cards plus the named bell rows, in one
      host call (JAB-002). Resolves false, with `error` set, on a refusal. */
  markThreadRead: (
    threadId: string,
    notificationIds?: readonly string[],
  ) => Promise<boolean>;
  /** Draw these cards and notification ids as read now, then re-list — for a
      read another hook persisted, like a bot's sweep (JAB-007). */
  noteRead: (ids: readonly string[]) => void;
  /** Reconcile a thread whose host-side reopen already cleared its inbox
      events (JAB-018): mark its non-sleeping cards read locally now, then
      reload the authoritative snapshot from the host. */
  noteThreadRead: (threadId: string) => void;
  /** What the OS says about banners (#27). `null` until asked, and on any host
      that will not answer — the Inbox is complete without it. */
  notify: NotifyStatusResult | null;
}

/**
 * @param onThreadChanged Re-read the lists this moved a thread between — the
 * sidebar gains a row on reopen and loses one on archive.
 */
export function useInbox(
  client: HostClient | null,
  onThreadChanged?: () => void,
  /** The crew, so a card belonging to a bot can wear that bot's face. `null`
      while it loads, which draws the code mark — see `cardSource`. */
  bots?: readonly Bot[] | null,
): HostInbox {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [notify, setNotify] = useState<NotifyStatusResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [generation, setGeneration] = useState(0);

  const reload = useCallback(() => setGeneration((n) => n + 1), []);

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    setLoading(true);
    // Guarded as a whole, method lookup included: a transport that predates
    // `inbox/list` — an older host, a unit test's stub — should leave the
    // shell on its fixtures rather than take the render down.
    load(client)
      .then((next) => {
        if (cancelled) return;
        setSnapshot(next);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(message(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client, generation]);

  // Asked once, not on every reload and not inside `load`. An OS notification
  // permission is changed in System Settings, not by anything this app does,
  // so re-asking on every poll would be a round trip per refresh for an answer
  // that does not move. Its failure is swallowed for the same reason
  // `pendingOrNone` swallows its own: the Inbox is complete without it, and
  // every card is written whether or not a banner was ever allowed.
  useEffect(() => {
    if (!client) return;
    if (typeof client.notifyStatus !== "function") return;
    let cancelled = false;
    client
      .notifyStatus()
      .then((status) => {
        if (!cancelled) setNotify(status);
      })
      .catch(() => {
        // Deliberately silent; see above.
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

  // The Inbox is the one view that has to be right while nobody is looking at
  // it: the badge is drawn from it, and the card the user came back for was
  // written by a thread that resurfaced on its own.
  useEffect(() => {
    if (!client) return;
    try {
      return client.onNotification((notification) => {
        if (LIVE.includes(notification.method)) {
          reload();
          return;
        }
        if (notification.method === THREAD_CHANGED) {
          const params = notification.params as ThreadChangedParams | undefined;
          if (
            params?.kind === "archived" ||
            params?.kind === "reopened" ||
            params?.kind === "folded" ||
            params?.kind === "deleted"
          ) {
            reload();
          }
        }
      });
    } catch {
      // A transport with no notification channel — an older host, a test's
      // stub — still has an Inbox; it just has to be asked for it again.
      return;
    }
  }, [client, reload]);

  const open = useCallback(
    async (threadId: string) => {
      const state = snapshot?.states.get(threadId);
      // Nothing to reopen: the thread is already active, or it is a fixture
      // row this hook has never heard of.
      if (!client || !state || !REOPENABLE.includes(state)) return;
      try {
        await client.reopenThread({ threadId });
        setError(null);
      } catch (err: unknown) {
        setError(message(err));
      } finally {
        reload();
        onThreadChanged?.();
      }
    },
    [client, snapshot, reload, onThreadChanged],
  );

  const act = useCallback(
    async (cardId: string, actionId: string) => {
      const card = snapshot?.cards.find((row) => row.id === cardId);
      const answering = actionId.startsWith(ASK_PREFIX);
      const deciding = actionId.startsWith(DECIDE_PREFIX);
      // Nothing to do, and nothing to re-read for: an id this hook does not
      // know is a fixture card's, or a button a later issue added.
      if (
        !client ||
        !card ||
        (!answering && !deciding && actionId !== CARD_ARCHIVE)
      ) {
        return;
      }
      try {
        if (answering) {
          const deviceId = client.deviceId;
          if (!deviceId) throw new Error("Not connected to the host yet.");
          // The card *is* the ask, so its id is the request id — the same
          // identity the phone answers with.
          await client.replyPermission({
            requestId: card.id,
            deviceId,
            optionId: actionId.slice(ASK_PREFIX.length),
          });
        } else if (deciding) {
          const deviceId = client.deviceId;
          if (!deviceId) throw new Error("Not connected to the host yet.");
          const reply = decideReply(card, actionId.slice(DECIDE_PREFIX.length));
          if (!reply) return;
          await client.replyInteraction({
            requestId: card.id,
            deviceId,
            ...reply,
          });
        } else {
          await client.archiveThread({ threadId: card.threadId });
        }
        setError(null);
      } catch (err: unknown) {
        setError(message(err));
      } finally {
        reload();
        onThreadChanged?.();
      }
    },
    [client, snapshot, reload, onThreadChanged],
  );

  const markRead = useCallback(
    async (ids: string | readonly string[]): Promise<boolean> => {
      const targetIds = (Array.isArray(ids) ? ids : [ids])
        .map((id) => id.trim())
        .filter(Boolean);
      if (targetIds.length === 0) return false;
      if (!client || typeof client.markInboxRead !== "function") {
        setError("Host connection unavailable — could not save read state.");
        return false;
      }
      try {
        await client.markInboxRead(
          targetIds.length === 1
            ? { notificationId: targetIds[0] }
            : { notificationIds: targetIds },
        );
        const now = new Date().toISOString();
        const markedSet = new Set(targetIds);
        setSnapshot((prev) => {
          if (!prev) return prev;
          const nextReadIds = new Set(prev.readIds);
          for (const id of targetIds) nextReadIds.add(id);
          return {
            ...prev,
            cards: prev.cards.map((card) =>
              markedSet.has(card.id) && !card.readAt
                ? { ...card, readAt: now }
                : card,
            ),
            readIds: nextReadIds,
          };
        });
        setError(null);
        reload();
        return true;
      } catch (err: unknown) {
        setError(message(err));
        return false;
      }
    },
    [client, reload],
  );

  const markAllRead = useCallback(
    async (notificationIds: readonly string[] = []): Promise<boolean> => {
      if (!client || typeof client.markInboxRead !== "function") {
        setError("Host connection unavailable — could not save read state.");
        return false;
      }
      const extraIds = notificationIds.map((id) => id.trim()).filter(Boolean);
      try {
        await client.markInboxRead({
          all: true,
          notificationIds: extraIds.length > 0 ? extraIds : undefined,
        });
        const now = new Date().toISOString();
        setSnapshot((prev) => {
          if (!prev) return prev;
          const nextReadIds = new Set(prev.readIds);
          for (const id of extraIds) nextReadIds.add(id);
          return {
            ...prev,
            cards: prev.cards.map((card) =>
              card.section === "sleeping" || card.readAt
                ? card
                : { ...card, readAt: now },
            ),
            readIds: nextReadIds,
            unread: 0,
          };
        });
        setError(null);
        reload();
        return true;
      } catch (err: unknown) {
        setError(message(err));
        return false;
      }
    },
    [client, reload],
  );

  const noteRead = useCallback(
    (ids: readonly string[]) => {
      const marked = new Set(ids.map((id) => id.trim()).filter(Boolean));
      if (marked.size > 0) {
        const now = new Date().toISOString();
        setSnapshot((prev) => {
          if (!prev) return prev;
          const nextReadIds = new Set(prev.readIds);
          for (const id of marked) nextReadIds.add(id);
          return {
            ...prev,
            cards: prev.cards.map((card) =>
              marked.has(card.id) && !card.readAt
                ? { ...card, readAt: now }
                : card,
            ),
            readIds: nextReadIds,
          };
        });
      }
      reload();
    },
    [reload],
  );

  const noteThreadRead = useCallback(
    (threadId: string) => {
      const now = new Date().toISOString();
      setSnapshot((prev) => {
        if (!prev) return prev;
        let cleared = 0;
        const cards = prev.cards.map((card) => {
          if (
            card.threadId === threadId &&
            !card.readAt &&
            card.section !== "sleeping"
          ) {
            cleared += 1;
            return { ...card, readAt: now };
          }
          return card;
        });
        return cleared > 0
          ? { ...prev, cards, unread: Math.max(0, prev.unread - cleared) }
          : prev;
      });
      reload();
    },
    [reload],
  );

  const markThreadRead = useCallback(
    async (
      threadId: string,
      notificationIds: readonly string[] = [],
    ): Promise<boolean> => {
      if (!client || typeof client.markThreadRead !== "function") {
        setError("Host connection unavailable — could not save read state.");
        return false;
      }
      const extra = notificationIds.map((id) => id.trim()).filter(Boolean);
      try {
        await client.markThreadRead(
          extra.length > 0
            ? { threadId, notificationIds: extra }
            : { threadId },
        );
        const now = new Date().toISOString();
        setSnapshot((prev) => {
          if (!prev) return prev;
          // Only ids that are not another thread's card: the host refuses
          // those, and drawing them read meanwhile would be a lie (JAB-002).
          const foreign = new Set(
            prev.cards
              .filter((card) => card.threadId !== threadId)
              .map((card) => card.id),
          );
          const nextReadIds = new Set(prev.readIds);
          for (const id of extra) if (!foreign.has(id)) nextReadIds.add(id);
          return {
            ...prev,
            cards: prev.cards.map((card) =>
              card.threadId === threadId &&
              !card.readAt &&
              card.section !== "sleeping"
                ? { ...card, readAt: now }
                : card,
            ),
            readIds: nextReadIds,
          };
        });
        setError(null);
        reload();
        return true;
      } catch (err: unknown) {
        setError(message(err));
        return false;
      }
    },
    [client, reload],
  );

  const cards = useMemo(
    () =>
      snapshot
        ? snapshot.cards.map((card) => cardRow(card, snapshot, bots ?? null))
        : null,
    [snapshot, bots],
  );

  const readIds = useMemo(
    () => snapshot?.readIds ?? EMPTY_READ_IDS,
    [snapshot],
  );
  const threadBots = useMemo(
    () => snapshot?.threadBots ?? EMPTY_OWNERS,
    [snapshot],
  );

  return {
    cards,
    unread: snapshot?.unread ?? null,
    readIds,
    threadBots,
    error,
    loading,
    reload,
    open,
    act,
    markRead,
    markAllRead,
    markThreadRead,
    noteRead,
    noteThreadRead,
    notify,
  };
}

const EMPTY_READ_IDS: ReadonlySet<string> = new Set();
const EMPTY_OWNERS: ReadonlyMap<string, string> = new Map();

/** The notifications that change what the Inbox says. */
const LIVE: readonly string[] = [
  INBOX_RESURFACE,
  INBOX_EVENT,
  PERMISSION_ASK,
  PERMISSION_RESOLVED,
  INTERACTION_ASK,
  INTERACTION_RESOLVED,
];

interface Snapshot {
  cards: ProjectedCard[];
  unread: number;
  /** Non-`inbox_events` notification IDs persisted as read on the host. */
  readIds: ReadonlySet<string>;
  /** Thread id to owning bot id, for every live bot thread. */
  threadBots: ReadonlyMap<string, string>;
  /** Per thread, so a card knows whether opening it is a reopen. */
  states: Map<string, ThreadOverlayState>;
  /** Per event id, for the journey line a card expands onto. */
  events: Map<string, InboxEventView>;
}

async function load(client: HostClient): Promise<Snapshot> {
  const listed = await client.inbox();
  const pending = await pendingOrNone(client);
  const interactions = await interactionsOrNone(client);
  const projection = projectInbox(listed, pending, interactions);
  const states = new Map<string, ThreadOverlayState>();
  const events = new Map<string, InboxEventView>();
  for (const event of listed.events) {
    events.set(event.id, event);
    states.set(event.threadId, event.threadState);
  }
  for (const thread of listed.sleeping) states.set(thread.threadId, "folded");
  return {
    // One flat list in the order the view draws them; `InboxView` splits
    // resurfaced from sleeping itself, and filters the tabs off the kind.
    cards: [...projection.needs, ...projection.done, ...projection.sleeping],
    unread: projection.unread,
    readIds: new Set(listed.readIds ?? []),
    threadBots: new Map(Object.entries(listed.threadBots ?? {})),
    states,
    events,
  };
}

/**
 * Asks, or none.
 *
 * A host that will not answer `permission/pending` still has an Inbox, and the
 * events half is the half that resurfaced the thread. Losing the whole list
 * over the answerable extra would be the wrong way round.
 */
async function pendingOrNone(
  client: HostClient,
): Promise<PermissionPendingResult> {
  try {
    return await client.pendingPermissions();
  } catch {
    return { requests: [] };
  }
}

/** Questions and plans (#298), or none — same reasoning as `pendingOrNone`. */
async function interactionsOrNone(
  client: HostClient,
): Promise<InteractionPendingResult> {
  if (typeof client.pendingInteractions !== "function") {
    return { requests: [] };
  }
  try {
    return await client.pendingInteractions();
  } catch {
    return { requests: [] };
  }
}

/**
 * What a card's `decide:` button means, given what the card is. `null` for a
 * verb that does not apply — a plan has no options, a question has no accept.
 */
function decideReply(
  card: ProjectedCard,
  verb: string,
): InteractionReply | null {
  const interaction = card.interaction;
  if (!interaction) return null;
  if (verb === "cancel") return { outcome: "cancelled" };
  if (interaction.ask === "plan") {
    if (verb === "accept") return { outcome: "accepted" };
    if (verb === "reject") return { outcome: "rejected" };
    return null;
  }
  if (verb === "skip") return { outcome: "skipped" };
  if (verb.startsWith("option:") && interaction.questionId) {
    const optionId = verb.slice("option:".length);
    if (!interaction.options?.some((option) => option.optionId === optionId)) {
      return null;
    }
    return {
      outcome: "answered",
      answers: [
        { questionId: interaction.questionId, selectedOptionIds: [optionId] },
      ],
    };
  }
  return null;
}

function cardRow(
  card: ProjectedCard,
  snapshot: Snapshot,
  bots: readonly Bot[] | null,
): InboxCard {
  return {
    id: card.id,
    threadId: card.threadId,
    kind: card.kind,
    title: card.title,
    summary: card.summary,
    createdAt: card.at,
    readAt: card.readAt ?? null,
    runId: card.runId,
    payload: card.payload,
    backingEventIds: card.backingEventIds,
    botId: card.botId,
    source: cardSource(card.botId, bots),
    detail: detail(card, snapshot),
  };
}

/**
 * The face on an Inbox row.
 *
 * The avatar is the only thing on the row that says *who* this is, and until
 * `inbox/list` carried `botId` every host card wore the generic code mark —
 * including the ones belonging to a named crew member. #22 was right to refuse
 * to invent a bot rather than guess; the fix was to put the id on the wire.
 *
 * Still the code mark in two cases, and both are honest rather than lazy: a
 * thread with no bot really is a code session, and a bot the roster does not
 * (yet) contain cannot be drawn — the crew loads separately, and a card
 * holding only a reference has to draw *something* in between. A face with the
 * wrong name on it would be worse than no face.
 */
function cardSource(
  botId: string | undefined,
  bots: readonly Bot[] | null,
): CardSource {
  if (!botId) return { type: "code" };
  const bot = bots?.find((candidate) => candidate.id === botId);
  if (!bot) return { type: "code" };
  return { type: "bot", name: bot.name, color: bot.color, image: bot.image };
}

/**
 * What a card expands onto.
 *
 * Sleeping rows get nothing: `InboxView` gives them a click that opens the
 * thread instead of a disclosure, because there is nothing to say about work
 * that has not come back yet beyond the fact that it has not.
 */
function detail(
  card: ProjectedCard,
  snapshot: Snapshot,
): InboxDetail | undefined {
  if (card.section === "sleeping") return undefined;
  if (card.interaction) {
    const interaction = card.interaction;
    const actions: NoticeAction[] = [];
    if (!interaction.stale) {
      if (interaction.ask === "plan") {
        actions.push(
          { id: `${DECIDE_PREFIX}accept`, label: "Accept plan", primary: true },
          { id: `${DECIDE_PREFIX}reject`, label: "Reject" },
        );
      } else if (interaction.options && interaction.questionId) {
        // One single-choice question: the agent's options, in its order.
        for (const option of interaction.options) {
          actions.push({
            id: `${DECIDE_PREFIX}option:${option.optionId}`,
            label: option.name,
            primary: actions.length === 0,
          });
        }
        actions.push({ id: `${DECIDE_PREFIX}skip`, label: "Skip" });
      }
    }
    actions.push({
      id: CARD_REOPEN,
      label: "Open thread",
      primary: actions.length === 0,
    });
    if (interaction.stale) {
      actions.push({ id: `${DECIDE_PREFIX}cancel`, label: "Dismiss" });
    }
    const bullets: string[] = [];
    if (interaction.ask === "question" && interaction.prompts.length > 1) {
      bullets.push(...interaction.prompts);
    }
    if (
      !interaction.stale &&
      interaction.ask === "question" &&
      !interaction.options
    ) {
      bullets.push("Answer this in the thread — it has more than one choice.");
    }
    if (interaction.ask === "plan") {
      bullets.push(
        "Accepting a plan does not change what the agent is allowed to do.",
      );
    }
    if (interaction.stale) {
      bullets.push(
        "The session that asked this is gone — it can no longer be answered.",
      );
    }
    return { path: card.summary, bullets, actions };
  }
  if (card.ask) {
    return {
      // The command, when the agent sent one: "Run ls" and "Run rm -rf /" are
      // the same title, and this is the line that tells them apart.
      path: card.ask.detail ?? card.title,
      bullets: card.ask.stale
        ? [
            "The session that asked this is gone — answering records your decision, but the agent will never hear it.",
          ]
        : [],
      actions: [
        // The agent's own options, in the agent's order. The host never
        // invents one and neither does this (#20).
        ...card.ask.options.map((option, index): NoticeAction => ({
          id: `${ASK_PREFIX}${option.optionId}`,
          label: option.name,
          primary: index === 0,
        })),
        { id: CARD_REOPEN, label: "Open thread" },
      ],
    };
  }
  const event = snapshot.events.get(card.id);
  const state = event?.threadState;
  const actions: NoticeAction[] = [
    { id: CARD_REOPEN, label: "Open thread", primary: true },
  ];
  // Archiving an archived thread is an illegal transition, and offering a
  // button whose only outcome is an error message is worse than not offering it.
  if (state !== "archived") {
    actions.push({ id: CARD_ARCHIVE, label: "Archive" });
  }
  return {
    path: event?.threadTitle
      ? `${event.threadTitle} · ${state ?? "thread"}`
      : card.title,
    bullets: [],
    actions,
  };
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
