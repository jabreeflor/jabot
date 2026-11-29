//! The crew, live from the host (#17).
//!
//! The shape of `folders.ts`, for the same reasons. `crew/list` already
//! returns the bots with the templates and host tools beside them, so this is a
//! rename from wire shape to prop shape — no reducer, no second idea of what a
//! bot is. The bot editor saves through `crew/create` / `crew/update`, and what
//! comes back is the record, not an echo of the form.
//!
//! `bots` stays `null` until the host has answered. That is not the same as
//! "no bots": a preview build, a unit test, or a host still starting all have
//! no answer, and the shell keeps rendering its fixtures until one arrives.
//! Unlike folders there is no legitimate empty answer — Chief is seeded and
//! cannot be removed — so an empty array would be a host bug, not a fresh
//! install.
//!
//! The tool chips and the harness picker come from their own owners
//! (`tools/list` from #18, `harness/list` from #13) rather than being copied
//! into the crew payload. Chief's host tools are the exception: they are not
//! MCP and are in no `tools/list` catalog, so `crew/list` carries them.

import { useCallback, useEffect, useMemo, useState } from "react";

import type {
  BotTemplateView,
  BotView,
  CrewHostToolView,
  CrewListResult,
  HarnessCardView,
  HarnessReport,
  BotDraftView,
  CrewDraftSaveResult,
  HostClient,
  SessionUpdateParams,
  ToolCardView,
} from "../host";
import { CREW_DRAFT, SESSION_UPDATE } from "../host";
import {
  BOT_COLORS,
  type Bot,
  type BotColor,
  type BotDraft,
  type BotTemplate,
  type HarnessCard,
  type ToolOption,
} from "../components/types";

export function botRow(bot: BotView): Bot {
  return {
    id: bot.botId,
    name: bot.name,
    color: botColor(bot.color),
    instructions: bot.instructions,
    tools: bot.tools,
    harnessId: bot.harnessId,
    isChief: bot.isChief,
    templateId: bot.templateId ?? null,
    image: bot.image ?? null,
    // A dot, not a number: the blob has room for "something is waiting" and
    // the count itself is read in the Inbox. An older host that does not send
    // the field answers `undefined`, which draws no dot — the honest reading,
    // and the one the app has been living with.
    unread: bot.unread > 0,
    // Threads, not cards: the menu says "mark all bot threads as read (N)",
    // and two cards on one thread are one thread (JAB-007). An older host
    // without the count still gets an honest "something is waiting".
    unreadCount: bot.unreadThreads ?? (bot.unread > 0 ? 1 : 0),
    pinnedOrder: bot.pinnedOrder ?? null,
    // Absent stays absent rather than becoming an empty string: the row draws
    // the persona for a bot with no conversation yet, and "" would draw a
    // blank line that looks like a chat with nothing in it.
    preview: bot.preview,
  };
}

export function templateRow(template: BotTemplateView): BotTemplate {
  return {
    templateId: template.templateId,
    name: template.name,
    color: botColor(template.color),
    instructions: template.instructions,
    tools: template.tools,
    harnessId: template.harnessId,
  };
}

/** An MCP catalog entry as a chip. The status is the *provider grant's*, which
    is why connecting Gmail lights Calendar too (#18). */
export function toolOption(tool: ToolCardView): ToolOption {
  return {
    id: tool.id,
    label: tool.label,
    status: tool.status,
    detail: tool.detail,
    // Carried rather than dropped: `authorizeUrl` is the whole of the
    // asynchronous half of `tools/connect` (#18). The host publishes it while
    // a flow waits for the human, and a chip that threw it away left the
    // consent screen with nothing to open it.
    provider: tool.provider,
    authorizeUrl: tool.authorizeUrl,
    docsUrl: tool.docsUrl,
  };
}

/** Chief's host tools. No `status`: they are the host's own actions, so there
    is nothing to connect and a dot on the chip would be a lie. */
export function hostToolOption(tool: CrewHostToolView): ToolOption {
  return { id: tool.id, label: tool.label, detail: tool.blurb };
}

/** A catalog card for the harness picker. `available` stays undefined — that
    answer comes from the Doctor probe (#13), and "not asked" is not "missing".
    `withReadiness` is what fills it in once the probe answers. */
