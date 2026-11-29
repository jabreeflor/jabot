//! Right-click (or Menu key / Shift+F10) on a bot row (JAB-001).
//!
//! A bot is a person in the list, not a task, so its menu is about the list:
//!
//! - **Pin / Unpin** keeps it directly under Chief, in pin order (JAB-006).
//! - **Mark all bot threads as read (N)** clears every unread card on every
//!   thread the bot owns in one host call (JAB-007). The count is in the
//!   label because "mark a bot read" could mean one conversation or all of
//!   them; saying how many it will touch is the answer. With nothing waiting
//!   the item stays, disabled, and says so.
//! - **Replace with different bot** — only on a pinned bot — swaps who sits in
//!   that slot (JAB-008). It moves the pin and nothing else: both bots keep
//!   their history, settings and running sessions.
//! - **Edit bot** opens the editor, which is how a bot is changed now that
//!   there is no Crew screen.
//!
//! Chief is first by construction, so it has no pin items — only the read
//! sweep and the editor.

import { ContextMenu, type MenuEntry, type MenuPosition } from "./ContextMenu";
import {
  MarkReadIcon,
  PinIcon,
  SlidersIcon,
  SwapIcon,
  UnpinIcon,
} from "./Icon";
import type { Bot } from "./types";

export function botMarkReadLabel(count: number): string {
  return count > 0
    ? `Mark all bot threads as read (${count})`
    : "No unread bot threads";
}

export function BotContextMenu({
  bot,
  unreadCount,
  canReplace = true,
  position,
  returnFocus,
  onTogglePin,
  onMarkRead,
  onReplace,
  onEdit,
  onClose,
}: {
  bot: Bot;
  /** Unread notifications across every thread this bot owns. */
  unreadCount: number;
  /** False when there is no other bot to swap in. */
  canReplace?: boolean;
  position: MenuPosition;
  /** The row the menu was raised from; focus goes back to it on close. */
  returnFocus?: HTMLElement | null;
  onTogglePin?: () => void;
  onMarkRead: () => void;
  onReplace?: () => void;
  onEdit?: () => void;
  onClose: () => void;
}) {
  const pinned = bot.pinnedOrder !== undefined && bot.pinnedOrder !== null;
  const entries: MenuEntry[] = [];
  if (!bot.isChief && onTogglePin) {
    entries.push({
      id: "pin",
      label: pinned ? "Unpin" : "Pin",
      icon: pinned ? <UnpinIcon /> : <PinIcon />,
      shortcut: "p",
      onSelect: onTogglePin,
    });
  }
  entries.push({
    id: "mark-read",
    label: botMarkReadLabel(unreadCount),
    icon: <MarkReadIcon />,
    shortcut: "u",
    disabled: unreadCount === 0,
    onSelect: onMarkRead,
  });
  if (!bot.isChief && pinned && onReplace) {
    entries.push({
      id: "replace",
      label: "Replace with different bot",
      icon: <SwapIcon />,
      disabled: !canReplace,
      onSelect: onReplace,
    });
  }
  if (onEdit) {
    entries.push(
      { kind: "separator", id: "sep-edit" },
      {
        id: "edit",
        label: "Edit bot",
        icon: <SlidersIcon />,
        shortcut: "e",
        onSelect: onEdit,
      },
    );
  }

  return (
    <ContextMenu
      label={bot.name}
      position={position}
      returnFocus={returnFocus}
      entries={entries}
      onClose={onClose}
      className="bot-menu"
    />
  );
}
