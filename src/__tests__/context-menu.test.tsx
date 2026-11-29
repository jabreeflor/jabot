/**
 * The context-menu primitive and the two menus built from it (JAB-001).
 *
 * jsdom has no layout engine, so placement is tested through the exported
 * `placeMenu` (pure) plus one case that fakes the menu's measured size. The
 * keyboard, focus and dismissal behaviour is driven for real.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  anchorFor,
  ContextMenu,
  isMenuKey,
  menuPositionFrom,
  placeMenu,
  type MenuEntry,
} from "../components/ContextMenu";
import { BotContextMenu, botMarkReadLabel } from "../components/BotContextMenu";
import { ThreadContextMenu } from "../components/ThreadContextMenu";
import type { Bot, ThreadState } from "../components/types";

const VIEWPORT = { width: 800, height: 600 };
const SIZE = { width: 100, height: 50 };

describe("placeMenu", () => {
  it("opens at the pointer when it fits", () => {
    expect(placeMenu({ x: 100, y: 120 }, SIZE, VIEWPORT, 1)).toEqual({
      left: 100,
      top: 120,
    });
  });

  it("clamps to the right and left edges", () => {
    expect(placeMenu({ x: 790, y: 10 }, SIZE, VIEWPORT, 1).left).toBe(692);
    expect(placeMenu({ x: 0, y: 10 }, SIZE, VIEWPORT, 1).left).toBe(8);
  });

  it("keeps the edge margin when the menu is wider than the window", () => {
    const wide = { width: 900, height: 50 };
    expect(placeMenu({ x: 300, y: 10 }, wide, VIEWPORT, 1).left).toBe(8);
  });

  it("flips above the pointer when there is no room below", () => {
    expect(placeMenu({ x: 10, y: 580 }, SIZE, VIEWPORT, 1).top).toBe(530);
  });

  it("pins to the bottom edge when it fits neither below nor above", () => {
    const tall = { width: 100, height: 150 };
    const short = { width: 800, height: 200 };
    // Not enough room above the pointer, so sit against the bottom margin.
    expect(placeMenu({ x: 10, y: 100 }, tall, short, 1).top).toBe(42);
    // Taller than the window: the top margin wins.
    expect(
      placeMenu({ x: 10, y: 50 }, { width: 100, height: 190 }, short, 1).top,
    ).toBe(8);
  });

  it("converts screen pixels to zoomed CSS pixels by the UI scale", () => {
    // 2x zoom: the menu is 200 screen px wide, and styles are halved.
    expect(placeMenu({ x: 100, y: 100 }, SIZE, VIEWPORT, 2)).toEqual({
      left: 50,
      top: 50,
    });
  });
});

describe("anchorFor / isMenuKey / menuPositionFrom", () => {
  function elementWithRect(rect: Partial<DOMRect>): HTMLElement {
    const element = document.createElement("div");
    element.getBoundingClientRect = () => ({ ...rect }) as DOMRect;
    return element;
  }

  it("anchors under the start of the row", () => {
    const row = elementWithRect({ left: 20, bottom: 90 });
    expect(anchorFor(row)).toEqual({ x: 32, y: 86 });
  });

  it("recognises the Menu key and Shift+F10, and nothing else", () => {
    expect(isMenuKey({ key: "ContextMenu", shiftKey: false })).toBe(true);
    expect(isMenuKey({ key: "F10", shiftKey: true })).toBe(true);
    expect(isMenuKey({ key: "F10", shiftKey: false })).toBe(false);
    expect(isMenuKey({ key: "Enter", shiftKey: true })).toBe(false);
  });

  it("uses the pointer position, or the row for a keyboard-raised event", () => {
    const row = elementWithRect({ left: 0, bottom: 40 });
    expect(
      menuPositionFrom({ clientX: 5, clientY: 6, currentTarget: row }),
    ).toEqual({ x: 5, y: 6 });
    // Zero coordinates are how a keyboard-raised contextmenu arrives.
    expect(
      menuPositionFrom({ clientX: 0, clientY: 0, currentTarget: row }),
    ).toEqual({ x: 12, y: 36 });
  });
});

/** Three live items, one disabled, one after a rule. */
function entries(spies: Record<string, () => void>): MenuEntry[] {
  return [
    { id: "a", label: "Alpha", shortcut: "a", onSelect: spies.a },
    {
      id: "b",
      label: "Beta",
      shortcut: "b",
      disabled: true,
      onSelect: spies.b,
    },
    { id: "c", label: "Gamma", shortcut: "c", onSelect: spies.c },
    { kind: "separator", id: "sep" },
    { id: "d", label: "Delta", danger: true, onSelect: spies.d },
  ];
}