export function harnessCard(card: HarnessCardView): HarnessCard {
  return {
    id: card.id,
    label: card.label,
    blurb: card.blurb,
    accent: card.accent,
    installHint: card.installHint,
    models: card.models,
    effortLevels: card.effortLevels,
    permissionModes: card.permissionModes,
    supportsModels: card.supportsModels,
    declaredCapabilities: card.declaredCapabilities,
    accountIsolation: card.accountIsolation,
    capabilities: card.capabilities,
    capabilityNotes: card.capabilityNotes,
  };
}

/**
 * Fold the Doctor's answer into the catalog cards.
 *
 * `harness/list` is the cheap call — it reads the catalog and probes nothing,
 * which is what lets the picker open without waiting on a vendor CLI.
 * `harness/doctor` is the expensive one, and it is the only thing that knows
 * whether the engine on a card can actually be run. So the list paints first
 * and this narrows it afterwards.
 *
 * A card the report set does not mention keeps `available: undefined`. That is
 * deliberate and is not the same as `false`: the picker greys out a card it
 * has been told is missing, and a card nobody asked about has not earned that.
 *
 * `remedy` wins over `installHint` because it is the more specific of the two —
 * the Doctor writes it knowing what it actually found on this machine, where
 * `installHint` is a constant in the catalog.
 */
export function withReadiness(
  cards: readonly HarnessCard[],
  reports: readonly HarnessReport[],
): HarnessCard[] {
  const byId = new Map(reports.map((report) => [report.id, report]));
  return cards.map((card) => {
    const report = byId.get(card.id);
    if (!report) return card;
    return {
      ...card,
      available: report.ready,
      installHint: report.remedy ?? report.installHint ?? card.installHint,
      models: report.models ?? card.models,
      lastModel: report.lastModel ?? card.lastModel,
    };
  });
}

/**
 * The editor's icon field, in the shape `crew/update` reads it.
 *
 * Three states have to survive the trip and JSON only carries two of them
 * usefully: a key that is absent means "leave the picture alone", and
 * `undefined` is how a JSON body spells absent. So "take the picture away" has
 * to be a value, and the empty string is the one the host already uses for
 * clearing a text column.
 */
function patchImage(image: string | null | undefined): string | undefined {
  if (image === undefined) return undefined;
  return image ?? "";
}

/** The host keeps `bots.color` inside a closed list, so an unknown value means
    a row written by something that is not this host. Render it rather than
    crash, and pick the colour nothing else on a fresh install uses. */
function botColor(color: string): BotColor {
  return (BOT_COLORS as readonly string[]).includes(color)
    ? (color as BotColor)
    : "b-green";
}

export interface Crew {
  /** `null` until the host answers. Chief is always in a real answer. */
  bots: Bot[] | null;
  templates: BotTemplate[] | null;
  /** The MCP chips, with today's connection status. */
  tools: ToolOption[] | null;
  /** Chief's host tools, so the grid can name them instead of printing ids. */
  hostTools: ToolOption[] | null;
  harnesses: HarnessCard[] | null;
  /** True once `harness/list` itself has answered, either way. Tracked apart
      from `error` because `error` is shared with `crew/list` and `tools/list`:
      a tools failure while the catalog is still in flight must not read as
      "the catalog is settled". Never goes back to false on a reload — the
      previous answer is still on screen while the next one is in flight. */
  harnessesSettled: boolean;
  /** Re-read `harness/list` now and show it. Resolves with the fresh cards so
      a caller can reconcile against them without waiting for a render —
      Settings uses it when a save names a harness that has since gone. */
  refreshHarnesses: () => Promise<HarnessCard[]>;
  error: string | null;
  reload: () => void;
  /** Create when `botId` is null, else patch. Resolves with the saved record
      or throws the host's error — the editor needs to be able to say *why* a
      save was refused, and "unknown tool" and "no such harness" are different
      things to fix. */
  save: (botId: string | null, draft: BotDraft) => Promise<Bot>;
  /** Throws `CHIEF_REQUIRED` for Chief. The grid hides the button, but the
      host is the one that guarantees it. */
  remove: (botId: string) => Promise<void>;
  /** Start an OAuth flow. Returns once the flow is *running*, not once the
      human has consented — consent takes as long as a person takes, and the
      host answers JSON-RPC on one thread. The authorize URL arrives on the
      next `tools/list`, which the poll below is for. */
  connectTool: (toolId: string) => Promise<void>;
  disconnectTool: (toolId: string) => Promise<void>;
  /** Pending/stale conversational drafts. `null` until the host answers. */
  drafts: BotDraftView[] | null;
  reloadDrafts: () => void;
  saveDraft: (
    draftId: string,
    revision: number,
    draft: BotDraft,
  ) => Promise<CrewDraftSaveResult>;
  dismissDraft: (draftId: string, revision: number) => Promise<void>;
  /** Pin under Chief, or unpin (JAB-006). The list redraws from the host's
      answer before the re-list lands, so the row moves on the click. */
  pin: (botId: string, pinned: boolean) => Promise<void>;
  /** `withBotId` takes `botId`'s pinned slot (JAB-008). Only the slot moves. */
  replacePin: (botId: string, withBotId: string) => Promise<void>;
  /** Clear every unread card on every thread this bot owns, plus the named
      synthesized bell rows (JAB-007). */
  markRead: (
    botId: string,
    notificationIds?: readonly string[],
  ) => Promise<void>;
}

