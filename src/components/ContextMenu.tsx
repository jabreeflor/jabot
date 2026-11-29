//! The one context-menu primitive both row menus are built from (JAB-001).
//!
//! A menu here behaves like the platform's: it opens at the pointer (or at
//! the row, from the keyboard), focus lands on the first live item, the arrow
//! keys walk it with wrap-around, Home/End jump, Enter or Space picks, a
//! letter picks the item it is drawn beside, and Escape, Tab, a click
//! anywhere else, or the window changing size closes it. Closing puts focus
//! back on whatever opened it, so a keyboard user is never dropped at the top
//! of the document.
//!
//! Placement is measured, not guessed. The old menu clamped against a
//! hard-coded 195×190 box, which was wrong the moment an item was added; this
//! reads the menu's real size after layout and keeps it inside the viewport,
//! flipping above the pointer when there is no room below. `html` is zoomed
//! by `--ui-scale`, so the pointer is in screen pixels and the style is in
//! zoomed ones — `uiScale()` converts between them.

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";

import { uiScale } from "./uiScale";

export interface MenuPosition {
  x: number;
  y: number;
}

export interface MenuItem {
  kind?: "item";
  id: string;
  label: string;
  icon?: ReactNode;
  /** A single letter, drawn on the right and pressed to pick the item. */
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface MenuSeparator {
  kind: "separator";
  id: string;
}

export type MenuEntry = MenuItem | MenuSeparator;

/** Breathing room between the menu and the window edge, in screen pixels. */
const EDGE = 8;

function isItem(entry: MenuEntry): entry is MenuItem {
  return entry.kind !== "separator";
}

/**
 * Where a menu of this size goes so it stays on screen. Exported for the
 * tests, which have no layout engine to measure with.
 */
export function placeMenu(
  position: MenuPosition,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  scale: number,
): { left: number; top: number } {
  const width = size.width * scale;
  const height = size.height * scale;
  const maxX = Math.max(EDGE, viewport.width - width - EDGE);
  const x = Math.min(Math.max(position.x, EDGE), maxX);
  // Below the pointer when it fits; above it when it does not and there is
  // room up there; otherwise pinned to the bottom edge.
  let y = position.y;
  if (y + height > viewport.height - EDGE) {
    y =
      position.y - height >= EDGE
        ? position.y - height
        : Math.max(EDGE, viewport.height - height - EDGE);
  }
  return { left: x / scale, top: y / scale };
}

/** The point a keyboard-opened menu anchors to: just under the row's start. */
export function anchorFor(element: Element): MenuPosition {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + 12, y: rect.bottom - 4 };
}

/**
 * True for the keys that ask for a context menu without a pointer: the
 * dedicated Menu key and Shift+F10. Browsers usually turn these into a
 * `contextmenu` event on their own; handling them here as well is what makes
 * the gesture work in every webview and in tests.
 */
export function isMenuKey(event: { key: string; shiftKey: boolean }): boolean {
  return event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
}

/**
 * The menu's position for a `contextmenu` event. A keyboard-raised one
 * arrives with zero coordinates, which would open the menu in the window's
 * corner; anchor it to the row instead.
 */
export function menuPositionFrom(event: {
  clientX: number;
  clientY: number;
  currentTarget: Element;
}): MenuPosition {
  if (event.clientX === 0 && event.clientY === 0) {
    return anchorFor(event.currentTarget);
  }
  return { x: event.clientX, y: event.clientY };
}