function setup(onClose = vi.fn()) {
  const spies = { a: vi.fn(), b: vi.fn(), c: vi.fn(), d: vi.fn() };
  render(
    <ContextMenu
      label="Thing"
      position={{ x: 10, y: 20 }}
      entries={entries(spies)}
      onClose={onClose}
    />,
  );
  const menu = screen.getByRole("menu", { name: "Thing" });
  return { spies, onClose, menu };
}

const item = (name: string) => screen.getByRole("menuitem", { name });

describe("ContextMenu", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders items, a separator, danger and disabled states, shortcuts", () => {
    setup();
    expect(screen.getAllByRole("menuitem")).toHaveLength(4);
    expect(screen.getByRole("separator")).toBeInTheDocument();
    expect(item("Delta")).toHaveClass("danger");
    expect(item("Beta")).toHaveAttribute("aria-disabled", "true");
    expect(item("Alpha")).not.toHaveAttribute("aria-disabled");
    expect(item("Alpha")).toHaveAttribute("aria-keyshortcuts", "A");
  });

  it("adds an extra class name when given", () => {
    render(
      <ContextMenu
        label="X"
        position={{ x: 0, y: 0 }}
        entries={[]}
        onClose={() => undefined}
        className="thread-menu"
      />,
    );
    expect(screen.getByRole("menu")).toHaveClass("ctx-menu", "thread-menu");
  });

  it("focuses the first enabled item on open", () => {
    setup();
    expect(item("Alpha")).toHaveFocus();
  });

  it("handles a menu with no focusable items", () => {
    render(
      <ContextMenu
        label="Empty"
        position={{ x: 0, y: 0 }}
        entries={[{ id: "x", label: "Off", disabled: true, onSelect: vi.fn() }]}
        onClose={() => undefined}
      />,
    );
    const menu = screen.getByRole("menu");
    // Nothing to land on, and arrows must not throw.
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    fireEvent.keyDown(menu, { key: "Home" });
    fireEvent.keyDown(menu, { key: "Enter" });
    expect(document.body).toHaveFocus();
  });

  it("walks with the arrows, skipping disabled items and wrapping", async () => {
    const user = userEvent.setup();
    setup();
    await user.keyboard("{ArrowDown}");
    expect(item("Gamma")).toHaveFocus(); // skipped Beta
    await user.keyboard("{ArrowDown}");
    expect(item("Delta")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(item("Alpha")).toHaveFocus(); // wrapped
    await user.keyboard("{ArrowUp}");
    expect(item("Delta")).toHaveFocus(); // wrapped back
    await user.keyboard("{ArrowUp}");
    expect(item("Gamma")).toHaveFocus();
  });

  it("jumps with Home and End", async () => {
    const user = userEvent.setup();
    setup();
    await user.keyboard("{End}");
    expect(item("Delta")).toHaveFocus();
    await user.keyboard("{Home}");
    expect(item("Alpha")).toHaveFocus();
  });

  it("ArrowUp with nothing focused goes to the last item", () => {
    const { menu } = setup();
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(item("Delta")).toHaveFocus();
  });

  it("Enter and Space pick the focused item", async () => {
    const user = userEvent.setup();
    const { spies } = setup();
    await user.keyboard("{Enter}");
    expect(spies.a).toHaveBeenCalledTimes(1);
    await user.keyboard("{ArrowDown}{ }");
    expect(spies.c).toHaveBeenCalledTimes(1);
  });

  it("Enter with no item focused picks nothing", () => {
    const { menu, spies } = setup();
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(menu, { key: "Enter" });
    expect(spies.a).not.toHaveBeenCalled();
  });

  it("Escape and Tab close the menu", () => {
    const { menu, onClose } = setup();
    expect(fireEvent.keyDown(menu, { key: "Escape" })).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
    // Tab is not allowed to leave the menu open behind the focus.
    expect(fireEvent.keyDown(menu, { key: "Tab" })).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("a letter picks the matching enabled item, in either case", async () => {
    const user = userEvent.setup();
    const { spies } = setup();
    await user.keyboard("c");
    expect(spies.c).toHaveBeenCalledTimes(1);
    await user.keyboard("{Shift>}A{/Shift}");
    expect(spies.a).toHaveBeenCalledTimes(1);
  });

  it("ignores a disabled item's letter, unknown letters and non-letters", async () => {
    const user = userEvent.setup();
    const { spies } = setup();
    await user.keyboard("bz1");
    await user.keyboard("{Shift}{F2}");
    for (const spy of Object.values(spies)) expect(spy).not.toHaveBeenCalled();
  });

  it("leaves modified letters to the platform", () => {
    const { menu, spies } = setup();
    fireEvent.keyDown(menu, { key: "a", metaKey: true });
    fireEvent.keyDown(menu, { key: "a", ctrlKey: true });
    fireEvent.keyDown(menu, { key: "a", altKey: true });
    expect(spies.a).not.toHaveBeenCalled();
  });

  it("clicking picks an item, but not a disabled one", async () => {
    const user = userEvent.setup();
    const { spies } = setup();
    await user.click(item("Gamma"));
    expect(spies.c).toHaveBeenCalledTimes(1);
    await user.click(item("Beta"));
    expect(spies.b).not.toHaveBeenCalled();
  });

  it("hovering focuses a live item and passes over a disabled one", async () => {
    const user = userEvent.setup();
    setup();
    await user.hover(item("Delta"));
    expect(item("Delta")).toHaveFocus();
    await user.hover(item("Beta"));
    expect(item("Delta")).toHaveFocus();
  });

  it("closes on a mousedown outside, not inside", () => {
    const { menu, onClose } = setup();
    fireEvent.mouseDown(menu);
    fireEvent.mouseDown(item("Alpha"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes when the window resizes or loses focus", () => {
    const { onClose } = setup();
    fireEvent(window, new Event("resize"));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent(window, new Event("blur"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("keeps the browser's own menu off a right-click inside", () => {
    const { menu } = setup();
    expect(fireEvent.contextMenu(menu)).toBe(false);
    expect(fireEvent.contextMenu(item("Alpha"))).toBe(false);
  });

  it("keeps the menu inside the window using its measured size", () => {
    const width = vi
      .spyOn(HTMLElement.prototype, "offsetWidth", "get")
      .mockReturnValue(200);
    const height = vi
      .spyOn(HTMLElement.prototype, "offsetHeight", "get")
      .mockReturnValue(100);
    const { innerWidth, innerHeight } = window;
    render(
      <ContextMenu
        label="Near the corner"
        position={{ x: innerWidth - 5, y: innerHeight - 5 }}
        entries={[{ id: "a", label: "A", onSelect: vi.fn() }]}
        onClose={() => undefined}
      />,
    );
    const menu = screen.getByRole("menu", { name: "Near the corner" });
    expect(menu.style.left).toBe(`${innerWidth - 200 - 8}px`);
    expect(menu.style.top).toBe(`${innerHeight - 5 - 100}px`);
    width.mockRestore();
    height.mockRestore();
  });
});

describe("ContextMenu focus return", () => {
  function Harness({ moveFocus = false }: { moveFocus?: boolean }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          opener
        </button>
        <input aria-label="elsewhere" />
        {open && (
          <ContextMenu
            label="M"
            position={{ x: 0, y: 0 }}
            onClose={() => setOpen(false)}
            entries={[
              {
                id: "go",
                label: "Go",
                onSelect: () => {
                  if (moveFocus) screen.getByLabelText("elsewhere").focus();
                  setOpen(false);
                },
              },
            ]}
          />
        )}
      </>
    );
  }

  it("puts focus back on the opener when the menu closes", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "opener" }));
    expect(screen.getByRole("menuitem")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "opener" })).toHaveFocus();
  });

  it("does not steal focus an item already moved elsewhere", async () => {
    const user = userEvent.setup();
    render(<Harness moveFocus />);
    await user.click(screen.getByRole("button", { name: "opener" }));
    await user.keyboard("{Enter}");
    expect(screen.getByLabelText("elsewhere")).toHaveFocus();
  });

  it("restores focus when it fell to the body", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "opener" });
    await user.click(opener);
    (document.activeElement as HTMLElement).blur();
    fireEvent.mouseDown(document.body);
    expect(opener).toHaveFocus();
  });

  it("survives an opener that left the document", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const { unmount } = render(
      <ContextMenu
        label="M"
        position={{ x: 0, y: 0 }}
        entries={[{ id: "a", label: "A", onSelect: vi.fn() }]}
        onClose={() => undefined}
      />,
    );
    opener.remove();
    expect(() => unmount()).not.toThrow();
  });
});