/** Write the host's pin answer onto the rows it names, and clear the rest. */
export function applyPins(
  bots: readonly BotView[],
  pinned: readonly string[],
): BotView[] {
  return bots.map((bot) => {
    const slot = pinned.indexOf(bot.botId);
    if (slot >= 0) return { ...bot, pinnedOrder: slot };
    return bot.pinnedOrder === undefined
      ? bot
      : { ...bot, pinnedOrder: undefined };
  });
}

/**
 * The engine catalog, with the Doctor's answer folded in once it arrives.
 *
 * Its own hook because the onboarding gate needs it and nothing else about the
 * crew: `useCrew` also fetches bots and tools, which a first run has no use
 * for and which would put two more calls in front of the first screen.
 *
 * `null` until the catalog answers, so a caller can keep its fixtures until
 * there is something real to draw — the same rule `useCrew` follows for bots.
 */
export function useHarnessCatalog(
  client: HostClient | null,
): HarnessCard[] | null {
  const [cards, setCards] = useState<HarnessCard[] | null>(null);
  // Apart from `cards` on purpose; see the note in `useCrew`. The two calls
  // race, and merging on arrival loses whichever lands first.
  const [reports, setReports] = useState<readonly HarnessReport[] | null>(null);

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    if (typeof client.listHarnesses === "function") {
      client
        .listHarnesses()
        .then((list) => {
          if (!cancelled) setCards(list.harnesses.map(harnessCard));
        })
        .catch(() => {
          // Silent: the caller keeps its fixtures. A first-run screen that
          // refused to draw because a catalog read failed would be worse than
          // one drawing the three compiled-in defaults.
        });
    }
    if (typeof client.harnessDoctor === "function") {
      client
        .harnessDoctor({})
        .then((doctor) => {
          if (!cancelled) setReports(doctor.reports);
        })
        .catch(() => {
          // Silent, for the reason given in `useCrew`.
        });
    }
    return () => {
      cancelled = true;
    };
  }, [client]);

  return useMemo(
    () => (cards && reports ? withReadiness(cards, reports) : cards),
    [cards, reports],
  );
}

/** Fast enough that a consent screen finishing feels immediate, slow enough
    that a flow somebody abandoned is not a busy loop. Only ever armed while a
    card is `connecting`. */
const CONNECT_POLL_MS = 2_000;

