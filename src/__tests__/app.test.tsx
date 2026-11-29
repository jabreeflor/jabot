/**
 * The shell, end to end against the mock host: navigation between the five
 * views, and the two interactions the prototype was built to demonstrate —
 * starting a session from a folder, and folding a thread away so it comes back
 * through the Inbox.
 *
 * `connectHost` is stubbed because the host handshake is #8's contract, not
 * this port's; what is asserted here is that the shell reports the host's
 * answer, including when there isn't one.
 */
import {
  render,
  screen,
  waitFor,
  within,
  cleanup,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import App from "../App";
import { connectHost, type HelloResult, type HostClient } from "../host";

vi.mock("../host", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../host")>();
  return { ...actual, connectHost: vi.fn() };
});

const HELLO: HelloResult = {
  protocolVersion: 1,
  hostId: "host-1",
  hostName: "This Mac",
  hostMode: "in-process",
  version: "0.1.0",
  platform: "macos",
  device: { deviceId: "dev-1", name: "This Mac", role: "full" },
  methods: [],
  notifications: [],
};

const connected = vi.mocked(connectHost);

beforeEach(() => {
  connected.mockResolvedValue({
    client: {
      disconnect: vi.fn(),
      onNotification: vi.fn(() => () => {}),
    } as unknown as HostClient,
    hello: HELLO,
  });
});

async function renderApp() {
  render(<App />);
  await screen.findByRole("button", { name: "Settings" });
}

