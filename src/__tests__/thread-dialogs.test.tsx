/**
 * The three cards a thread or bot menu can open: rename, confirm-delete and
 * replace-pinned-bot (JAB-003, JAB-005, JAB-008).
 */
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  ConfirmDeleteDialog,
  RenameThreadModal,
  THREAD_TITLE_MAX,
} from "../components/ThreadDialogs";
import { ReplacePinnedBotModal } from "../components/ReplacePinnedBotModal";
import type { Bot } from "../components/types";

describe("RenameThreadModal", () => {
  function setup(title = "Auth migration", error?: string | null) {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    render(
      <RenameThreadModal
        title={title}
        error={error}
        onSave={onSave}
        onCancel={onCancel}
      />,
    );
    const input = screen.getByLabelText("Name") as HTMLInputElement;
    return { onSave, onCancel, input };
  }

  it("opens with the current title in the field, selected", () => {
    const { input } = setup();
    expect(screen.getByRole("dialog", { name: "Rename thread" })).toBeVisible();
    expect(input).toHaveValue("Auth migration");
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe("Auth migration".length);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("saves the trimmed title on Enter", async () => {
    const user = userEvent.setup();
    const { input, onSave, onCancel } = setup();
    await user.clear(input);
    await user.type(input, "  New name  {Enter}");
    expect(onSave).toHaveBeenCalledWith("New name");
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("saves from the Save button", async () => {
    const user = userEvent.setup();
    const { input, onSave } = setup();
    await user.type(input, "!");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith("Auth migration!");
  });

  it("treats an unchanged title as a cancel, whitespace aside", async () => {
    const user = userEvent.setup();
    const { input, onSave, onCancel } = setup("Auth migration");
    await user.type(input, " {Enter}");
    expect(onSave).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("refuses an empty title once typing has begun", async () => {
    const user = userEvent.setup();
    const { input, onSave } = setup();
    // Nothing is said before the user has touched the field.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.clear(input);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "A thread needs a name.",
    );
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("A thread needs a name.");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("refuses a title over the limit", () => {
    const { input, onSave } = setup();
    fireEvent.change(input, {
      target: { value: "x".repeat(THREAD_TITLE_MAX + 1) },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      `Keep it under ${THREAD_TITLE_MAX} characters.`,
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("accepts a title exactly at the limit", () => {
    const { input } = setup();
    fireEvent.change(input, {
      target: { value: "x".repeat(THREAD_TITLE_MAX) },
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows validation on a submit that was never typed into", () => {
    const { input, onSave, onCancel } = setup("");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "A thread needs a name.",
    );
    expect(onSave).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("shows the host's refusal, and lets valid typing keep it", async () => {
    const user = userEvent.setup();
    const { input } = setup("Auth migration", "Title already taken.");
    expect(screen.getByRole("alert")).toHaveTextContent("Title already taken.");
    await user.type(input, "2");
    expect(screen.getByRole("alert")).toHaveTextContent("Title already taken.");
    // A validation problem outranks the host's older answer.
    await user.clear(input);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "A thread needs a name.",
    );
  });

  it("cancels with Escape and the Cancel button", async () => {
    const user = userEvent.setup();
    const { onCancel } = setup();
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });
});

describe("RenameThreadModal while a save is in flight (JAB-003)", () => {
  it("holds Save still and ignores a second Enter", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <RenameThreadModal
        title="Auth migration"
        pending
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    );
    const save = screen.getByRole("button", { name: "Saving…" });
    expect(save).toBeDisabled();
    expect(save).toHaveAttribute("aria-busy", "true");
    await user.type(screen.getByLabelText("Name"), "!{Enter}");
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("dialog focus return (JAB-001)", () => {
  it("returns focus to the named opener, not to the field that focused itself", async () => {
    const user = userEvent.setup();
    const opener = document.createElement("button");
    opener.textContent = "Auth migration";
    document.body.appendChild(opener);
    const original = HTMLInputElement.prototype.select;
    // Chromium focuses a field on select(); jsdom does not.
    HTMLInputElement.prototype.select = function select(
      this: HTMLInputElement,
    ) {
      this.focus();
      original.call(this);
    };
    try {
      function Harness() {
        const [open, setOpen] = useState(true);
        return open ? (
          <RenameThreadModal
            title="Auth migration"
            returnFocus={opener}
            onSave={vi.fn()}
            onCancel={() => setOpen(false)}
          />
        ) : null;
      }
      render(<Harness />);
      expect(screen.getByLabelText("Name")).toHaveFocus();
      await user.keyboard("{Escape}");
      expect(opener).toHaveFocus();
    } finally {
      HTMLInputElement.prototype.select = original;
      opener.remove();
    }
  });

  it("returns focus to the named opener from the delete confirmation", async () => {
    const user = userEvent.setup();
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    try {
      function Harness() {
        const [open, setOpen] = useState(true);
        return open ? (
          <ConfirmDeleteDialog
            title="Auth migration"
            returnFocus={opener}
            onConfirm={vi.fn()}
            onCancel={() => setOpen(false)}
          />
        ) : null;
      }
      render(<Harness />);
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(opener).toHaveFocus();
    } finally {
      opener.remove();
    }
  });
});

describe("ConfirmDeleteDialog", () => {
  function setup(props: { busy?: boolean; error?: string | null } = {}) {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDeleteDialog
        title="Auth migration"
        busy={props.busy}
        error={props.error}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    return { onConfirm, onCancel };
  }

  it("is an alertdialog that names the thread", () => {
    setup();
    const dialog = screen.getByRole("alertdialog", { name: "Delete thread?" });
    expect(dialog).toHaveAccessibleDescription(
      /“Auth migration” will be removed/,
    );
    expect(dialog).toHaveTextContent("This cannot be undone.");
  });

  it("starts focus on Cancel so a reflexive Enter is the safe answer", async () => {
    const user = userEvent.setup();
    const { onConfirm, onCancel } = setup();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("confirms from the destructive button", async () => {
    const user = userEvent.setup();
    const { onConfirm } = setup();
    await user.click(screen.getByRole("button", { name: "Delete thread" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("cancels on Escape when idle", async () => {
    const user = userEvent.setup();
    const { onCancel } = setup();
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("holds still while the delete is in flight", async () => {
    const user = userEvent.setup();
    const { onCancel, onConfirm } = setup({ busy: true });
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    const deleting = screen.getByRole("button", { name: "Deleting…" });
    expect(deleting).toBeDisabled();
    await user.keyboard("{Escape}");
    await user.click(deleting);
    expect(onCancel).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("shows the host's refusal", () => {
    setup({ error: "Worktree is busy." });
    expect(screen.getByRole("alert")).toHaveTextContent("Worktree is busy.");
  });
});

function bot(overrides: Partial<Bot> & { id: string }): Bot {
  return {
    name: overrides.id,
    color: "b-orange",
    instructions: "",
    tools: [],
    harnessId: "claude",
    isChief: false,
    ...overrides,
  };
}

const CHIEF = bot({ id: "chief", name: "Chief", isChief: true });
const WRITER = bot({ id: "writer", name: "Writer", pinnedOrder: 0 });
const RESEARCHER = bot({
  id: "researcher",
  name: "Researcher",
  pinnedOrder: 1,
});
const SCRIBE = bot({ id: "scribe", name: "Scribe" });
const CREW = [CHIEF, WRITER, RESEARCHER, SCRIBE];

describe("ReplacePinnedBotModal", () => {
  function setup(
    props: {
      bot?: Bot;
      bots?: readonly Bot[];
      busy?: boolean;
      error?: string | null;
    } = {},
  ) {
    const onReplace = vi.fn();
    const onCancel = vi.fn();
    render(
      <ReplacePinnedBotModal
        bot={props.bot ?? WRITER}
        bots={props.bots ?? CREW}
        busy={props.busy}
        error={props.error}
        onReplace={onReplace}
        onCancel={onCancel}
      />,
    );
    return { onReplace, onCancel };
  }

  it("lists every bot except Chief and the pinned bot itself", () => {
    setup();
    expect(
      screen.getByRole("dialog", { name: "Replace Writer" }),
    ).toBeVisible();
    expect(screen.getByText(/Choose who sits in pinned slot 1/)).toBeVisible();
    const rows = screen.getAllByRole("button", { name: /—/ });
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      "Researcher — Pinned in slot 2 · trades places",
      "Scribe — Not pinned · takes slot 1",
    ]);
  });

  it("says what each pick will do", () => {
    setup({ bot: RESEARCHER });
    expect(screen.getByText("Pinned in slot 1 · trades places")).toBeVisible();
    expect(screen.getByText("Not pinned · takes slot 2")).toBeVisible();
  });

  it("reads a missing slot as the first", () => {
    setup({ bot: bot({ id: "x", name: "X" }) });
    expect(screen.getByText(/pinned slot 1/)).toBeVisible();
  });

  it("calls onReplace with the chosen bot", async () => {
    const user = userEvent.setup();
    const { onReplace } = setup();
    await user.click(screen.getByRole("button", { name: /^Scribe/ }));
    expect(onReplace).toHaveBeenCalledWith("scribe");
  });

  it("explains an empty list", () => {
    setup({ bots: [CHIEF, WRITER] });
    expect(
      screen.getByText("There is no other bot to pin here yet."),
    ).toBeVisible();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("cancels from the button and from Escape", async () => {
    const user = userEvent.setup();
    const { onCancel } = setup();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("disables everything while busy, Escape included", async () => {
    const user = userEvent.setup();
    const { onCancel, onReplace } = setup({ busy: true });
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Scribe/ })).toBeDisabled();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /^Scribe/ }));
    expect(onCancel).not.toHaveBeenCalled();
    expect(onReplace).not.toHaveBeenCalled();
  });

  it("shows the host's refusal", () => {
    setup({ error: "Slot taken." });
    expect(screen.getByRole("alert")).toHaveTextContent("Slot taken.");
  });
});