export function useCrew(client: HostClient | null): Crew {
  const [crew, setCrew] = useState<CrewListResult | null>(null);
  const [tools, setTools] = useState<ToolOption[] | null>(null);
  const [harnesses, setHarnesses] = useState<HarnessCard[] | null>(null);
  const [harnessesSettled, setHarnessesSettled] = useState(false);
  // Held apart from `harnesses` rather than folded into it on arrival, because
  // the two calls race and either can land first: the catalog is three fields
  // out of SQLite, the probe is vendor CLIs on disk, and neither ordering is
  // guaranteed. Merging on arrival meant whichever came second won and the
  // other was silently dropped. Kept separate, the merge below is the same
  // answer whatever the order.
  const [reports, setReports] = useState<readonly HarnessReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped to re-run the load: a save or a remove changes the crew, and both
  // happen outside this effect.
  const [generation, setGeneration] = useState(0);
  const [drafts, setDrafts] = useState<BotDraftView[] | null>(null);
  const [draftGeneration, setDraftGeneration] = useState(0);

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    // Guarded as a whole, method lookup included: a transport that predates
    // these methods should leave the shell on its fixtures rather than take
    // the render down.
    // The catalog settles on its own answer, not on the group's: New Chat
    // holds Start until the catalog has spoken, and a `tools/list` failure
    // says nothing about whether it has.
    const harnessCall = (async () => client.listHarnesses())();
    harnessCall
      .then(
        (harnessList) => {
          if (!cancelled) setHarnesses(harnessList.harnesses.map(harnessCard));
        },
        () => {
          // Surfaced through `error` by the group below.
        },
      )
      .finally(() => {
        if (!cancelled) setHarnessesSettled(true);
      });
    (async () =>
      Promise.all([client.listCrew(), client.listTools(), harnessCall]))()
      .then(([listed, toolList]) => {
        if (cancelled) return;
        setCrew(listed);
        setTools(toolList.tools.map(toolOption));
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    // The Doctor runs on its own, deliberately, and its failure is swallowed.
    //
    // Two reasons it is not in the Promise.all above. It probes vendor CLIs on
    // disk, so it is the slow one, and joining it would make the picker wait on
    // it for no reason — the blurbs are worth painting immediately. And it is
    // the one call here that is allowed to fail: a probe that times out, or a
    // transport too old to know the method, must leave the cards saying what
    // they can rather than replacing the crew view with an error. Not knowing
    // whether an engine is installed is a smaller loss than not showing it.
    if (typeof client.harnessDoctor === "function") {
      client
        .harnessDoctor({})
        .then((doctor) => {
          if (cancelled) return;
          setReports(doctor.reports);
        })
        .catch(() => {
          // Deliberately silent: see above. The cards keep `available`
          // undefined, which the picker renders as the blurb.
        });
    }
    return () => {
      cancelled = true;
    };
  }, [client, generation]);

  useEffect(() => {
    if (!client || typeof client.listBotDrafts !== "function") return;
    let cancelled = false;
    client
      .listBotDrafts()
      .then((listed) => {
        if (!cancelled) setDrafts(listed.drafts);
      })
      .catch(() => {
        if (!cancelled) setDrafts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [client, draftGeneration]);

  const reload = useCallback(() => setGeneration((n) => n + 1), []);
  const refreshHarnesses = useCallback(async () => {
    if (!client) throw new Error("No host connection.");
    const cards = (await client.listHarnesses()).harnesses.map(harnessCard);
    setHarnesses(cards);
    setHarnessesSettled(true);
    return cards;
  }, [client]);
  const reloadDrafts = useCallback(() => setDraftGeneration((n) => n + 1), []);

  const save = useCallback(
    async (botId: string | null, draft: BotDraft) => {
      if (!client) throw new Error("No host connection.");
      const saved = botId
        ? await client.updateBot({
            botId,
            ...draft,
            image: patchImage(draft.image),
          })
        : await client.createBot({
            ...draft,
            templateId: draft.templateId ?? undefined,
            // No three-way spelling on create: a new bot has no icon to keep,
            // so "none" and "leave it alone" are the same instruction.
            image: draft.image ?? undefined,
          });
      reload();
      return botRow(saved);
    },
    [client, reload],
  );

  const remove = useCallback(
    async (botId: string) => {
      if (!client) throw new Error("No host connection.");
      await client.removeBot({ botId });
      reload();
    },
    [client, reload],
  );

  const connectTool = useCallback(
    async (toolId: string) => {
      if (!client) throw new Error("No host connection.");
      await client.connectTool({ toolId });
      reload();
    },
    [client, reload],
  );

  const disconnectTool = useCallback(
    async (toolId: string) => {
      if (!client) throw new Error("No host connection.");
      await client.disconnectTool({ toolId });
      reload();
    },
    [client, reload],
  );

  const saveDraft = useCallback(
    async (draftId: string, revision: number, draft: BotDraft) => {
      if (!client) throw new Error("No host connection.");
      const saved = await client.saveBotDraft({
        draftId,
        revision,
        name: draft.name,
        instructions: draft.instructions,
        tools: draft.tools,
        harnessId: draft.harnessId,
        color: draft.color,
      });
      reload();
      reloadDrafts();
      return saved;
    },
    [client, reload, reloadDrafts],
  );

  const dismissDraft = useCallback(
    async (draftId: string, revision: number) => {
      if (!client) throw new Error("No host connection.");
      await client.dismissBotDraft({ draftId, revision });
      reloadDrafts();
    },
    [client, reloadDrafts],
  );

  const pin = useCallback(
    async (botId: string, pinned: boolean) => {
      if (!client) throw new Error("No host connection.");
      const result = await client.pinBot({ botId, pinned });
      setCrew((prev) =>
        prev ? { ...prev, bots: applyPins(prev.bots, result.pinned) } : prev,
      );
      reload();
    },
    [client, reload],
  );

  const replacePin = useCallback(
    async (botId: string, withBotId: string) => {
      if (!client) throw new Error("No host connection.");
      const result = await client.replacePinnedBot({ botId, withBotId });
      setCrew((prev) =>
        prev ? { ...prev, bots: applyPins(prev.bots, result.pinned) } : prev,
      );
      reload();
    },
    [client, reload],
  );

  const markRead = useCallback(
    async (botId: string, notificationIds: readonly string[] = []) => {
      if (!client) throw new Error("No host connection.");
      const extra = notificationIds.map((id) => id.trim()).filter(Boolean);
      await client.markBotRead(
        extra.length > 0 ? { botId, notificationIds: extra } : { botId },
      );
      // The dot goes on the click; the re-list confirms it.
      setCrew((prev) =>
        prev
          ? {
              ...prev,
              bots: prev.bots.map((bot) =>
                bot.botId === botId ? { ...bot, unread: 0 } : bot,
              ),
            }
          : prev,
      );
      reload();
    },
    [client, reload],
  );

  // A turn ending is the only thing that changes what a chat row says.
  //
  // The preview is `crew/list`'s answer, so without this a row would keep
  // quoting whatever was last said at the moment the app started: a handoff
  // Chief made, a schedule that fired, or the conversation in the pane right
  // beside it. Listed on the turn's *end* and not on its chunks — a listing
  // per token would be a listing per token, and a row that streams a sentence
  // one word at a time in the corner of your eye is worse than one that
  // arrives finished.
  useEffect(() => {
    if (!client) return;
    try {
      return client.onNotification((notification) => {
        if (notification.method !== SESSION_UPDATE) return;
        const params = notification.params as SessionUpdateParams | undefined;
        const acp = params?.acp;
        if (!acp || typeof acp !== "object") return;
        const update = (acp as { sessionUpdate?: unknown }).sessionUpdate;
        // ACP's own end-of-turn, and the host's synthesized one: both arrive
        // as `state_update`, and nothing else here is worth a round trip.
        if (update === "state_update") reload();
      });
    } catch {
      // A transport with no notification channel — an older host, a test's
      // stub. The crew still lists; it just does not re-list on its own.
      return;
    }
  }, [client, reload]);

  useEffect(() => {
    if (!client) return;
    try {
      return client.onNotification((notification) => {
        if (notification.method !== CREW_DRAFT) return;
        reloadDrafts();
        reload();
      });
    } catch {
      return;
    }
  }, [client, reload, reloadDrafts]);

  // The substitute for a notification, and not an optional one.
  //
  // #18 settled that `tools/connect` is asynchronous and that there is no
  // notification for its result: every host → client notification carries a
  // `threadId` envelope, and a connection belongs to no thread. So the client
  // polls — and the poll is also what *commits* the grant, because the host
  // only runs `drain_connect_flows()` when something asks it for the tool
  // list. Without this, a user who consented in their browser would sit in
  // front of a chip that said `connecting` for the rest of the session.
  //
  // Armed only while something is actually waiting, and stopped the moment
  // nothing is: a tab left open on the crew screen must not shell the host
  // every two seconds forever.
  const connecting = (tools ?? []).some((tool) => tool.status === "connecting");
  useEffect(() => {
    if (!client || !connecting) return;
    const timer = window.setInterval(reload, CONNECT_POLL_MS);
    return () => window.clearInterval(timer);
  }, [client, connecting, reload]);

  // Memoised so the picker is handed the same array identity between renders;
  // rebuilding it every render would defeat any memo below it.
  const readyHarnesses = useMemo(
    () =>
      harnesses && reports ? withReadiness(harnesses, reports) : harnesses,
    [harnesses, reports],
  );

  return {
    bots: crew ? crew.bots.map(botRow) : null,
    templates: crew ? crew.templates.map(templateRow) : null,
    tools,
    hostTools: crew ? crew.hostTools.map(hostToolOption) : null,
    harnesses: readyHarnesses,
    harnessesSettled,
    refreshHarnesses,
    error,
    reload,
    save,
    pin,
    replacePin,
    markRead,
    remove,
    connectTool,
    disconnectTool,
    drafts,
    reloadDrafts,
    saveDraft,
    dismissDraft,
  };
}