describe("App", () => {
  it("opens on Chief's chat with the crew and the code rows", async () => {
    await renderApp();

    expect(screen.queryByText("This Mac · v0.1.0")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Chief" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Notifications —/ }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Message Chief")).toBeInTheDocument();
  });

  it("moves between Board, Notifications, Schedules, and Pull Requests", async () => {
    await renderApp();

    expect(screen.queryByRole("button", { name: "Crew" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /^Board/ }));
    expect(
      screen.getByRole("heading", { level: 1, name: "Board" }),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: /^Notifications —/ }),
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Notifications" }),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: /^Pull requests/ }),
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Pull requests" }),
    ).toBeInTheDocument();
  });

  it("opens Devices as a Settings tab, not a CODE row", async () => {
    await renderApp();

    expect(screen.queryByRole("button", { name: "Devices" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(
      screen.getByRole("heading", { level: 1, name: "Settings" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "General" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await userEvent.click(
      screen.getByRole("tab", { name: "Devices & remote" }),
    );
    expect(
      screen.getByRole("tab", { name: "Devices & remote" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByLabelText(/Go quiet after/)).toBeNull();
  });

  it("opens a code thread with its harness and its transcript", async () => {
    await renderApp();

    await userEvent.click(
      screen.getByRole("button", { name: /Auth migration/ }),
    );

    expect(
      screen.getByRole("heading", { name: "Auth migration" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Claude Code")).toBeInTheDocument();
    expect(screen.getByText(/Middleware rewritten/)).toBeInTheDocument();
    expect(screen.getByText(/npm test/)).toBeInTheDocument();
  });

  it("starts a preview session from a folder and opens it", async () => {
    connected.mockRejectedValue(new Error("Preview"));
    render(<App />);
    await screen.findByRole("heading", { name: "Chief" });

    await userEvent.click(
      screen.getByRole("button", { name: "New thread in globnet-sync" }),
    );
    await userEvent.click(screen.getByRole("button", { name: /Harness:/ }));
    await userEvent.click(screen.getByRole("option", { name: /Codex/ }));
    expect(screen.queryByLabelText("WHAT SHOULD IT DO?")).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "Start session" }),
    );

    expect(
      screen.getByRole("heading", { name: "Untitled session" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Codex")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Untitled session/ }),
    ).toBeInTheDocument();
  });

  it("folds a thread from Chief's card and finds it asleep in the Inbox", async () => {
    await renderApp();

    expect(
      screen.getByRole("button", { name: /Auth migration/ }),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Disappear until done" }),
    );

    expect(
      screen.getByText("Thread folded — will reappear in Inbox"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Auth migration/ }),
    ).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: /^Notifications —/ }),
    );
    const sleeping = screen.getByText("Auth migration").closest("button");
    expect(within(sleeping!).getByText("Sleeping")).toBeInTheDocument();
  });

  it("folds a thread from its right-click menu", async () => {
    await renderApp();

    await userEvent.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("button", { name: /Sidebar overflow fix/ }),
    });
    await userEvent.click(
      screen.getByRole("menuitem", { name: /Wait for Inbox/ }),
    );

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /Sidebar overflow fix/ }),
      ).not.toBeInTheDocument(),
    );
  });

  it("deletes a thread and says so instead of showing a blank pane", async () => {
    await renderApp();

    await userEvent.click(
      screen.getByRole("button", { name: /Auth migration/ }),
    );
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("button", { name: /Auth migration/ }),
    });
    await userEvent.click(screen.getByRole("menuitem", { name: /Delete/ }));
    // Delete asks first, naming the thread (JAB-005).
    const confirm = screen.getByRole("alertdialog", { name: "Delete thread?" });
    expect(confirm).toHaveTextContent("Auth migration");
    await userEvent.click(
      within(confirm).getByRole("button", { name: "Delete thread" }),
    );

    await waitFor(() =>
      expect(screen.getByText(/That thread is gone/)).toBeInTheDocument(),
    );
  });

  it("puts what I type into the transcript", async () => {
    await renderApp();

    await userEvent.type(
      screen.getByLabelText("Message Chief"),
      "Fold the migration{Enter}",
    );

    // Twice, and both are the point: the bubble in the chat, and the sidebar
    // row's second line, which is Chief's conversation saying what it is now
    // about.
    expect(screen.getAllByText("Fold the migration")).toHaveLength(2);
    expect(screen.getByRole("button", { name: /^Chief/ })).toHaveTextContent(
      "Fold the migration",
    );
    expect(screen.getByLabelText("Message Chief")).toHaveValue("");
  });

  it("clears the answered card out of the transcript", async () => {
    await renderApp();

    await userEvent.click(
      screen.getByRole("button", { name: "Keep watching" }),
    );

    // Resolved only fades it; if nothing removes it the card keeps its box and
    // its place in the accessibility tree forever.
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Keep watching" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByText(/Est. 40 min/)).not.toBeInTheDocument();
  });

  it("leaves an unsent draft behind when I switch conversations", async () => {
    await renderApp();

    await userEvent.type(screen.getByLabelText("Message Chief"), "rm -rf prod");
    await userEvent.click(
      screen.getByRole("button", { name: /^Bot Recruiter/ }),
    );

    expect(screen.getByLabelText("Message Bot Recruiter")).toHaveValue("");

    await userEvent.click(screen.getByRole("button", { name: /^Chief/ }));
    expect(screen.getByLabelText("Message Chief")).toHaveValue("");
  });

  it("adds a bot by talking, not by filling the editor first", async () => {
    await renderApp();

    await userEvent.click(screen.getByRole("button", { name: /^New bot/ }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "New bot" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Tell me who I should be/i)).toBeInTheDocument();

    await userEvent.type(
      screen.getByLabelText("Name them, and say what they do"),
      "You're Scout, a research assistant who checks sources.{Enter}",
    );

    expect(screen.getByRole("heading", { name: "Scout" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Scout/ })).toBeInTheDocument();
    expect(screen.queryByLabelText("What it does")).not.toBeInTheDocument();
  });

  /**
   * Inside the app the fixtures are never drawn, not even for the beat before
   * the host answers. A fake crew and fake code rows that flash up and are
   * then swapped for the real ones read as data the user never entered.
   * Tauri's webview global is what says "inside the app"; jsdom has none, so
   * the other tests here keep their fixtures.
   */
  it("paints empty rather than the fixtures while the app waits on its host", async () => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      value: {},
      configurable: true,
    });
    let answerCrew: (() => void) | undefined;
    const client = {
      disconnect: vi.fn(),
      onNotification: vi.fn(() => () => {}),
      listFolders: vi.fn(() => new Promise(() => {})),
      listCrew: vi.fn(
        () =>
          new Promise((resolve) => {
            answerCrew = () =>
              resolve({
                bots: [
                  {
                    botId: "chief",
                    name: "Chief",
                    color: "b-teal",
                    instructions: "Route work across the crew.",
                    tools: [],
                    harnessId: "claude",
                    isChief: true,
                    memoryDir: "/data/bots/chief",
                    sortOrder: 0,
                    unread: 0,
                    createdAt: "2026-08-20T10:00:00Z",
                    updatedAt: "2026-08-20T10:00:00Z",
                  },
                ],
                templates: [],
                hostTools: [],
              });
          }),
      ),
      listTools: vi.fn(async () => ({ tools: [] })),
      listHarnesses: vi.fn(async () => ({ harnesses: [] })),
      inbox: vi.fn(() => new Promise(() => {})),
      listPullRequests: vi.fn(() => new Promise(() => {})),
    } as unknown as HostClient;
    connected.mockResolvedValue({ client, hello: HELLO });
    try {
      await renderApp();

      // Nothing the fixtures would have drawn: no crew strip, no code rows,
      // no counts on the Inbox and Pull Requests buttons.
      expect(screen.queryByRole("button", { name: "Inbox Mgr" })).toBeNull();
      expect(
        screen.queryByRole("button", { name: /Auth migration/ }),
      ).toBeNull();
      expect(screen.queryByText("jabot-app")).toBeNull();
      expect(
        screen.getByRole("button", { name: /^Pull requests/ }),
      ).not.toHaveAccessibleName(/open/);

      // The host's own answer fills the pane in.
      answerCrew?.();
      expect(
        await screen.findByRole("button", { name: /^Chief/ }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Inbox Mgr" })).toBeNull();
    } finally {
      delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    }
  });

  /**
   * `harness/list` settles Start on its own answer. `tools/list` failing sets
   * the crew's shared error while the catalog is still in flight, and that
   * must not read as "the catalog is settled" — the chips would be drawn from
   * the compiled-in defaults and Start would go out on them.
   */
  it("holds Start while harness/list is pending even if tools/list fails", async () => {
    // Every caller's request, not just the last: the onboarding gate asks for
    // the catalog too.
    const answerHarnesses: Array<() => void> = [];
    const client = {
      disconnect: vi.fn(),
      onNotification: vi.fn(() => () => {}),
      listCrew: vi.fn(async () => ({
        bots: [],
        templates: [],
        hostTools: [],
      })),
      listTools: vi.fn(async () => {
        throw new Error("tools/list exploded");
      }),
      listHarnesses: vi.fn(
        () =>
          new Promise((resolve) => {
            answerHarnesses.push(() =>
              resolve({
                harnesses: [
                  {
                    id: "claude",
                    label: "Claude Code",
                    blurb: "Anthropic's coding agent",
                    accent: "var(--h-claude)",
                    tier: "shipped",
                    command: "claude-agent-acp",
                    args: [],
                    sessionScope: "thread",
                    reserved: true,
                  },
                ],
                issues: [],
              }),
            );
          }),
      ),
    } as unknown as HostClient;
    connected.mockResolvedValue({ client, hello: HELLO });
    await renderApp();
    await waitFor(() => expect(client.listTools).toHaveBeenCalled());

    await userEvent.click(screen.getByRole("button", { name: "New chat" }));
    await userEvent.type(
      screen.getByLabelText("Plan, build, or describe a change"),
      "Fix the flaky test",
    );
    // Let the rejected tools/list land: crew.error is set by now.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Send" })).toBeDisabled(),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();

    // The catalog answering is what releases it.
    answerHarnesses.forEach((answer) => answer());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Send" })).toBeEnabled(),
    );
  });

  it("says the host is unreachable rather than pretending it is there", async () => {
    connected.mockRejectedValue(new Error("no Tauri bridge"));
    render(<App />);

    expect(await screen.findByText(/no Tauri bridge/)).toBeInTheDocument();
    // The rest of the shell still renders — the views do not depend on it yet.
    expect(screen.getByRole("heading", { name: "Chief" })).toBeInTheDocument();
  });

  it("hides the rail and keeps the chat", async () => {
    await renderApp();

    await userEvent.click(screen.getByRole("button", { name: "Hide sidebar" }));

    expect(screen.queryByRole("button", { name: /Auth migration/ })).toBeNull();
    expect(screen.queryByLabelText("Search threads")).toBeNull();
    expect(screen.getByRole("heading", { name: "Chief" })).toBeInTheDocument();
    expect(screen.getByLabelText("Message Chief")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Show sidebar" }));
    expect(
      screen.getByRole("button", { name: /Auth migration/ }),
    ).toBeInTheDocument();
  });

  it("remembers a closed rail across a remount", async () => {
    await renderApp();
    await userEvent.click(screen.getByRole("button", { name: "Hide sidebar" }));
    cleanup();
    // The host line lives in the me-row, which is gone while the rail is
    // shut, so this remount cannot wait on it the way `renderApp` does.
    render(<App />);
    expect(
      await screen.findByRole("button", { name: "Show sidebar" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Auth migration/ })).toBeNull();
    expect(screen.getByRole("heading", { name: "Chief" })).toBeInTheDocument();
  });

  it("toggles the rail with Ctrl+B, except while a dialog is up", async () => {
    await renderApp();

    await userEvent.keyboard("{Control>}b{/Control}");
    expect(
      screen.getByRole("button", { name: "Show sidebar" }),
    ).toBeInTheDocument();

    await userEvent.keyboard("{Control>}b{/Control}");
    expect(
      screen.getByRole("button", { name: "Hide sidebar" }),
    ).toBeInTheDocument();

    // New Chat is a main view, not a dialog — the chord still works.
    await userEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.keyboard("{Control>}b{/Control}");
    expect(
      screen.getByRole("button", { name: "Show sidebar" }),
    ).toBeInTheDocument();

    await userEvent.keyboard("{Control>}b{/Control}");
    expect(
      screen.getByRole("button", { name: "Hide sidebar" }),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: /^Bot Recruiter/ }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Customize Bot Recruiter" }),
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await userEvent.keyboard("{Control>}b{/Control}");
    expect(
      screen.getByRole("button", { name: "Hide sidebar" }),
    ).toBeInTheDocument();
  });
});
