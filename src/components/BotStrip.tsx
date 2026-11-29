//! The crew as chat rows. One bot per line: face, name, and the last thing
//! said in its standing thread — the list a messenger has, because that is
//! what these are (#6: every bot has one conversation that lives as long as it
//! does, and clicking a face opens it).
//!
//! Chief stays first and keeps a wider face, because it is the one bot you
//! talk to about the others. Pinned bots come next, in the order they were
//! pinned, each with a small pin beside its name (JAB-006); everyone else
//! follows in the host's order. The pins are the host's — `crew/list` carries
//! `pinnedOrder` — so the order survives a reload; the sort here only makes
//! sure a fixture or an older answer draws the same picture.
//!
//! Right-click (or the Menu key / Shift+F10) opens the bot's own menu: pin,
//! mark its threads read, replace a pinned slot, edit. Advanced settings also
//! stay behind the gear in each bot's chat header.

import { Avatar } from "./avatar";
import {
  isMenuKey,
  anchorFor,
  menuPositionFrom,
  type MenuPosition,
} from "./ContextMenu";
import { PinIcon, PlusIcon } from "./Icon";
import type { Bot, Selection } from "./types";

function isPinned(bot: Bot): boolean {
  return bot.pinnedOrder !== undefined && bot.pinnedOrder !== null;
}

/**
 * Chief, then pinned bots by slot, then everyone else in the order given.
 * Stable, so two bots the host left in a particular order stay in it.
 */
export function orderBots(bots: readonly Bot[]): Bot[] {
  const chief = bots.filter((bot) => bot.isChief);
  const pinned = bots
    .filter((bot) => !bot.isChief && isPinned(bot))
    .sort((a, b) => (a.pinnedOrder ?? 0) - (b.pinnedOrder ?? 0));
  const rest = bots.filter((bot) => !bot.isChief && !isPinned(bot));
  return [...chief, ...pinned, ...rest];
}

export function BotStrip({
  bots,
  selection,
  unreadBotIds,
  menuBotId = null,
  onSelectBot,
  onAddBot,
  onBotMenu,
}: {
  bots: readonly Bot[];
  selection: Selection;
  /** Bots with something unread anywhere in the bell, beyond the host's own
      dot — the two together are what the red dot means. */
  unreadBotIds?: ReadonlySet<string>;
  /** The bot whose menu is open, held highlighted so the target is visible. */
  menuBotId?: string | null;
  onSelectBot: (botId: string) => void;
  /** Chat-first create: opens a shaping thread, not the editor form. */
  onAddBot?: () => void;
  /** Open this bot's context menu at a point (JAB-001). */
  onBotMenu?: (
    bot: Bot,
    position: MenuPosition,
    /** The row the menu was raised from (JAB-001). */
    opener?: HTMLElement,
  ) => void;
}) {
  const ordered = orderBots(bots);
  const selectedBotId = selection.view === "bot" ? selection.botId : null;

  return (
    <div className="bot-list">
      {ordered.map((bot) => (
        <BotRow
          key={bot.id}
          bot={bot}
          chief={bot.isChief}
          selected={selectedBotId === bot.id}
          unread={Boolean(bot.unread) || (unreadBotIds?.has(bot.id) ?? false)}
          menuOpen={menuBotId === bot.id}
          onSelect={onSelectBot}
          onMenu={onBotMenu}
        />
      ))}
      {onAddBot && (
        <button type="button" className="bot-row" onClick={onAddBot}>
          <span className="av bot-row-add" aria-hidden="true">
            <PlusIcon />
          </span>
          <span className="who">
            <span className="nm">New bot</span>
            <span className="say persona">Talk it into being</span>
          </span>
        </button>
      )}
    </div>
  );
}

function BotRow({
  bot,
  chief = false,
  selected,
  unread,
  menuOpen,
  onSelect,
  onMenu,
}: {
  bot: Bot;
  chief?: boolean;
  selected: boolean;
  unread: boolean;
  menuOpen: boolean;
  onSelect: (botId: string) => void;
  onMenu?: (
    bot: Bot,
    position: MenuPosition,
    /** The row the menu was raised from (JAB-001). */
    opener?: HTMLElement,
  ) => void;
}) {
  const pinned = !chief && isPinned(bot);
  const className = ["bot-row", chief ? "chief" : "", pinned ? "pinned" : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <button
      type="button"
      className={className}
      aria-current={selected}
      aria-haspopup={onMenu ? "menu" : undefined}
      aria-expanded={onMenu ? menuOpen : undefined}
      data-menu-open={menuOpen || undefined}
      data-bot-id={bot.id}
      onClick={() => onSelect(bot.id)}
      onContextMenu={(event) => {
        if (!onMenu) return;
        event.preventDefault();
        onMenu(bot, menuPositionFrom(event), event.currentTarget);
      }}
      onKeyDown={(event) => {
        if (!onMenu || !isMenuKey(event)) return;
        event.preventDefault();
        onMenu(bot, anchorFor(event.currentTarget), event.currentTarget);
      }}
    >
      <Avatar
        name={bot.name}
        color={bot.color}
        image={bot.image}
        unread={unread}
      />
      <span className="who">
        <span className="nm">
          <span className="nm-text">{bot.name}</span>
          {pinned && (
            <span className="pin-mark" title="Pinned">
              <PinIcon />
              <span className="sr-only">, pinned</span>
            </span>
          )}
        </span>
        {/* The chat's own words when there are any. A bot nobody has talked to
            yet has no last line, so the row says what the bot is *for* — the
            only other true thing there is to say about a conversation that has
            not started — and marks it as the standing description rather than
            something that was said. */}
        <span className={bot.preview ? "say" : "say persona"}>
          {bot.preview ?? bot.instructions}
        </span>
      </span>
    </button>
  );
}
