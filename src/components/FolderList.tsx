//! Folders and their code threads.
//!
//! A folder is a registered repo (#16) and the container is literal: threads
//! live *inside* the folder card, because a code thread only means something
//! relative to its checkout. The ＋ in the header starts a thread already
//! pointed at that repo, which is the common case — the sidebar's New Chat row
//! is the one that has to ask.
//!
//! Folded threads are not listed at all. That is the promise fold makes: the
//! row goes away and comes back through the Inbox.
//!
//! A folder whose directory is not a git checkout is listed like any other: it
//! runs threads perfectly well, and the one thing that differs — the PR view
//! having nothing to say about it — is stated in folder settings, not in the
//! sidebar row (folders-and-auth.md).

import { useState } from "react";

import { ChevronDownIcon, FolderIcon, SlidersIcon, PlusIcon } from "./Icon";
import { Sparkle } from "./Sparkle";
import { threadStatus } from "./status";
import type { FolderWithThreads, Selection, ThreadSummary } from "./types";
import {
  anchorFor,
  isMenuKey,
  menuPositionFrom,
  type MenuPosition,
} from "./ContextMenu";

export function FolderList({
  folders,
  selection,
  leavingThreadIds = [],
  unreadThreadIds,
  menuThreadId = null,
  onSelectThread,
  onNewThread,
  onFolderSettings,
  onThreadMenu,
}: {
  folders: readonly FolderWithThreads[];
  selection: Selection;
  /** Rows on their way out — animated, then dropped by the caller. */
  leavingThreadIds?: readonly string[];
  /** Rows with something unread in the bell — the dot Mark as read clears. */
  unreadThreadIds?: ReadonlySet<string>;
  /** The row whose menu is open, held highlighted so the target is visible. */
  menuThreadId?: string | null;
  onSelectThread: (threadId: string) => void;
  onNewThread: (folderId: string) => void;
  /** Open this folder's settings (#16). Absent before a host has answered:
      there is nothing to edit about a fixture. */
  onFolderSettings?: (folderId: string) => void;
  onThreadMenu: (
    thread: ThreadSummary,
    position: MenuPosition,
    /** The row the menu was raised from — carried through to whatever the
        menu opens, so focus can go back to it (JAB-001). */
    opener?: HTMLElement,
  ) => void;
}) {
  const [collapsed, setCollapsed] = useState<readonly string[]>([]);
  const selectedThreadId =
    selection.view === "thread" ? selection.threadId : null;

  return (
    <>
      {folders.map((folder) => {
        const open = !collapsed.includes(folder.id);
        return (
          <div className="folder" key={folder.id}>
            <div className="folder-head">
              <button
                type="button"
                className="folder-toggle"
                aria-expanded={open}
                // The registered directory, and the repo it turned out to be —
                // the two things a folder row cannot show but a user picking
                // between two checkouts of the same project needs.
                title={
                  folder.repo ? `${folder.path} · ${folder.repo}` : folder.path
                }
                onClick={() =>
                  setCollapsed((current) =>
                    open
                      ? [...current, folder.id]
                      : current.filter((id) => id !== folder.id),
                  )
                }
              >
                <ChevronDownIcon className="chev" />
                {/* The glyph carries the same state as the chevron: an open
                    folder for an expanded one. */}
                <FolderIcon open={open} />
                <span className="name">{folder.name}</span>
                {!open && (
                  <span className="count">{folder.threads.length}</span>
                )}
              </button>
              {onFolderSettings && (
                <button
                  type="button"
                  className="folder-add"
                  title={`Folder settings for ${folder.name}`}
                  aria-label={`Folder settings for ${folder.name}`}
                  onClick={() => onFolderSettings(folder.id)}
                >
                  <SlidersIcon />
                </button>
              )}
              <button
                type="button"
                className="folder-add"
                title={`New thread in ${folder.name}`}
                aria-label={`New thread in ${folder.name}`}
                onClick={() => onNewThread(folder.id)}
              >
                <PlusIcon />
              </button>
            </div>
            {open &&
              folder.threads.map((thread) => (
                <ThreadRow
                  key={thread.id}
                  thread={thread}
                  selected={selectedThreadId === thread.id}
                  leaving={leavingThreadIds.includes(thread.id)}
                  unread={unreadThreadIds?.has(thread.id) ?? false}
                  menuOpen={menuThreadId === thread.id}
                  onSelect={onSelectThread}
                  onMenu={onThreadMenu}
                />
              ))}
          </div>
        );
      })}
    </>
  );
}

function ThreadRow({
  thread,
  selected,
  leaving,
  unread,
  menuOpen,
  onSelect,
  onMenu,
}: {
  thread: ThreadSummary;
  selected: boolean;
  leaving: boolean;
  unread: boolean;
  menuOpen: boolean;
  onSelect: (threadId: string) => void;
  onMenu: (
    thread: ThreadSummary,
    position: MenuPosition,
    /** The row the menu was raised from — carried through to whatever the
        menu opens, so focus can go back to it (JAB-001). */
    opener?: HTMLElement,
  ) => void;
}) {
  const status = threadStatus(thread);
  const className = [
    "thread-row",
    leaving ? "leaving" : "",
    unread ? "unread" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button
      type="button"
      className={className}
      aria-current={selected}
      aria-label={`${thread.title}, ${status.label}${unread ? ", unread" : ""}`}
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      data-menu-open={menuOpen || undefined}
      data-thread-id={thread.id}
      onClick={() => onSelect(thread.id)}
      onContextMenu={(event) => {
        event.preventDefault();
        onMenu(thread, menuPositionFrom(event), event.currentTarget);
      }}
      onKeyDown={(event) => {
        if (!isMenuKey(event)) return;
        event.preventDefault();
        onMenu(thread, anchorFor(event.currentTarget), event.currentTarget);
      }}
    >
      <Sparkle tone={status.tone} title={status.label} seed={thread.id} />
      <span className="title">{thread.title}</span>
      {unread && <span className="unread-dot" aria-hidden="true" />}
    </button>
  );
}
