/**
 * New Chat is where a thread's harness is chosen (#6). The picker has to
 * default to something, report the exact id the host will resolve, and be
 * honest about a harness the machine does not have.
 */
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { NewChatView } from "../components/NewChatView";
import type { Folder, HarnessCard } from "../components/types";
import type { HostTarget } from "../host";
import { HARNESSES } from "../views/mock-host";

const FOLDERS: Folder[] = [
  { id: "jabot-app", name: "jabot-app", path: "~/code/jabot-app" },
  { id: "globnet-sync", name: "globnet-sync", path: "~/code/globnet-sync" },
];

/** Claude offers effort and permission, so both go on the wire explicitly —
    Default included — rather than leaving the host to fill them in. */
const CLAUDE_DEFAULTS = { effort: "", permissionMode: "default" };

function renderView(over: Partial<Parameters<typeof NewChatView>[0]> = {}) {
  const props = {
    harnesses: HARNESSES,
    folders: FOLDERS,
    onStart: vi.fn(),
    ...over,
  };
  render(<NewChatView {...props} />);
  return props;
}

async function pickHarness(name: RegExp) {
  await userEvent.click(screen.getByRole("button", { name: /Harness:/ }));
  await userEvent.click(screen.getByRole("option", { name }));
}

describe("NewChatView", () => {
  it("falls back when the saved default is disabled", async () => {
    const enabled = HARNESSES.filter((harness) => harness.id !== "claude");
    const props = renderView({
      harnesses: enabled,
      defaultHarnessId: "claude",
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );
    expect(props.onStart).toHaveBeenCalledWith(
      expect.objectContaining({ harnessId: enabled[0].id }),
    );
  });
  it("explains how to recover when all harnesses are disabled", async () => {
    const props = renderView({ harnesses: [], defaultHarnessId: "claude" });
    expect(
      screen.getByText("Enable a harness in Settings to start a chat."),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Start session" }),
    ).toBeDisabled();
    await userEvent.type(
      screen.getByRole("textbox", { name: /Plan, build/ }),
      "hello{Enter}",
    );
    expect(props.onStart).not.toHaveBeenCalled();
  });

  it("is a chat window, not a dialog", () => {
    renderView();

    expect(
      screen.getByRole("region", { name: "New chat" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByRole("textbox", { name: /Plan, build/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Open folder" }),
    ).toBeInTheDocument();
    // JAB-024: Open folder is the one workspace entry point; cloning from
    // GitHub is a separate workflow and no longer sits under the composer.
    expect(
      screen.queryByRole("button", { name: /GitHub repository/ }),
    ).toBeNull();
    expect(screen.queryByLabelText("Filter repositories")).toBeNull();
    expect(screen.queryByText(/Load more repositories/)).toBeNull();
  });

  it("offers every catalog harness and pre-selects the first", async () => {
    renderView();

    await userEvent.click(screen.getByRole("button", { name: /Harness:/ }));
    for (const harness of HARNESSES) {
      expect(
        screen.getByRole("option", { name: new RegExp(harness.label) }),
      ).toBeInTheDocument();
    }
    expect(
      screen.getByRole("button", { name: /Harness: Claude Code/ }),
    ).toBeInTheDocument();
  });

  it("describes Aider as a scripting CLI, not native ACP", async () => {
    renderView();

    await userEvent.click(screen.getByRole("button", { name: /Harness:/ }));
    const aider = screen.getByRole("option", { name: /^Aider/ });
    expect(aider).toHaveTextContent("not native ACP");
  });

  it("describes Pi as a coding agent, not Inflection's chatbot", async () => {
    renderView();

    await userEvent.click(screen.getByRole("button", { name: /Harness:/ }));
    const pi = screen.getByRole("option", { name: /^Pi/ });
    expect(pi).toHaveTextContent("Mario Zechner's coding agent");
    expect(pi).not.toHaveTextContent(/Inflection/i);
  });

  it("shows a model chip for Claude Code with the harness default", () => {
    renderView();
    expect(
      screen.getByRole("button", { name: "Model: Harness default" }),
    ).toBeInTheDocument();
  });

  it("sends an explicit clear after choosing Harness default over a saved pin", async () => {
    const props = renderView({
      harnesses: HARNESSES.map((h) =>
        h.id === "claude" ? { ...h, lastModel: "sonnet" } : h,
      ),
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Model: sonnet" }),
    );
    await userEvent.click(
      screen.getByRole("option", { name: "Harness default" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );
    expect(props.onStart).toHaveBeenCalledWith(
      expect.objectContaining({ model: "" }),
    );
  });
  it("sends the Claude model the chip picked", async () => {
    const props = renderView();
    await userEvent.click(screen.getByRole("button", { name: /Model:/ }));
    await userEvent.click(screen.getByRole("option", { name: "sonnet" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );
    expect(props.onStart).toHaveBeenCalledWith(
      expect.objectContaining({ harnessId: "claude", model: "sonnet" }),
    );
  });

  it("resets the model when the harness changes and does not leak it back", async () => {
    const props = renderView({
      harnesses: HARNESSES.map((harness) =>
        harness.id === "opencode"
          ? { ...harness, models: ["anthropic/claude-sonnet-5-5"] }
          : harness,
      ),
    });
    await userEvent.click(screen.getByRole("button", { name: /Model:/ }));
    await userEvent.click(screen.getByRole("option", { name: "sonnet" }));
    expect(
      screen.getByRole("button", { name: "Model: sonnet" }),
    ).toBeInTheDocument();

    await pickHarness(/OpenCode/);
    expect(
      screen.getByRole("button", { name: "Model: Project default" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Model: sonnet" })).toBeNull();

    await pickHarness(/Claude Code/);
    expect(
      screen.getByRole("button", { name: "Model: sonnet" }),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );
    expect(props.onStart).toHaveBeenCalledWith(
      expect.objectContaining({ harnessId: "claude", model: "sonnet" }),
    );
  });

  it("falls back to the default when last-used is not in the advertised list", () => {
    renderView({
      harnesses: HARNESSES.map((harness) =>
        harness.id === "claude"
          ? {
              ...harness,
              models: ["sonnet", "opus"],
              lastModel: "claude-invented-id",
            }
          : harness,
      ),
    });
    expect(
      screen.getByRole("button", {
        name: "Model: Harness default (claude-invented-id unavailable)",
      }),
    ).toBeInTheDocument();
  });

  it("offers only the harness default when the adapter advertises zero models", async () => {
    renderView({
      harnesses: HARNESSES.map((h) =>
        h.id === "claude" ? { ...h, models: [], lastModel: "old-model" } : h,
      ),
    });
    await userEvent.click(
      screen.getByRole("button", {
        name: "Model: Harness default (old-model unavailable)",
      }),
    );
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(
      screen.getByRole("option", {
        name: "Harness default (old-model unavailable)",
      }),
    ).toBeInTheDocument();
  });

  it("seeds the chip from last-used when that id is still advertised", () => {
    renderView({
      harnesses: HARNESSES.map((harness) =>
        harness.id === "claude" ? { ...harness, lastModel: "opus" } : harness,
      ),
    });
    expect(
      screen.getByRole("button", { name: "Model: opus" }),
    ).toBeInTheDocument();
  });

  it("disables the model chip when the harness is unavailable", () => {
    renderView({
      harnesses: [
        {
          id: "claude",
          label: "Claude Code",
          blurb: "Anthropic's coding agent, wrapped in JaBot's UI",
          accent: "var(--h-claude)",
          supportsModels: true,
          available: false,
          installHint: "Run `claude` once and sign in.",
        },
      ],
    });
    expect(
      screen.getByRole("button", { name: "Model: Harness default" }),
    ).toBeDisabled();
    expect(
      screen.getByText("Run `claude` once and sign in."),
    ).toBeInTheDocument();
  });

  it("offers a model picker for OpenCode and sends the chosen model", async () => {
    const props = renderView({
      harnesses: HARNESSES.map((harness) =>
        harness.id === "opencode"
          ? { ...harness, models: ["anthropic/claude-sonnet-5-5"] }
          : harness,
      ),
    });
    await pickHarness(/OpenCode/);
    expect(
      screen.getByRole("button", { name: /Model: Project default/ }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Model:/ }));
    await userEvent.click(
      screen.getByRole("option", { name: "anthropic/claude-sonnet-5-5" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );
    expect(props.onStart).toHaveBeenCalledWith(
      expect.objectContaining({
        harnessId: "opencode",
        model: "anthropic/claude-sonnet-5-5",
      }),
    );
  });

  it("starts the session with the harness, folder, and task picked", async () => {
    const props = renderView({ defaultFolderId: "globnet-sync" });

    await pickHarness(/^Pi/);
    expect(screen.queryByLabelText("WHAT SHOULD IT DO?")).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );

    expect(props.onStart).toHaveBeenCalledWith({
      harnessId: "pi",
      folderId: "globnet-sync",
      task: "Untitled session",
    });
  });

  it("moves the selection when another harness is picked", async () => {
    renderView();

    await pickHarness(/Codex/);

    expect(
      screen.getByRole("button", { name: /Harness: Codex/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Harness: Claude Code/ }),
    ).toBeNull();
  });

  it("names an unnamed session rather than starting a blank one", async () => {
    const props = renderView();

    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );

    expect(props.onStart).toHaveBeenCalledWith(
      expect.objectContaining({ task: "Untitled session", folderId: null }),
    );
  });

  it("sends the typed prompt as the session's task", async () => {
    const props = renderView();

    await userEvent.type(
      screen.getByRole("textbox", { name: /Plan, build/ }),
      "Fix the auth middleware",
    );
    await userEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(props.onStart).toHaveBeenCalledWith({
      harnessId: "claude",
      folderId: null,
      task: "Fix the auth middleware",
      ...CLAUDE_DEFAULTS,
    });
  });

  it("says how to install a harness the Doctor could not find", () => {
    const missing: HarnessCard[] = [
      {
        id: "pi",
        label: "Pi",
        blurb: "Mario Zechner's coding agent",
        accent: "var(--h-pi)",
        available: false,
        installHint: "Install Pi, then `pi-acp` on PATH.",
      },
    ];
    renderView({ harnesses: missing });

    expect(
      screen.getByText("Install Pi, then `pi-acp` on PATH."),
    ).toBeInTheDocument();
  });

  it("starts with no folder until one is picked", () => {
    renderView();
    expect(
      screen.getByRole("button", { name: /Workspace: No folder/ }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Folder")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(
      screen.queryByRole("group", { name: "Selected workspace" }),
    ).toBeNull();
  });

  it("shows the chosen workspace and lets it be cleared", async () => {
    const props = renderView({ defaultFolderId: "jabot-app" });
    expect(
      screen.getByRole("button", { name: /Workspace: jabot-app/ }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Workspace:/ }));
    await userEvent.click(screen.getByRole("option", { name: "No folder" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );
    expect(props.onStart).toHaveBeenCalledWith({
      harnessId: "claude",
      folderId: null,
      task: "Untitled session",
      ...CLAUDE_DEFAULTS,
    });
  });

  it("stays open on Escape so a half-typed prompt is not thrown away", async () => {
    const props = renderView();

    await userEvent.keyboard("{Escape}");

    expect(props.onStart).not.toHaveBeenCalled();
    expect(
      screen.getByRole("region", { name: "New chat" }),
    ).toBeInTheDocument();
  });
});

/**
 * Where the thread will work (#23, #92).
 *
 * The card used to carry an Advanced disclosure with a checkout opt-out and a
 * base branch. Both are gone: a folder thread always gets a fresh worktree from
 * the host's own default base ref, which is what stops two threads in one repo
 * standing on each other's uncommitted work.
 *
 * `thread/open` still accepts `useCheckout` and `baseRef` — the Rust host
 * honours both and `tests/e2e/worktree.test.ts` drives them — but nothing the
 * window sends sets either.
 */
describe("NewChatView, where the thread will work", () => {
  it("offers no worktree controls with a folder picked", () => {
    renderView({ defaultFolderId: "jabot-app" });

    expect(screen.queryByRole("button", { name: "Advanced" })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByLabelText("BASE BRANCH")).toBeNull();
  });

  /** The load-bearing one. Every session sends the same three fields plus
      the session controls, and a `useCheckout: false` or an empty `baseRef`
      on the wire would be a different request than the one that has been
      shipping. */
  it("sends the three fields and nothing about the tree", async () => {
    const props = renderView({ defaultFolderId: "jabot-app" });

    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );

    expect(props.onStart).toHaveBeenCalledWith({
      harnessId: "claude",
      folderId: "jabot-app",
      task: "Untitled session",
      ...CLAUDE_DEFAULTS,
    });
  });

  /** "No folder" is a scratch session: no checkout to work in and no branch to
      fork from, and the window says nothing about either here too. */
  it("offers nothing about the tree without a folder either", () => {
    renderView({ defaultFolderId: null });

    expect(screen.queryByRole("button", { name: "Advanced" })).toBeNull();
    expect(screen.queryByLabelText("BASE BRANCH")).toBeNull();
  });
});

describe("workspace entry points", () => {
  const actions = () => ({
    pickFolder: vi.fn(async () => "globnet-sync"),
  });
  it("browses a folder and starts without a prompt", async () => {
    const workspaceActions = actions();
    const props = renderView({ workspaceActions });
    await userEvent.click(screen.getByRole("button", { name: /Open folder/ }));
    expect(workspaceActions.pickFolder).toHaveBeenCalledOnce();
    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );
    expect(props.onStart).toHaveBeenCalledWith(
      expect.objectContaining({
        folderId: "globnet-sync",
        task: "Untitled session",
      }),
    );
  });
  it("keeps selection after cancelling the native chooser", async () => {
    const workspaceActions = {
      ...actions(),
      pickFolder: vi.fn(async () => null),
    };
    renderView({ workspaceActions, defaultFolderId: "jabot-app" });
    await userEvent.click(screen.getByRole("button", { name: /Open folder/ }));
    expect(
      screen.getByRole("button", { name: /Workspace: jabot-app/ }),
    ).toBeInTheDocument();
  });
  it("shows a chooser failure and stays usable", async () => {
    const workspaceActions = {
      pickFolder: vi.fn(async () => {
        throw new Error("Folder is not readable");
      }),
    };
    renderView({ workspaceActions });
    await userEvent.click(screen.getByRole("button", { name: /Open folder/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Folder is not readable",
    );
    expect(screen.getByRole("button", { name: /Open folder/ })).toBeEnabled();
  });
  it("says where to browse when there is no desktop shell", () => {
    renderView();
    expect(screen.getByRole("button", { name: /Open folder/ })).toBeDisabled();
    expect(
      screen.getByText("Open the desktop app to browse for a folder."),
    ).toBeVisible();
  });
});

/**
 * JAB-021/025/026: the bar under the composer. It starts from the harness's
 * Settings default, follows the harness's capabilities, and sends a change
 * for this session only.
 */
describe("NewChatView, session controls", () => {
  it("puts the controls in one group below the composer", () => {
    renderView();
    const group = screen.getByRole("group", { name: "Session settings" });
    const form = screen
      .getByRole("textbox", { name: /Plan, build/ })
      .closest("form")!;
    // Below: the group follows the composer in document order.
    expect(
      form.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(group).toContainElement(
      screen.getByRole("button", { name: /Model:/ }),
    );
    expect(group).toContainElement(
      screen.getByRole("button", { name: /Effort:/ }),
    );
    expect(group).toContainElement(
      screen.getByRole("button", { name: /Permission mode:/ }),
    );
  });

  it("starts from the Settings default and sends it into thread/open", async () => {
    const props = renderView({
      defaultHarnessId: "codex",
      harnessDefaults: {
        codex: {
          model: "gpt-6.2-astra",
          effort: "high",
          permissionMode: "auto",
        },
      },
    });
    expect(
      screen.getByRole("button", { name: "Model: gpt-6.2-astra" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Effort: High" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Permission mode: Auto" }),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );
    expect(props.onStart).toHaveBeenCalledWith({
      harnessId: "codex",
      folderId: null,
      task: "Untitled session",
      model: "gpt-6.2-astra",
      effort: "high",
      permissionMode: "auto",
    });
  });

  it("prefers the Settings default model over last-used", () => {
    renderView({
      harnesses: HARNESSES.map((h) =>
        h.id === "claude" ? { ...h, lastModel: "haiku" } : h,
      ),
      harnessDefaults: { claude: { model: "opus" } },
    });
    expect(
      screen.getByRole("button", { name: "Model: opus" }),
    ).toBeInTheDocument();
  });

  it("overrides this session only and keeps each harness's pick", async () => {
    const harnessDefaults = { codex: { effort: "medium" } };
    const props = renderView({ defaultHarnessId: "codex", harnessDefaults });

    await userEvent.click(screen.getByRole("button", { name: /Effort:/ }));
    await userEvent.click(screen.getByRole("option", { name: "Extra high" }));
    await userEvent.click(
      screen.getByRole("button", { name: /Permission mode:/ }),
    );
    await userEvent.click(screen.getByRole("option", { name: /YOLO/ }));

    // Away to Claude and back: Codex keeps this session's picks.
    await pickHarness(/Claude Code/);
    expect(
      screen.getByRole("button", { name: "Effort: Default effort" }),
    ).toBeInTheDocument();
    await pickHarness(/Codex/);
    expect(
      screen.getByRole("button", { name: "Effort: Extra high" }),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );
    expect(props.onStart).toHaveBeenCalledWith(
      expect.objectContaining({
        harnessId: "codex",
        effort: "xhigh",
        permissionMode: "yolo",
      }),
    );
    // The Settings map handed in is untouched.
    expect(harnessDefaults).toEqual({ codex: { effort: "medium" } });
  });

  it("follows the harness: Claude, then Codex, then Antigravity", async () => {
    renderView({
      harnessDefaults: {
        codex: { model: "gpt-6.2-sol", effort: "low" },
        agy: { model: "gemini-4-neon-high", permissionMode: "acceptEdits" },
      },
    });

    // Claude has no YOLO.
    await userEvent.click(
      screen.getByRole("button", { name: /Permission mode:/ }),
    );
    expect(screen.queryByRole("option", { name: /YOLO/ })).toBeNull();
    await userEvent.keyboard("{Escape}");

    await pickHarness(/Codex/);
    expect(
      screen.getByRole("button", { name: "Model: gpt-6.2-sol" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Effort: Low" }),
    ).toBeInTheDocument();

    await pickHarness(/Antigravity/);
    expect(
      screen.getByRole("button", { name: "Model: gemini-4-neon-high" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Permission mode: Accept edits" }),
    ).toBeInTheDocument();
  });

  it("draws effort and permission only where the harness supports them", async () => {
    renderView();

    await pickHarness(/Gemini CLI/);
    expect(screen.getByRole("button", { name: /Model:/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Effort:/ })).toBeNull();
    expect(
      screen.getByRole("button", { name: /Permission mode:/ }),
    ).toBeInTheDocument();

    await pickHarness(/^Pi/);
    expect(screen.queryByRole("button", { name: /Model:/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Effort:/ })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Permission mode:/ }),
    ).toBeNull();
  });

  it("marks YOLO plainly", async () => {
    renderView({ defaultHarnessId: "codex" });
    await userEvent.click(
      screen.getByRole("button", { name: /Permission mode:/ }),
    );
    await userEvent.click(screen.getByRole("option", { name: /YOLO/ }));

    expect(
      screen.getByRole("button", {
        name: "Permission mode: YOLO (full access)",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/edits files and runs commands without asking/),
    ).toBeVisible();
  });

  it("ignores a saved default the harness no longer supports and says so", async () => {
    const props = renderView({
      harnessDefaults: {
        claude: { model: "claude-retired-1", effort: "ultra" },
      },
    });
    expect(
      screen.getByText(/claude-retired-1 is no longer offered/),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Effort: Default effort" }),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );
    // The retired effort is not sent; the chip's Default is, explicitly.
    expect(props.onStart).toHaveBeenCalledWith({
      harnessId: "claude",
      folderId: null,
      task: "Untitled session",
      ...CLAUDE_DEFAULTS,
    });
  });

  /** Codex review on #321, P1: before `settings/get` answers the chips show
      built-in defaults, and a session started then would run on whatever the
      host had saved — possibly YOLO under a chip that says Default. */
  it("holds Start and Enter until Settings defaults resolve", async () => {
    const onStart = vi.fn();
    const props = {
      harnesses: HARNESSES,
      folders: FOLDERS,
      defaultHarnessId: "codex",
      onStart,
    };
    const { rerender } = render(
      <NewChatView {...props} settingsReady={false} />,
    );
    expect(screen.getByText("Loading your Settings defaults…")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Start session" }),
    ).toBeDisabled();
    await userEvent.type(
      screen.getByRole("textbox", { name: /Plan, build/ }),
      "hello{Enter}",
    );
    expect(onStart).not.toHaveBeenCalled();

    rerender(
      <NewChatView
        {...props}
        settingsReady
        harnessDefaults={{ codex: { permissionMode: "yolo", effort: "high" } }}
      />,
    );
    expect(screen.queryByText("Loading your Settings defaults…")).toBeNull();
    expect(
      screen.getByRole("button", {
        name: "Permission mode: YOLO (full access)",
      }),
    ).toBeInTheDocument();
    await userEvent.type(
      screen.getByRole("textbox", { name: /Plan, build/ }),
      "{Enter}",
    );
    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({ permissionMode: "yolo", effort: "high" }),
    );
  });

  /** Codex review on #321, P1: this window loaded no saved defaults, then
      another client saved YOLO. Whatever the host now holds, the session
      gets the Default the chip is showing — it goes on the wire explicitly. */
  it("sends the Default a stale draft shows, never inheriting a newer YOLO", async () => {
    const props = renderView({
      defaultHarnessId: "codex",
      harnessDefaults: {},
    });
    expect(
      screen.getByRole("button", {
        name: "Permission mode: Default permissions",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Effort: Default effort" }),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );
    expect(props.onStart).toHaveBeenCalledWith(
      expect.objectContaining({
        harnessId: "codex",
        permissionMode: "default",
        effort: "",
      }),
    );
  });

  /** Codex review on #321, P2: Default effort over a saved High is this
      session's choice and needs its own wire value (`""`), or the host
      restores High. The next draft still starts at High. */
  it("sends an explicit Default effort over a saved one, for this session only", async () => {
    const harnessDefaults = { codex: { effort: "high" } };
    const first = renderView({ defaultHarnessId: "codex", harnessDefaults });
    await userEvent.click(screen.getByRole("button", { name: "Effort: High" }));
    await userEvent.click(
      screen.getByRole("option", { name: "Default effort" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );
    expect(first.onStart).toHaveBeenCalledWith(
      expect.objectContaining({ harnessId: "codex", effort: "" }),
    );
    expect(harnessDefaults).toEqual({ codex: { effort: "high" } });

    cleanup();
    renderView({ defaultHarnessId: "codex", harnessDefaults });
    expect(
      screen.getByRole("button", { name: "Effort: High" }),
    ).toBeInTheDocument();
  });

  it("sends a saved default permission even when it is Default", async () => {
    const props = renderView({
      harnessDefaults: { claude: { permissionMode: "default" } },
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );
    expect(props.onStart).toHaveBeenCalledWith(
      expect.objectContaining({ permissionMode: "default" }),
    );
  });
});

/**
 * JAB-023: This Mac first, opted-in Tailscale machines after it, and a
 * confirmation before an unconfirmed machine is ever used.
 */
describe("NewChatView, where the session runs", () => {
  const studio: HostTarget = {
    id: "node-studio",
    label: "studio",
    local: false,
    online: true,
    optedIn: true,
    confirmed: false,
    dns: "studio.tail1234.ts.net",
    ips: ["100.64.0.7"],
  };
  const lab: HostTarget = {
    ...studio,
    id: "node-lab",
    label: "lab",
    optedIn: false,
  };

  async function pickHost(name: RegExp) {
    await userEvent.click(screen.getByRole("button", { name: /Host:/ }));
    await userEvent.click(screen.getByRole("option", { name }));
  }

  it("defaults to This Mac and lists only opted-in machines", async () => {
    renderView({ hostTargets: [studio, lab] });

    expect(
      screen.getByRole("button", { name: "Host: This Mac" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Host:/ }));
    expect(screen.getByRole("option", { name: /This Mac/ })).toBeVisible();
    expect(screen.getByRole("option", { name: /studio/ })).toHaveTextContent(
      "studio.tail1234.ts.net · 100.64.0.7 · Confirm before first use",
    );
    expect(screen.queryByRole("option", { name: /lab/ })).toBeNull();
  });

  it("asks before the first use and stores the confirmation", async () => {
    const onConfirmHost = vi.fn(async () => undefined);
    const props = renderView({ hostTargets: [studio], onConfirmHost });

    await pickHost(/studio/);
    expect(
      screen.getByRole("heading", { name: "Use studio for sessions?" }),
    ).toBeVisible();
    expect(screen.getByText("100.64.0.7")).toBeVisible();
    // Nothing starts on a machine nobody has approved.
    expect(
      screen.getByRole("button", { name: "Start session" }),
    ).toBeDisabled();

    await userEvent.click(
      screen.getByRole("button", { name: "Confirm studio" }),
    );
    expect(onConfirmHost).toHaveBeenCalledWith("node-studio");
    expect(props.onStart).not.toHaveBeenCalled();
  });

  it("shows the host's refusal and keeps the guard up", async () => {
    const onConfirmHost = vi.fn(async () => {
      throw new Error("Confirm only opted-in hosts");
    });
    renderView({ hostTargets: [studio], onConfirmHost });

    await pickHost(/studio/);
    await userEvent.click(
      screen.getByRole("button", { name: "Confirm studio" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Confirm only opted-in hosts",
    );
    expect(
      screen.getByRole("heading", { name: "Use studio for sessions?" }),
    ).toBeVisible();
  });

  it("goes back to This Mac from the guard", async () => {
    const props = renderView({
      hostTargets: [studio],
      onConfirmHost: vi.fn(async () => undefined),
    });

    await pickHost(/studio/);
    await userEvent.click(screen.getByRole("button", { name: "Use This Mac" }));

    expect(screen.queryByRole("heading", { name: /Use studio/ })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Host: This Mac" }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );
    expect(props.onStart).toHaveBeenCalled();
  });

  it("says a confirmed machine cannot run sessions yet, without a guard", async () => {
    renderView({ hostTargets: [{ ...studio, confirmed: true }] });

    await pickHost(/studio/);
    expect(screen.queryByRole("heading", { name: /Use studio/ })).toBeNull();
    expect(screen.getByText(/not available yet/)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Start session" }),
    ).toBeDisabled();
  });

  /** Codex review on #321, P1: a picked machine that drops out of the next
      `host/targets` answer must not turn the draft into a local session. */
  it("keeps a vanished machine selected and refuses to start locally", async () => {
    const confirmed = { ...studio, confirmed: true };
    const onStart = vi.fn();
    const props = { harnesses: HARNESSES, folders: FOLDERS, onStart };
    const { rerender } = render(
      <NewChatView {...props} hostTargets={[confirmed]} />,
    );
    await pickHost(/studio/);

    rerender(<NewChatView {...props} hostTargets={[]} />);
    expect(
      screen.getByRole("button", { name: "Host: studio (offline)" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/studio is no longer available/)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Start session" }),
    ).toBeDisabled();
    await userEvent.type(
      screen.getByRole("textbox", { name: /Plan, build/ }),
      "ship it{Enter}",
    );
    expect(onStart).not.toHaveBeenCalled();

    // Only an explicit switch back to This Mac runs it here.
    await pickHost(/This Mac/);
    await userEvent.type(
      screen.getByRole("textbox", { name: /Plan, build/ }),
      "{Enter}",
    );
    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({ task: "ship it" }),
    );
  });

  it("treats a machine that is no longer opted in as unavailable", async () => {
    const confirmed = { ...studio, confirmed: true };
    const onStart = vi.fn();
    const props = { harnesses: HARNESSES, folders: FOLDERS, onStart };
    const { rerender } = render(
      <NewChatView {...props} hostTargets={[confirmed]} />,
    );
    await pickHost(/studio/);
    rerender(
      <NewChatView
        {...props}
        hostTargets={[{ ...confirmed, optedIn: false }]}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Host: studio (offline)" }),
    ).toBeInTheDocument();
    await userEvent.type(
      screen.getByRole("textbox", { name: /Plan, build/ }),
      "x{Enter}",
    );
    expect(onStart).not.toHaveBeenCalled();
  });

  it("says when the chosen machine is offline", async () => {
    renderView({
      hostTargets: [{ ...studio, confirmed: true, online: false }],
    });

    await pickHost(/studio/);
    expect(
      screen.getByRole("button", { name: "Host: studio (offline)" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/studio is offline/)).toBeVisible();
  });
});

/** JAB-022: a brief line above the composer, playful or quiet. */
describe("NewChatView, greeting", () => {
  it("is playful by default and rotates on the spark", async () => {
    renderView();
    const line = screen.getByRole("heading", { level: 1 });
    const first = line.textContent;
    await userEvent.click(
      screen.getByRole("button", { name: "Show another greeting" }),
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).not.toBe(
      first,
    );
  });

  it("is a plain hello with nothing to click when quiet", () => {
    renderView({ playfulGreetings: false });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(
      /^Good (morning|afternoon|evening)$/,
    );
    expect(
      screen.queryByRole("button", { name: "Show another greeting" }),
    ).toBeNull();
  });
});