export function ContextMenu({
  label,
  position,
  entries,
  onClose,
  className,
  returnFocus,
}: {
  /** Names what the menu is about — the thread or the bot — for a screen
      reader, so a mis-aimed right-click is obvious before anything is picked. */
  label: string;
  position: MenuPosition;
  entries: readonly MenuEntry[];
  onClose: () => void;
  className?: string;
  /** The row the menu was raised from. A right-click does not focus the
      row, so `document.activeElement` at open is not a reliable opener;
      the caller passes the element explicitly (JAB-001). */
  returnFocus?: HTMLElement | null;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [placed, setPlaced] = useState<{ left: number; top: number }>(() => {
    const scale = uiScale();
    return { left: position.x / scale, top: position.y / scale };
  });

  const items = entries.filter(isItem);
  const enabled = items.filter((item) => !item.disabled);

  // Measure after layout, before paint, so the menu never flashes off-screen.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    setPlaced(
      placeMenu(
        position,
        { width: menu.offsetWidth, height: menu.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
        uiScale(),
      ),
    );
  }, [position]);

  // Focus in on open, and back out to the opener on close.
  useEffect(() => {
    const opener =
      returnFocus ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    const menu = menuRef.current;
    menu
      ?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled])')
      ?.focus();
    return () => {
      // Only when focus is still inside the closing menu (or nowhere): an
      // item that opened a dialog has already moved it, and pulling it back
      // would steal it from the dialog.
      const active = document.activeElement;
      const lost =
        !active ||
        active === document.body ||
        (menu?.contains(active) ?? false);
      if (lost && opener?.isConnected) opener.focus();
    };
    // Focus moves in once, on open; the opener is fixed for the menu's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    }
    function onResize() {
      onClose();
    }
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("resize", onResize);
    window.addEventListener("blur", onResize);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("blur", onResize);
    };
  }, [onClose]);

  function pick(item: MenuItem) {
    if (item.disabled) return;
    item.onSelect();
  }

  function focusAt(index: number) {
    const nodes = [
      ...(menuRef.current?.querySelectorAll<HTMLElement>(
        '[role="menuitem"]:not([aria-disabled])',
      ) ?? []),
    ];
    if (nodes.length === 0) return;
    const wrapped = ((index % nodes.length) + nodes.length) % nodes.length;
    nodes[wrapped].focus();
  }

  function currentIndex(): number {
    const nodes = [
      ...(menuRef.current?.querySelectorAll<HTMLElement>(
        '[role="menuitem"]:not([aria-disabled])',
      ) ?? []),
    ];
    return nodes.indexOf(document.activeElement as HTMLElement);
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        focusAt(currentIndex() + 1);
        return;
      case "ArrowUp":
        event.preventDefault();
        focusAt(currentIndex() < 0 ? -1 : currentIndex() - 1);
        return;
      case "Home":
        event.preventDefault();
        focusAt(0);
        return;
      case "End":
        event.preventDefault();
        focusAt(-1);
        return;
      case "Escape":
      case "Tab":
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      case "Enter":
      case " ": {
        event.preventDefault();
        const index = currentIndex();
        if (index >= 0) pick(enabled[index]);
        return;
      }
      default: {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key.length !== 1) return;
        const letter = event.key.toLowerCase();
        const match = enabled.find(
          (item) => item.shortcut?.toLowerCase() === letter,
        );
        if (match) {
          event.preventDefault();
          pick(match);
        }
      }
    }
  }

  return (
    <div
      className={className ? `ctx-menu ${className}` : "ctx-menu"}
      role="menu"
      aria-label={label}
      aria-orientation="vertical"
      ref={menuRef}
      style={{ left: placed.left, top: placed.top }}
      onKeyDown={onKeyDown}
      // The menu is its own world: a right-click inside it is not a request
      // for the browser's menu on top of ours.
      onContextMenu={(event) => event.preventDefault()}
    >
      {entries.map((entry) =>
        isItem(entry) ? (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={entry.danger ? "danger" : undefined}
            aria-disabled={entry.disabled ? true : undefined}
            aria-keyshortcuts={entry.shortcut?.toUpperCase()}
            data-item={entry.id}
            onClick={() => pick(entry)}
            onMouseEnter={(event) => {
              if (!entry.disabled) event.currentTarget.focus();
            }}
          >
            <span className="ctx-ic" aria-hidden="true">
              {entry.icon}
            </span>
            <span className="ctx-label">{entry.label}</span>
            {entry.shortcut && (
              <kbd className="ctx-key" aria-hidden="true">
                {entry.shortcut.toUpperCase()}
              </kbd>
            )}
          </button>
        ) : (
          <div key={entry.id} className="sep" role="separator" />
        ),
      )}
    </div>
  );
}
