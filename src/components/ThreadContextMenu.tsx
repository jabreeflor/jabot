//! Right-click (or Menu key / Shift+F10) on a code thread row (JAB-001).
//!
//! Four verbs, in the order the reference menus put them: **Mark as read**,
//! **Rename**, **Archive**, and — alone below a rule, in red — **Delete**.
//! Mark as read is offered only when the row is actually unread; drawn
//! disabled otherwise, so the menu keeps its shape and the item says why it
//! cannot be picked rather than vanishing.
//!
//! The two fold items stay, in their own group. Neither is a delete — the
//! thread keeps running, it just stops taking up sidebar space until it has
//! something to say (#5) — and they differ only in the policy they leave
//! behind: "Disappear until done" keeps whatever the thread already had, and
//! "Wait for Inbox" is the quieter one that lets the host answer reads while
//! nobody is watching (#26). Both are hidden for a row that cannot be folded,
//! because the transition table refuses to re-sleep a thread that has already
//! come back to you.
//!
//! Delete never runs from here. It asks first, naming the thread — see
//! `ConfirmDeleteDialog`.

import { ContextMenu, type MenuEntry, type MenuPosition } from "./ContextMenu";
import { canFold } from "./FoldButton";
import {
  ArchiveIcon,
  InboxIcon,
  MarkReadIcon,
  PencilIcon,
  TrashIcon,
} from "./Icon";
import type { FoldPolicy, ThreadState } from "./types";

export type { MenuPosition } from "./ContextMenu";

export function ThreadContextMenu({
  threadTitle,
  threadState,
  unread = false,
  position,
  returnFocus,
  onMarkRead,
  onRename,
  onFold,
  onArchive,
  onUnarchive,
  onDelete,
  onClose,
}: {
  threadTitle: string;
  /** Decides whether the fold items are offered at all. */
  threadState: ThreadState;
  /** Whether the row has anything unread — enables Mark as read. */
  unread?: boolean;
  position: MenuPosition;
  /** The row the menu was raised from; focus goes back to it on close. */
  returnFocus?: HTMLElement | null;
  onMarkRead?: () => void;
  onRename?: () => void;
  /** `undefined` policy is "Disappear until done" — keep the current one. */
  onFold: (policy?: FoldPolicy) => void;
  onArchive: () => void;
  /** Restore an archived thread back to active (JAB-018). */
  onUnarchive?: () => void;
  /** Asks for confirmation; never deletes on its own. */
  onDelete: () => void;
  onClose: () => void;
}) {
  const entries: MenuEntry[] = [];
  if (onMarkRead) {
    entries.push(
      {
        id: "mark-read",
        label: "Mark as read",
        icon: <MarkReadIcon />,
        shortcut: "u",
        disabled: !unread,
        onSelect: onMarkRead,
      },
      { kind: "separator", id: "sep-read" },
    );
  }
  if (onRename) {
    entries.push({
      id: "rename",
      label: "Rename",
      icon: <PencilIcon />,
      shortcut: "r",
      onSelect: onRename,
    });
  }
  if (threadState === "archived" && onUnarchive) {
    entries.push({
      id: "unarchive",
      label: "Unarchive",
      icon: <ArchiveIcon />,
      shortcut: "a",
      onSelect: onUnarchive,
    });
  } else {
    entries.push({
      id: "archive",
      label: "Archive",
      icon: <ArchiveIcon />,
      shortcut: "a",
      onSelect: onArchive,
    });
  }
  if (canFold(threadState)) {
    entries.push(
      { kind: "separator", id: "sep-fold" },
      {
        id: "fold",
        label: "Disappear until done",
        icon: <InboxIcon />,
        onSelect: () => onFold(),
      },
      {
        id: "fold-wait",
        label: "Wait for Inbox",
        icon: <InboxIcon />,
        onSelect: () => onFold("wait_for_inbox"),
      },
    );
  }
  entries.push(
    { kind: "separator", id: "sep-delete" },
    {
      id: "delete",
      label: "Delete",
      icon: <TrashIcon />,
      shortcut: "d",
      danger: true,
      onSelect: onDelete,
    },
  );

  return (
    <ContextMenu
      label={threadTitle}
      position={position}
      returnFocus={returnFocus}
      entries={entries}
      onClose={onClose}
      className="thread-menu"
    />
  );
}
