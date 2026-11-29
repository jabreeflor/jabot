//! The crew as chat rows. One bot per line: face, name, and the last thing
//! said in its standing thread — the list a messenger has, because that is
//! what these are (#6: every bot has one conversation that lives as long as it
//! does, and clicking a face opens it).
//!
//! Chief stays first and keeps a wider face, because it is the one bot you
//! talk to about the others. Advanced bot settings live behind the gear icon
//! inside each bot's own chat header rather than a separate Crew screen.

import { Avatar } from "./avatar";
import { PlusIcon } from "./Icon";
import type { Bot, Selection } from "./types";

export function BotStrip({
  bots,
  selection,
  onSelectBot,
  onAddBot,
}: {
  bots: readonly Bot[];
  selection: Selection;
  onSelectBot: (botId: string) => void;
  /** Chat-first create: opens a shaping thread, not the editor form. */
  onAddBot?: () => void;
}) {
  const chief = bots.find((bot) => bot.isChief);
  const crew = bots.filter((bot) => !bot.isChief);
  const selectedBotId = selection.view === "bot" ? selection.botId : null;

  return (
    <div className="bot-list">
      {chief && (
        <BotRow
          bot={chief}
          chief
          selected={selectedBotId === chief.id}
          onSelect={onSelectBot}
        />
      )}
      {crew.map((bot) => (
        <BotRow
          key={bot.id}
          bot={bot}
          selected={selectedBotId === bot.id}
          onSelect={onSelectBot}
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
  onSelect,
}: {
  bot: Bot;
  chief?: boolean;
  selected: boolean;
  onSelect: (botId: string) => void;
}) {
  return (
    <button
      type="button"
      className={chief ? "bot-row chief" : "bot-row"}
      aria-current={selected}
      onClick={() => onSelect(bot.id)}
    >
      <Avatar
        name={bot.name}
        color={bot.color}
        image={bot.image}
        unread={bot.unread}
      />
      <span className="who">
        <span className="nm">{bot.name}</span>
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