describe("ThreadContextMenu", () => {
  function setupThread(
    props: {
      unread?: boolean;
      threadState?: ThreadState;
      withMarkRead?: boolean;
      withRename?: boolean;
    } = {},
  ) {
    const fns = {
      onMarkRead: vi.fn(),
      onRename: vi.fn(),
      onFold: vi.fn(),
      onArchive: vi.fn(),
      onDelete: vi.fn(),
      onClose: vi.fn(),
    };
    render(
      <ThreadContextMenu
        threadTitle="Auth migration"
        threadState={props.threadState ?? "active"}
        unread={props.unread}
        position={{ x: 5, y: 5 }}
        onMarkRead={props.withMarkRead === false ? undefined : fns.onMarkRead}
        onRename={props.withRename === false ? undefined : fns.onRename}
        onFold={fns.onFold}
        onArchive={fns.onArchive}
        onDelete={fns.onDelete}
        onClose={fns.onClose}
      />,
    );
    return fns;
  }

  const names = () =>
    screen.getAllByRole("menuitem").map((el) => el.textContent ?? "");

  it("lists every verb for an active, unread thread and names the thread", () => {
    setupThread({ unread: true });
    expect(screen.getByRole("menu", { name: "Auth migration" })).toHaveClass(
      "thread-menu",
    );
    expect(names()).toEqual([
      "Mark as readU",
      "RenameR",
      "ArchiveA",
      "Disappear until done",
      "Wait for Inbox",
      "DeleteD",
    ]);
    expect(screen.getByRole("menuitem", { name: /^Delete/ })).toHaveClass(
      "danger",
    );
  });

  it("draws Mark as read disabled when nothing is unread", async () => {
    const user = userEvent.setup();
    const fns = setupThread();
    const markRead = screen.getByRole("menuitem", { name: /Mark as read/ });
    expect(markRead).toHaveAttribute("aria-disabled", "true");
    await user.click(markRead);
    await user.keyboard("u");
    expect(fns.onMarkRead).not.toHaveBeenCalled();
  });

  it("omits Mark as read and Rename when there is no handler", () => {
    setupThread({ withMarkRead: false, withRename: false });
    expect(names()).toEqual([
      "ArchiveA",
      "Disappear until done",
      "Wait for Inbox",
      "DeleteD",
    ]);
  });

  it("offers the fold items only for a thread that can be folded", () => {
    setupThread({ threadState: "resurfaced" });
    expect(screen.queryByText("Disappear until done")).not.toBeInTheDocument();
    expect(screen.queryByText("Wait for Inbox")).not.toBeInTheDocument();
  });

  it("wires each item, and the letters, to its handler", async () => {
    const user = userEvent.setup();
    const fns = setupThread({ unread: true });
    await user.click(screen.getByRole("menuitem", { name: /Mark as read/ }));
    await user.click(screen.getByRole("menuitem", { name: /Rename/ }));
    await user.click(screen.getByRole("menuitem", { name: /Archive/ }));
    await user.click(screen.getByRole("menuitem", { name: /Delete/ }));
    expect(fns.onMarkRead).toHaveBeenCalledTimes(1);
    expect(fns.onRename).toHaveBeenCalledTimes(1);
    expect(fns.onArchive).toHaveBeenCalledTimes(1);
    expect(fns.onDelete).toHaveBeenCalledTimes(1);

    await user.keyboard("r");
    expect(fns.onRename).toHaveBeenCalledTimes(2);
  });

  it("folds with the current policy, or with wait_for_inbox", async () => {
    const user = userEvent.setup();
    const fns = setupThread();
    await user.click(screen.getByText("Disappear until done"));
    expect(fns.onFold).toHaveBeenLastCalledWith();
    await user.click(screen.getByText("Wait for Inbox"));
    expect(fns.onFold).toHaveBeenLastCalledWith("wait_for_inbox");
  });
});

