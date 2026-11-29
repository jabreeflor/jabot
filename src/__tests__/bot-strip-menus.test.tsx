/**
 * Menu, pin and unread behaviour on the two sidebar lists (JAB-001, JAB-002,
 * JAB-006, JAB-007): `BotStrip` and `FolderList`.
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { BotStrip, orderBots } from "../components/BotStrip";
import { FolderList } from "../components/FolderList";
import type {
  Bot,
  FolderWithThreads,
  Selection,
  ThreadSummary,
} from "../components/types";

function bot(overrides: Partial<Bot> & { id: string }): Bot {
  return {
    name: overrides.id,
    color: "b-orange",
    instructions: `${overrides.id} persona`,
    tools: [],
    harnessId: "claude",
    isChief: false,
    ...overrides,
  };
}

const CHIEF = bot({ id: "chief", name: "Chief", isChief: true });
const ALPHA = bot({ id: "alpha", name: "Alpha" });
const BETA = bot({ id: "beta", name: "Beta", pinnedOrder: 1 });
const GAMMA = bot({ id: "gamma", name: "Gamma", pinnedOrder: 0 });
const DELTA = bot({ id: "delta", name: "Delta", pinnedOrder: null });

const HOME: Selection = { view: "inbox" };

describe("orderBots", () => {
  it("puts Chief first, then pins by slot, then the rest as given", () => {
    const ordered = orderBots([ALPHA, BETA, DELTA, CHIEF, GAMMA]);
    expect(ordered.map((b) => b.id)).toEqual([
      "chief",
      "gamma",
      "beta",
      "alpha",
      "delta",
    ]);
  });

  it("does not mutate its input", () => {
    const input = [BETA, GAMMA];
    orderBots(input);
    expect(input.map((b) => b.id)).toEqual(["beta", "gamma"]);
  });
});

describe("BotStrip", () => {
  const rows = () =>
    [...document.querySelectorAll<HTMLElement>("[data-bot-id]")].map(
      (row) => row.dataset.botId,
    );
  const row = (id: string) =>
    document.querySelector<HTMLElement>(`[data-bot-id="${id}"]`) as HTMLElement;

  it("draws the rows in pin order", () => {
    render(
      <BotStrip
        bots={[ALPHA, BETA, CHIEF, GAMMA]}
        selection={HOME}
        onSelectBot={vi.fn()}
      />,
    );
    expect(rows()).toEqual(["chief", "gamma", "beta", "alpha"]);
  });

  it("marks pinned bots for a screen reader, and never Chief", () => {
    render(
      <BotStrip
        bots={[{ ...CHIEF, pinnedOrder: 0 }, GAMMA, ALPHA]}
        selection={HOME}
        onSelectBot={vi.fn()}
      />,
    );
    expect(within(row("gamma")).getByText(", pinned")).toBeInTheDocument();
    expect(row("gamma")).toHaveClass("pinned");
    expect(within(row("alpha")).queryByText(", pinned")).toBeNull();
    expect(within(row("chief")).queryByText(", pinned")).toBeNull();
    expect(row("chief")).not.toHaveClass("pinned");
  });

  it("lights the avatar dot from the bot, or from unreadBotIds", () => {
    render(
      <BotStrip
        bots={[CHIEF, { ...ALPHA, unread: true }, BETA, GAMMA]}
        selection={HOME}
        unreadBotIds={new Set(["beta"])}
        onSelectBot={vi.fn()}
      />,
    );
    const dot = (id: string) => within(row(id)).queryByTestId("unread-dot");
    expect(dot("alpha")).toBeInTheDocument(); // the host's own flag
    expect(dot("beta")).toBeInTheDocument(); // the bell's rows
    expect(dot("gamma")).toBeNull();
    expect(dot("chief")).toBeNull();
  });

  it("selects a bot on click and marks the current one", async () => {
    const user = userEvent.setup();
    const onSelectBot = vi.fn();
    render(
      <BotStrip
        bots={[CHIEF, ALPHA]}
        selection={{ view: "bot", botId: "alpha" }}
        onSelectBot={onSelectBot}
      />,
    );
    expect(row("alpha")).toHaveAttribute("aria-current", "true");
    expect(row("chief")).toHaveAttribute("aria-current", "false");
    await user.click(row("chief"));
    expect(onSelectBot).toHaveBeenCalledWith("chief");
  });

  it("shows the preview, or the persona when nothing was said", () => {
    render(
      <BotStrip
        bots={[{ ...ALPHA, preview: "Done." }, DELTA]}
        selection={HOME}
        onSelectBot={vi.fn()}
      />,
    );
    expect(within(row("alpha")).getByText("Done.")).toHaveClass("say");
    expect(within(row("delta")).getByText("delta persona")).toHaveClass(
      "persona",
    );
  });

  it("offers New bot only when it can be created", async () => {
    const user = userEvent.setup();
    const onAddBot = vi.fn();
    const { rerender } = render(
      <BotStrip bots={[CHIEF]} selection={HOME} onSelectBot={vi.fn()} />,
    );
    expect(screen.queryByText("New bot")).not.toBeInTheDocument();
    rerender(
      <BotStrip
        bots={[CHIEF]}
        selection={HOME}
        onSelectBot={vi.fn()}
        onAddBot={onAddBot}
      />,
    );
    await user.click(screen.getByText("New bot"));
    expect(onAddBot).toHaveBeenCalledTimes(1);
  });

  describe("menu gestures", () => {
    function setup(menuBotId: string | null = null) {
      const onBotMenu = vi.fn();
      render(
        <BotStrip
          bots={[CHIEF, ALPHA]}
          selection={HOME}
          menuBotId={menuBotId}
          onSelectBot={vi.fn()}
          onBotMenu={onBotMenu}
        />,
      );
      return onBotMenu;
    }

    it("a right-click opens the menu at the pointer", () => {
      const onBotMenu = setup();
      const prevented = !fireEvent.contextMenu(row("alpha"), {
        clientX: 40,
        clientY: 55,
      });
      expect(prevented).toBe(true);
      expect(onBotMenu).toHaveBeenCalledWith(
        ALPHA,
        { x: 40, y: 55 },
        row("alpha"),
      );
    });

    it("a keyboard-raised contextmenu anchors to the row", () => {
      const onBotMenu = setup();
      row("alpha").getBoundingClientRect = () =>
        ({ left: 10, bottom: 100 }) as DOMRect;
      fireEvent.contextMenu(row("alpha"), { clientX: 0, clientY: 0 });
      expect(onBotMenu).toHaveBeenCalledWith(
        ALPHA,
        { x: 22, y: 96 },
        row("alpha"),
      );
    });

    it("the Menu key and Shift+F10 open it at the row", () => {
      const onBotMenu = setup();
      row("alpha").getBoundingClientRect = () =>
        ({ left: 0, bottom: 50 }) as DOMRect;
      fireEvent.keyDown(row("alpha"), { key: "ContextMenu" });
      fireEvent.keyDown(row("alpha"), { key: "F10", shiftKey: true });
      expect(onBotMenu).toHaveBeenCalledTimes(2);
      // The row rides along so focus can return to it (JAB-001).
      expect(onBotMenu).toHaveBeenLastCalledWith(
        ALPHA,
        { x: 12, y: 46 },
        row("alpha"),
      );
    });

    it("other keys do nothing", () => {
      const onBotMenu = setup();
      fireEvent.keyDown(row("alpha"), { key: "F10" });
      fireEvent.keyDown(row("alpha"), { key: "Enter" });
      expect(onBotMenu).not.toHaveBeenCalled();
    });

    it("holds the target highlighted while its menu is open", () => {
      setup("alpha");
      expect(row("alpha")).toHaveAttribute("data-menu-open", "true");
      expect(row("alpha")).toHaveAttribute("aria-expanded", "true");
      expect(row("alpha")).toHaveAttribute("aria-haspopup", "menu");
      expect(row("chief")).not.toHaveAttribute("data-menu-open");
      expect(row("chief")).toHaveAttribute("aria-expanded", "false");
    });

    it("does nothing, and leaves the browser's menu, with no handler", () => {
      render(
        <BotStrip bots={[ALPHA]} selection={HOME} onSelectBot={vi.fn()} />,
      );
      expect(
        fireEvent.contextMenu(row("alpha"), { clientX: 3, clientY: 4 }),
      ).toBe(true);
      fireEvent.keyDown(row("alpha"), { key: "ContextMenu" });
      expect(row("alpha")).not.toHaveAttribute("aria-haspopup");
      expect(row("alpha")).not.toHaveAttribute("aria-expanded");
    });
  });
});

function thread(
  id: string,
  overrides: Partial<ThreadSummary> = {},
): ThreadSummary {
  return {
    id,
    folderId: "f1",
    botId: null,
    harnessId: "claude",
    title: `Thread ${id}`,
    state: "active",
    foldPolicy: "default",
    runState: "succeeded",
    ...overrides,
  };
}

const FOLDERS: FolderWithThreads[] = [
  {
    id: "f1",
    name: "jabot",
    path: "/code/jabot",
    threads: [thread("a"), thread("b")],
  },
];

describe("FolderList menus and unread", () => {
  const rowFor = (id: string) =>
    document.querySelector<HTMLElement>(
      `[data-thread-id="${id}"]`,
    ) as HTMLElement;

  function setup(
    props: {
      unreadThreadIds?: ReadonlySet<string>;
      menuThreadId?: string | null;
    } = {},
  ) {
    const onThreadMenu = vi.fn();
    const onSelectThread = vi.fn();
    render(
      <FolderList
        folders={FOLDERS}
        selection={HOME}
        unreadThreadIds={props.unreadThreadIds}
        menuThreadId={props.menuThreadId}
        onSelectThread={onSelectThread}
        onNewThread={vi.fn()}
        onThreadMenu={onThreadMenu}
      />,
    );
    return { onThreadMenu, onSelectThread };
  }

  it("shows an unread dot and says so in the accessible name", () => {
    setup({ unreadThreadIds: new Set(["a"]) });
    const unread = screen.getByRole("button", {
      name: "Thread a, done, unread",
    });
    expect(unread).toHaveClass("unread");
    expect(unread.querySelector(".unread-dot")).not.toBeNull();

    const read = screen.getByRole("button", { name: "Thread b, done" });
    expect(read).not.toHaveClass("unread");
    expect(read.querySelector(".unread-dot")).toBeNull();
  });

  it("draws every row read when no set is given", () => {
    setup();
    expect(document.querySelector(".unread-dot")).toBeNull();
  });

  it("opens the menu at the pointer on a right-click", () => {
    const { onThreadMenu } = setup();
    expect(
      fireEvent.contextMenu(rowFor("a"), { clientX: 70, clientY: 80 }),
    ).toBe(false);
    expect(onThreadMenu).toHaveBeenCalledWith(
      FOLDERS[0].threads[0],
      { x: 70, y: 80 },
      rowFor("a"),
    );
  });

  it("anchors a zero-coordinate contextmenu to the row's rectangle", () => {
    const { onThreadMenu } = setup();
    rowFor("b").getBoundingClientRect = () =>
      ({ left: 30, bottom: 120 }) as DOMRect;
    fireEvent.contextMenu(rowFor("b"), { clientX: 0, clientY: 0 });
    expect(onThreadMenu).toHaveBeenCalledWith(
      FOLDERS[0].threads[1],
      { x: 42, y: 116 },
      rowFor("b"),
    );
  });

  it("opens from the keyboard with the Menu key and Shift+F10", () => {
    const { onThreadMenu } = setup();
    rowFor("a").getBoundingClientRect = () =>
      ({ left: 0, bottom: 20 }) as DOMRect;
    fireEvent.keyDown(rowFor("a"), { key: "ContextMenu" });
    fireEvent.keyDown(rowFor("a"), { key: "F10", shiftKey: true });
    expect(onThreadMenu).toHaveBeenCalledTimes(2);
    // The row rides along so focus can return to it (JAB-001).
    expect(onThreadMenu).toHaveBeenLastCalledWith(
      FOLDERS[0].threads[0],
      { x: 12, y: 16 },
      rowFor("a"),
    );
  });

  it("ignores other keys", () => {
    const { onThreadMenu } = setup();
    fireEvent.keyDown(rowFor("a"), { key: "F10" });
    fireEvent.keyDown(rowFor("a"), { key: "a" });
    expect(onThreadMenu).not.toHaveBeenCalled();
  });

  it("holds the target highlighted while its menu is open", () => {
    setup({ menuThreadId: "b" });
    expect(rowFor("b")).toHaveAttribute("data-menu-open", "true");
    expect(rowFor("b")).toHaveAttribute("aria-expanded", "true");
    expect(rowFor("a")).not.toHaveAttribute("data-menu-open");
    expect(rowFor("a")).toHaveAttribute("aria-haspopup", "menu");
  });

  it("still selects a thread on click", async () => {
    const user = userEvent.setup();
    const { onSelectThread } = setup();
    await user.click(rowFor("a"));
    expect(onSelectThread).toHaveBeenCalledWith("a");
  });
});
