/**
 * Automated accessibility coverage for the primary views (#179).
 *
 * Axe runs on the same jsdom unit project as everything else, so
 * `./scripts/verify.sh` and CI fail on a new critical or serious violation
 * without a second runner. The fixtures are the ones the existing view tests
 * already trust — the point is the name/role/structure of those screens, not
 * a second copy of their behaviour.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { BotContextMenu } from "../components/BotContextMenu";
import { NewChatView } from "../components/NewChatView";
import { ReplacePinnedBotModal } from "../components/ReplacePinnedBotModal";
import { ThreadContextMenu } from "../components/ThreadContextMenu";
import {
  ConfirmDeleteDialog,
  RenameThreadModal,
} from "../components/ThreadDialogs";
import { Sidebar } from "../components/Sidebar";
import type {
  Bot,
  Folder,
  FolderWithThreads,
  HostTarget,
  PullRequest,
  Selection,
  ThreadSummary,
  TranscriptItem,
} from "../components/types";
import { expectNoSeriousA11yViolations } from "../../tests/support/a11y";
import { SettingsView } from "../views/SettingsView";
import { ChatView } from "../views/ChatView";
import { ThreadView } from "../views/ThreadView";
import { PullRequestsView } from "../views/PullRequestsView";
import { InboxView } from "../views/InboxView";
import { BoardView } from "../views/BoardView";
import { initialBoardFixtures } from "../views/board";
import { PrWorkspaceView } from "../views/PrWorkspaceView";
import type { HostClient } from "../host";
import {
  workspaceFixture,
  workspacePr,
} from "../../tests/support/pr-workspace-fixture";
import { HARNESSES } from "../views/mock-host";
import type {
  HostTarget as DiscoveredTarget,
  PairedDeviceView,
  SettingsView as HostSettings,
} from "../host";

const BOTS: Bot[] = [
  {
    id: "chief",
    name: "Chief",
    color: "b-teal",
    instructions: "Route work.",
    tools: [],
    harnessId: "claude",
    isChief: true,
  },
  {
    id: "code",
    name: "Code",
    color: "b-yellow",
    instructions: "Run coding sessions.",
    tools: ["github"],
    harnessId: "claude",
    isChief: false,
    unread: true,
    preview: "Opened PR #23 — checks are green.",
  },
];

const FOLDERS: FolderWithThreads[] = [
  {
    id: "jabot-app",
    name: "jabot-app",
    path: "~/code/jabot-app",
    threads: [
      {
        id: "auth",
        folderId: "jabot-app",
        botId: "code",
        harnessId: "claude",
        title: "Auth migration",
        state: "active",
        foldPolicy: "default",
        runState: "running",
      },
    ],
  },
];

const FOLDER_CHOICES: Folder[] = [
  { id: "jabot-app", name: "jabot-app", path: "~/code/jabot-app" },
];

const HOST: HostTarget = { hostId: "h1", name: "This Mac", reachable: true };

const THREAD: ThreadSummary = {
  id: "auth",
  folderId: "jabot-app",
  botId: "code",
  harnessId: "claude",
  title: "Auth migration",
  state: "active",
  foldPolicy: "default",
  runState: "running",
};

const THREAD_ITEMS: TranscriptItem[] = [
  { kind: "stamp", id: "s1", text: "Today" },
  { kind: "user", id: "u1", text: "Start the auth migration.", seq: 1 },
  {
    kind: "agent",
    id: "a1",
    text: "Reading the session store first.",
    seq: 2,
    reactions: ["👍"],
  },
  {
    kind: "tool",
    id: "t1",
    call: {
      id: "c1",
      kind: "read",
      target: "src/session.ts",
      status: "completed",
    },
  },
  {
    kind: "tool",
    id: "t2",
    call: {
      id: "c2",
      kind: "execute",
      target: "npm test",
      status: "in_progress",
    },
  },
  {
    kind: "notice",
    id: "n1",
    title: "Run npm test",
    pill: "execute",
    body: "The agent wants to run the test suite.",
    threadId: "auth",
    actions: [
      { id: "allow_once", label: "Allow", primary: true },
      { id: "reject_once", label: "Deny" },
    ],
  },
  // #298: a question and a plan under review, in the same thread.
  {
    kind: "question",
    id: "question-req-1",
    requestId: "req-1",
    threadId: "auth",
    title: "Need input",
    questions: [
      {
        id: "q-mode",
        prompt: "Which mode should the migration run in?",
        allowMultiple: false,
        options: [
          { id: "agent", label: "Agent" },
          { id: "plan", label: "Plan" },
        ],
      },
    ],
  },
  {
    kind: "plan",
    id: "plan-req-2",
    requestId: "req-2",
    threadId: "auth",
    title: "Auth migration",
    overview: "Move session handling onto the new auth service.",
    plan: "1. Add the adapter.\n2. Migrate the middleware.",
    todos: [
      { id: "t1", content: "Add the adapter", status: "completed" },
      { id: "t2", content: "Migrate the middleware", status: "pending" },
    ],
    phases: [],
  },
];

const SETTINGS: HostSettings = {
  idleTimeoutMs: 600_000,
  defaultFoldPolicy: "default",
  idleTimeoutFromEnv: false,
};

const STUDIO: DiscoveredTarget = {
  id: "node-studio",
  label: "studio",
  local: false,
  online: true,
  optedIn: true,
  confirmed: false,
  dns: "studio.tail1234.ts.net",
  ips: ["100.64.0.7"],
};

const DEVICE: PairedDeviceView = {
  deviceId: "dev-phone",
  name: "Jabree's iPhone",
  role: "approver",
  fingerprint: "ZZZZyyyyXXXXwwwwVVVVuuuuTTTT",
  pairedVia: "qr",
  sas: "1174-6602",
  createdAt: "2026-08-12T18:20:00Z",
  lastSeenAt: "2026-08-29T21:40:00Z",
  local: false,
  connected: false,
};

const NOW = new Date("2026-08-20T14:30:00Z");

const PRS: PullRequest[] = [
  {
    id: "pr-23",
    threadId: "auth",
    provider: "github",
    repo: "jabot-app",
    number: 23,
    url: "https://example.invalid/23",
    title: "Migrate auth to sessions",
    status: "open",
    checkState: "passing",
    updatedAt: "2026-08-20T13:52:00Z",
    additions: 214,
    deletions: 96,
    headRef: "auth/sessions",
    baseRef: "main",
    filesChanged: 3,
    detail: {
      checks: [
        { label: "48 tests passing", state: "passing" },
        { label: "lint", state: "passing" },
      ],
      bullets: ["Flagged: 30-day cookie expiry kept"],
      actions: [
        { id: "merge", label: "Merge", primary: true },
        { id: "reopen", label: "Reopen thread" },
      ],
    },
  },
  {
    id: "pr-21",
    threadId: "retry",
    provider: "github",
    repo: "globnet-sync",
    number: 21,
    url: "https://example.invalid/21",
    title: "Add retry logic to NAS backup",
    status: "open",
    checkState: "running",
    updatedAt: "2026-08-20T11:24:00Z",
    additions: 64,
    deletions: 12,
  },
];

describe("a11y gate", () => {
  it("fails on a nameless button, so the gate is not a no-op", async () => {
    const { container } = render(<button type="button" />);
    await expect(expectNoSeriousA11yViolations(container)).rejects.toThrow(
      /button-name/,
    );
  });
});

describe("primary views", () => {
  it("sidebar has no critical or serious violations", async () => {
    const { container } = render(
      <Sidebar
        bots={BOTS}
        folders={FOLDERS}
        selection={{ view: "bot", botId: "chief" } as Selection}
        inboxCount={2}
        actionRequiredCount={1}
        boardCount={3}
        openPrCount={4}
        userName="Jabree Flor"
        hostLine="This Mac · v0.1.0"
        onSelectBot={vi.fn()}
        onSelectThread={vi.fn()}
        onOpenBoard={vi.fn()}
        onOpenInbox={vi.fn()}
        onOpenPullRequests={vi.fn()}
        onOpenSchedules={vi.fn()}
        onOpenSettings={vi.fn()}
        onNewChat={vi.fn()}
        onThreadMenu={vi.fn()}
        onToggle={vi.fn()}
      />,
    );

    await expectNoSeriousA11yViolations(container);
  });

  it("bot chat with agent pills has no critical or serious violations", async () => {
    const { container } = render(
      <ChatView
        bot={BOTS[0]}
        bots={BOTS}
        host={HOST}
        items={[
          { kind: "user", id: "u1", text: "Ask @Code to open the PR." },
          {
            kind: "agent",
            id: "a1",
            text: "I'll hand that to @Code.",
          },
        ]}
        onSend={vi.fn()}
        onSelectBot={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );

    await expectNoSeriousA11yViolations(container);
  });

  it("chat thread has no critical or serious violations", async () => {
    const { container } = render(
      <ThreadView
        thread={THREAD}
        harnesses={HARNESSES}
        host={HOST}
        items={THREAD_ITEMS}
        onSend={vi.fn()}
        onAction={vi.fn()}
        onReact={vi.fn()}
        onBranch={vi.fn()}
        onPickHost={vi.fn()}
        onFold={vi.fn()}
        busy
        queued={["and then fold it"]}
        onCancel={vi.fn()}
      />,
    );

    await expectNoSeriousA11yViolations(container);
  });

  it("conversation summary popover has no critical or serious violations", async () => {
    const { container } = render(
      <ThreadView
        thread={THREAD}
        harnesses={HARNESSES}
        host={HOST}
        items={THREAD_ITEMS}
        onSend={vi.fn()}
        onAction={vi.fn()}
        onPickHost={vi.fn()}
        onFold={vi.fn()}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", {
        name: "Conversation summary for Repositories",
      }),
    );
    await expectNoSeriousA11yViolations(container);
  });

  it("Settings has no critical or serious violations", async () => {
    const { container } = render(
      <SettingsView
        settings={{
          ...SETTINGS,
          playfulGreetings: true,
          harnessDefaults: {
            codex: {
              model: "gpt-6.2-sol",
              effort: "high",
              permissionMode: "yolo",
            },
            claude: { model: "claude-retired-1" },
          },
          optedInHosts: ["node-studio"],
          confirmedHosts: ["node-studio"],
        }}
        harnesses={HARNESSES}
        onSave={vi.fn(async () => SETTINGS)}
        hostTargets={{
          targets: [
            { ...STUDIO, confirmed: true },
            {
              ...STUDIO,
              id: "node-lab",
              label: "lab",
              online: false,
              optedIn: false,
            },
          ],
          tailscale: "running",
        }}
        onRunSetup={vi.fn()}
        devices={[DEVICE]}
        devicesError={null}
        onReloadDevices={vi.fn()}
        onRevokeDevice={vi.fn(async () => undefined)}
      />,
    );

    await expectNoSeriousA11yViolations(container);

    await userEvent.click(
      screen.getByRole("tab", { name: "Harnesses & defaults" }),
    );
    await expectNoSeriousA11yViolations(container);

    await userEvent.click(
      screen.getByRole("button", { name: /Default model for Codex/ }),
    );
    await expectNoSeriousA11yViolations(container);
    await userEvent.keyboard("{Escape}");

    await userEvent.click(
      screen.getByRole("tab", { name: "Devices & remote" }),
    );
    await expectNoSeriousA11yViolations(container);
  });

  it("PR board has no critical or serious violations", async () => {
    const { container } = render(
      <PullRequestsView
        pullRequests={PRS}
        now={NOW}
        onOpenThread={vi.fn()}
        onAction={vi.fn()}
        onRefresh={vi.fn()}
        onSignIn={vi.fn()}
        githubStatus={{
          installed: true,
          authenticated: false,
          host: "github.com",
          detail: "signed out",
        }}
      />,
    );

    await expectNoSeriousA11yViolations(container);
  });

  it("PR page has no critical or serious violations on any tab", async () => {
    const client = {
      pullRequestDetail: vi.fn().mockResolvedValue({
        ...workspaceFixture,
        reviews: [
          {
            id: 5,
            user: { login: "sam" },
            body: "Looks good.",
            state: "APPROVED",
            submitted_at: "2026-09-04T18:06:00Z",
            html_url: "https://github.com/acme/workspace/pull/42#r5",
          },
        ],
      }),
      pullRequestAction: vi.fn(),
    } as unknown as HostClient;
    const { container } = render(
      <PrWorkspaceView
        pr={{ ...workspacePr, threadId: "t1", threadTitle: "Notify" }}
        client={client}
        onBack={vi.fn()}
        onOpenThread={vi.fn()}
      />,
    );
    await screen.findByText("approved these changes");
    await expectNoSeriousA11yViolations(container);

    for (const tab of [/Commits/, /Checks/, /Files changed/]) {
      await userEvent.click(screen.getByRole("tab", { name: tab }));
      await expectNoSeriousA11yViolations(container);
    }
  });

  it("New Chat and the open harness picker have no critical or serious violations", async () => {
    const { container } = render(
      <NewChatView
        harnesses={HARNESSES}
        folders={FOLDER_CHOICES}
        onStart={vi.fn()}
      />,
    );

    await expectNoSeriousA11yViolations(container);

    await userEvent.click(screen.getByRole("button", { name: /Harness:/ }));
    expect(
      screen.getByRole("option", { name: /Claude Code/ }),
    ).toBeInTheDocument();
    await expectNoSeriousA11yViolations(container);
  });

  it("New Chat's session controls, host list and first-use guard have no critical or serious violations", async () => {
    const { container } = render(
      <NewChatView
        harnesses={HARNESSES}
        folders={FOLDER_CHOICES}
        harnessDefaults={{ claude: { effort: "high", permissionMode: "auto" } }}
        hostTargets={[STUDIO]}
        onConfirmHost={vi.fn(async () => undefined)}
        onStart={vi.fn()}
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: /Permission mode:/ }),
    );
    await expectNoSeriousA11yViolations(container);
    await userEvent.keyboard("{Escape}");

    await userEvent.click(screen.getByRole("button", { name: /Host:/ }));
    await expectNoSeriousA11yViolations(container);
    await userEvent.click(screen.getByRole("option", { name: /studio/ }));

    expect(
      screen.getByRole("heading", { name: "Use studio for sessions?" }),
    ).toBeInTheDocument();
    await expectNoSeriousA11yViolations(container);
  });

  it("Bell Notification Center has no critical or serious violations", async () => {
    const { container } = render(
      <InboxView
        cards={[
          {
            id: "ask-1",
            threadId: "auth",
            kind: "permission",
            title: "Run npm test",
            summary: "Agent requested permission to run tests",
            createdAt: "2026-08-20T14:20:00Z",
            source: { type: "code" },
            detail: {
              path: "npm test",
              bullets: [],
              actions: [
                { id: "ask:allow", label: "Allow once", primary: true },
                { id: "reopen", label: "Open thread" },
              ],
            },
          },
          {
            id: "done-1",
            threadId: "sidebar",
            kind: "done",
            title: "Sidebar reshape completed",
            summary: "jabot-app · all checks green",
            createdAt: "2026-08-20T14:00:00Z",
            source: { type: "bot", name: "Chief", color: "b-teal" },
          },
        ]}
        pullRequests={PRS}
        now={NOW}
        onOpenThread={vi.fn()}
        onOpenSchedules={vi.fn()}
        onOpenPullRequests={vi.fn()}
        onAction={vi.fn()}
        onMarkRead={vi.fn()}
        onMarkAllRead={vi.fn()}
      />,
    );

    await expectNoSeriousA11yViolations(container);
  });

  it("Kanban Board and its card modal have no critical or serious violations", async () => {
    const { container } = render(
      <BoardView
        cards={initialBoardFixtures()}
        threads={[THREAD]}
        pullRequests={PRS}
        onCreate={vi.fn(async () => undefined)}
        onUpdate={vi.fn(async () => undefined)}
        onMove={vi.fn(async () => undefined)}
        onDelete={vi.fn(async () => undefined)}
        onOpenThread={vi.fn()}
        onOpenPullRequests={vi.fn()}
      />,
    );

    await expectNoSeriousA11yViolations(container);

    await userEvent.click(screen.getByRole("button", { name: "New card" }));
    expect(
      screen.getByRole("dialog", { name: "New board card" }),
    ).toBeInTheDocument();
    await expectNoSeriousA11yViolations(container);
  });

  it("thread and bot context menus have no critical or serious violations", async () => {
    // The sidebar with its unread dots, a pinned bot, and a row whose menu is
    // open — the state the menus are drawn over.
    const pinned = BOTS.map((bot) =>
      bot.isChief ? bot : { ...bot, pinnedOrder: 0 },
    );
    const { container } = render(
      <>
        <Sidebar
          bots={pinned}
          folders={FOLDERS}
          selection={{ view: "bot", botId: "chief" } as Selection}
          inboxCount={2}
          openPrCount={0}
          userName="Jabree Flor"
          hostLine=""
          unreadThreadIds={new Set(["auth"])}
          unreadBotIds={new Set(["code"])}
          menuThreadId="auth"
          onSelectBot={vi.fn()}
          onSelectThread={vi.fn()}
          onOpenBoard={vi.fn()}
          onOpenInbox={vi.fn()}
          onOpenPullRequests={vi.fn()}
          onOpenSchedules={vi.fn()}
          onNewChat={vi.fn()}
          onThreadMenu={vi.fn()}
          onBotMenu={vi.fn()}
        />
        <ThreadContextMenu
          threadTitle="Auth migration"
          threadState="active"
          unread
          position={{ x: 40, y: 40 }}
          onMarkRead={vi.fn()}
          onRename={vi.fn()}
          onFold={vi.fn()}
          onArchive={vi.fn()}
          onDelete={vi.fn()}
          onClose={vi.fn()}
        />
      </>,
    );
    expect(screen.getByRole("menu", { name: "Auth migration" })).toBeVisible();
    await expectNoSeriousA11yViolations(container);

    const bot = render(
      <BotContextMenu
        bot={pinned[1]}
        unreadCount={3}
        position={{ x: 40, y: 40 }}
        onTogglePin={vi.fn()}
        onMarkRead={vi.fn()}
        onReplace={vi.fn()}
        onEdit={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("menuitem", {
        name: "Mark all bot threads as read (3)",
      }),
    ).toBeInTheDocument();
    await expectNoSeriousA11yViolations(bot.container);
  });

  it("rename, delete-confirm and replace-bot dialogs have no critical or serious violations", async () => {
    const rename = render(
      <RenameThreadModal
        title="Auth migration"
        error="The host refused that name."
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("dialog", { name: "Rename thread" }),
    ).toBeInTheDocument();
    await expectNoSeriousA11yViolations(rename.container);
    rename.unmount();

    const confirm = render(
      <ConfirmDeleteDialog
        title="Auth migration"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("alertdialog", { name: "Delete thread?" }),
    ).toHaveAccessibleDescription(/Auth migration/);
    await expectNoSeriousA11yViolations(confirm.container);
    confirm.unmount();

    const pinned = BOTS.map((bot, index) =>
      bot.isChief ? bot : { ...bot, pinnedOrder: index - 1 },
    );
    const replace = render(
      <ReplacePinnedBotModal
        bot={pinned[1]}
        bots={[
          ...pinned,
          { ...pinned[1], id: "scout", name: "Scout", pinnedOrder: null },
        ]}
        onReplace={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: /Scout — Not pinned/ }),
    ).toBeInTheDocument();
    await expectNoSeriousA11yViolations(replace.container);
  });

  it("expanded side-rail thread filters, folderless rows, and multi-harness views have no critical or serious violations", async () => {
    const unfoldered: ThreadSummary[] = [
      {
        id: "quick-1",
        folderId: null,
        botId: "chief",
        botIds: ["chief"],
        harnessId: "claude",
        harnesses: ["claude", "agy"],
        title: "heyyy",
        state: "active",
        foldPolicy: "default",
        runState: "succeeded",
      },
    ];
    const archived: ThreadSummary[] = [
      {
        id: "arch-1",
        folderId: "jabot-app",
        botId: "code",
        botIds: ["code"],
        harnessId: "codex",
        harnesses: ["codex", "claude"],
        title: "Old spike",
        state: "archived",
        foldPolicy: "default",
        runState: "succeeded",
      },
    ];
    const sidebar = render(
      <Sidebar
        bots={BOTS}
        folders={FOLDERS}
        unfolderedThreads={unfoldered}
        archivedThreads={archived}
        harnesses={HARNESSES}
        unreadThreadIds={new Set(["quick-1"])}
        selection={{ view: "thread", threadId: "quick-1" }}
        inboxCount={1}
        openPrCount={1}
        userName="Jabree Flor"
        hostLine=""
        onSelectBot={vi.fn()}
        onSelectThread={vi.fn()}
        onOpenBoard={vi.fn()}
        onOpenInbox={vi.fn()}
        onOpenPullRequests={vi.fn()}
        onOpenSchedules={vi.fn()}
        onNewChat={vi.fn()}
        onThreadMenu={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Filters" }));
    await userEvent.click(screen.getByRole("button", { name: /Unread/ }));
    expect(
      screen.getByRole("region", { name: "Thread filters" }),
    ).toBeInTheDocument();
    await expectNoSeriousA11yViolations(sidebar.container);
    sidebar.unmount();

    const multiThread = render(
      <ThreadView
        thread={archived[0]}
        harnesses={HARNESSES}
        host={HOST}
        items={THREAD_ITEMS.slice(0, 3)}
        onSend={vi.fn()}
        onUnarchive={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("group", {
        name: "Participating harnesses: Codex, Claude Code",
      }),
    ).toBeInTheDocument();
    await expectNoSeriousA11yViolations(multiThread.container);
  });
});