function bot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: "writer",
    name: "Writer",
    color: "b-orange",
    instructions: "Draft.",
    tools: [],
    harnessId: "claude",
    isChief: false,
    ...overrides,
  };
}

describe("botMarkReadLabel", () => {
  it("names the count, or says there is nothing", () => {
    expect(botMarkReadLabel(3)).toBe("Mark all bot threads as read (3)");
    expect(botMarkReadLabel(0)).toBe("No unread bot threads");
  });
});

describe("BotContextMenu", () => {
  function setupBot(
    botOverrides: Partial<Bot> = {},
    props: {
      unreadCount?: number;
      canReplace?: boolean;
      pin?: boolean;
      replace?: boolean;
      edit?: boolean;
    } = {},
  ) {
    const fns = {
      onTogglePin: vi.fn(),
      onMarkRead: vi.fn(),
      onReplace: vi.fn(),
      onEdit: vi.fn(),
      onClose: vi.fn(),
    };
    render(
      <BotContextMenu
        bot={bot(botOverrides)}
        unreadCount={props.unreadCount ?? 2}
        canReplace={props.canReplace}
        position={{ x: 1, y: 1 }}
        onTogglePin={props.pin === false ? undefined : fns.onTogglePin}
        onMarkRead={fns.onMarkRead}
        onReplace={props.replace === false ? undefined : fns.onReplace}
        onEdit={props.edit === false ? undefined : fns.onEdit}
        onClose={fns.onClose}
      />,
    );
    return fns;
  }

  const labels = () =>
    screen.getAllByRole("menuitem").map((el) => el.textContent ?? "");

  it("offers Pin, the read sweep and Edit for an unpinned bot", () => {
    setupBot();
    expect(screen.getByRole("menu", { name: "Writer" })).toHaveClass(
      "bot-menu",
    );
    expect(labels()).toEqual([
      "PinP",
      "Mark all bot threads as read (2)U",
      "Edit botE",
    ]);
  });

  it("treats a null pin slot as unpinned", () => {
    setupBot({ pinnedOrder: null });
    expect(screen.getByText("Pin")).toBeInTheDocument();
    expect(screen.queryByText("Replace with different bot")).toBeNull();
  });

  it("offers Unpin and Replace for a pinned bot, slot 0 included", () => {
    setupBot({ pinnedOrder: 0 });
    expect(labels()).toEqual([
      "UnpinP",
      "Mark all bot threads as read (2)U",
      "Replace with different bot",
      "Edit botE",
    ]);
  });

  it("disables Replace when there is nobody to swap in", async () => {
    const user = userEvent.setup();
    const fns = setupBot({ pinnedOrder: 1 }, { canReplace: false });
    const replace = screen.getByRole("menuitem", {
      name: "Replace with different bot",
    });
    expect(replace).toHaveAttribute("aria-disabled", "true");
    await user.click(replace);
    expect(fns.onReplace).not.toHaveBeenCalled();
  });

  it("gives Chief no pin or replace items, even if it carries a slot", () => {
    setupBot({ isChief: true, pinnedOrder: 0 });
    expect(labels()).toEqual([
      "Mark all bot threads as read (2)U",
      "Edit botE",
    ]);
  });

  it("hides Pin without a handler and Replace without one", () => {
    setupBot({ pinnedOrder: 0 }, { pin: false, replace: false });
    expect(labels()).toEqual([
      "Mark all bot threads as read (2)U",
      "Edit botE",
    ]);
  });

  it("drops Edit and its rule when there is no editor", () => {
    setupBot({}, { edit: false });
    expect(screen.queryByText("Edit bot")).not.toBeInTheDocument();
    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
  });

  it("disables the sweep with no unread threads", async () => {
    const user = userEvent.setup();
    const fns = setupBot({}, { unreadCount: 0 });
    const sweep = screen.getByRole("menuitem", {
      name: /No unread bot threads/,
    });
    expect(sweep).toHaveAttribute("aria-disabled", "true");
    await user.click(sweep);
    expect(fns.onMarkRead).not.toHaveBeenCalled();
  });

  it("wires pin, sweep, replace and edit", async () => {
    const user = userEvent.setup();
    const fns = setupBot({ pinnedOrder: 0 });
    await user.click(screen.getByText("Unpin"));
    await user.click(screen.getByText("Mark all bot threads as read (2)"));
    await user.click(screen.getByText("Replace with different bot"));
    await user.click(screen.getByText("Edit bot"));
    expect(fns.onTogglePin).toHaveBeenCalledTimes(1);
    expect(fns.onMarkRead).toHaveBeenCalledTimes(1);
    expect(fns.onReplace).toHaveBeenCalledTimes(1);
    expect(fns.onEdit).toHaveBeenCalledTimes(1);
  });
});
