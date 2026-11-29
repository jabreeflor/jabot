/**
 * Bell Notification Center (JAB-012): unified event aggregation, category
 * filters, clear separation between Action required / Unread / Read / Sleeping,
 * and mark-read / click-through flows.
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { InboxView } from "../views/InboxView";
import {
  buildNotificationFeed,
  scheduleNotificationId,
  summarizeNotificationFeed,
} from "../views/notifications";
import type { InboxCard, PullRequest } from "../components/types";
import type { NotifyStatusResult, ScheduleView } from "../host";

const NOW = new Date("2026-08-20T14:30:00Z");
const at = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();

const CARDS: InboxCard[] = [
  {
    id: "done-1",
    threadId: "sidebar",
    kind: "done",
    title: "Sidebar overflow fix finished",
    summary: "jabot-app · PR #22 opened",
    createdAt: at(38),
    source: { type: "code" },
    detail: {
      path: "jabot-app · started → folded → resurfaced",
      bullets: ["Rail collapses under 900px", "All 48 tests passing"],
      actions: [
        { id: "open-pr", label: "Open PR #22", primary: true },
        { id: "reopen", label: "Reopen thread" },
        { id: "archive", label: "Archive" },
      ],
    },
  },
  {
    id: "needs-1",
    threadId: "inboxm",
    kind: "needs_you",
    title: "Inbox Manager needs a call",
    summary: "Two invoices from UGREEN — archive, or flag for finance?",
    createdAt: at(63),
    source: { type: "bot", name: "Inbox Mgr", color: "b-purple" },
  },
  {
    id: "fail-1",
    threadId: "deploy",
    kind: "failed",
    title: "Staging deploy failed",
    summary: "Health check timed out after 30s",
    createdAt: at(25),
    source: { type: "code" },
  },
  {
    id: "sleep-1",
    threadId: "nas",
    kind: "folded",
    title: "Nightly NAS backup",
    summary: "globnet-sync · resurfaces on success, failure, or question.",
    createdAt: at(120),
    source: { type: "code" },
  },
];

const SCHEDULES: ScheduleView[] = [
  {
    scheduleId: "sched-1",
    botId: "chief",
    botName: "Chief",
    name: "Morning triage digest",
    cron: "0 9 * * 1-5",
    prompt: "Summarize open items.",
    enabled: true,
    catchUp: "once",
    threadId: "t-digest",
    recentFires: [
      {
        fireId: "fire-1",
        scheduleId: "sched-1",
        dueAt: at(90),
        firedAt: at(88),
        state: "delivered",
        caughtUp: false,
        skippedCount: 0,
        threadId: "t-digest",
        detail: "Delivered summary to Chief",
      },
    ],
    createdAt: at(500),
    updatedAt: at(88),
  },
];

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
    checkState: "failing",
    updatedAt: at(15),
    additions: 120,
    deletions: 40,
  },
];

function renderInbox(over: Partial<Parameters<typeof InboxView>[0]> = {}) {
  const props = {
    cards: CARDS,
    now: NOW,
    onOpenThread: vi.fn(),
    onOpenSchedules: vi.fn(),
    onOpenPullRequests: vi.fn(),
    onAction: vi.fn(),
    onMarkRead: vi.fn(),
    onMarkAllRead: vi.fn(),
    ...over,
  };
  render(<InboxView {...props} />);
  return props;
}

describe("InboxView (Bell Notification Center)", () => {
  it("groups action required, unread, and sleeping notifications distinctly", () => {
    renderInbox();

    expect(
      screen.getByRole("heading", { level: 1, name: "Notifications" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Action required notifications" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Unread updates" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Still sleeping")).toBeInTheDocument();
    expect(screen.getByText("Sleeping")).toBeInTheDocument();
    expect(
      screen.getByText("Done", { selector: ".tagpill" }),
    ).toBeInTheDocument();
  });

  it("filters by category tabs: Action required, Chats, Schedules, Pull requests, Failures", async () => {
    renderInbox({ schedules: SCHEDULES, pullRequests: PRS });

    await userEvent.click(
      screen.getByRole("tab", { name: /^Action required/ }),
    );
    expect(screen.getByText("Inbox Manager needs a call")).toBeInTheDocument();
    expect(screen.getByText(/jabot-app#23/)).toBeInTheDocument();
    expect(screen.queryByText("Nightly NAS backup")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Sidebar overflow fix finished"),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: /^Schedules/ }));
    expect(screen.getByText("Morning triage digest")).toBeInTheDocument();
    expect(
      screen.queryByText("Inbox Manager needs a call"),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: /^Pull requests/ }));
    expect(screen.getByText(/jabot-app#23/)).toBeInTheDocument();
    expect(screen.queryByText("Morning triage digest")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: /^Failures/ }));
    expect(screen.getByText("Staging deploy failed")).toBeInTheDocument();
    expect(screen.getByText(/jabot-app#23/)).toBeInTheDocument();
    expect(
      screen.queryByText("Sidebar overflow fix finished"),
    ).not.toBeInTheDocument();
  });

  it("marks individual items read and supports Mark all read", async () => {
    const props = renderInbox();

    await userEvent.click(
      screen.getByRole("button", {
        name: 'Mark "Sidebar overflow fix finished" read',
      }),
    );
    expect(props.onMarkRead).toHaveBeenCalledWith("done-1");
    expect(
      screen.getByRole("region", { name: "Read notifications" }),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Mark all read" }),
    );
    expect(props.onMarkAllRead).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("button", { name: "Mark all read" }),
    ).toBeDisabled();
  });

  it("expands a card into what actually happened", async () => {
    renderInbox();

    const summary = screen.getByRole("button", { expanded: true });
    expect(screen.getByText("All 48 tests passing")).toBeInTheDocument();

    await userEvent.click(summary);
    expect(screen.queryByText("All 48 tests passing")).not.toBeInTheDocument();
  });

  it("reopens the thread a card came from and routes PR clicks to Pull requests", async () => {
    const props = renderInbox({ pullRequests: PRS });

    await userEvent.click(
      screen.getByRole("button", { name: "Reopen thread" }),
    );
    expect(props.onOpenThread).toHaveBeenCalledWith("sidebar");

    await userEvent.click(
      screen.getByRole("button", { name: "View pull requests" }),
    );
    expect(props.onOpenPullRequests).toHaveBeenCalledTimes(1);
  });

  it("passes other card actions through by id", async () => {
    const props = renderInbox();

    await userEvent.click(screen.getByRole("button", { name: "Archive" }));

    expect(props.onAction).toHaveBeenCalledWith("done-1", "archive");
  });

  it("opens the thread when a sleeping card is clicked", async () => {
    const props = renderInbox();

    const sleeping = screen.getByText("Nightly NAS backup").closest("button");
    await userEvent.click(sleeping!);

    expect(props.onOpenThread).toHaveBeenCalledWith("nas");
  });

  it("says which bot a card came from, and not only in a tooltip", () => {
    renderInbox();

    expect(screen.getByRole("img", { name: "Inbox Mgr" })).toBeInTheDocument();
  });

  it("says when there is nothing waiting, or shows loading when empty", () => {
    const { rerender } = render(
      <InboxView
        cards={[]}
        loading
        now={NOW}
        onOpenThread={vi.fn()}
        onAction={vi.fn()}
      />,
    );
    expect(screen.getByText(/Checking notifications/)).toBeInTheDocument();

    rerender(
      <InboxView
        cards={[]}
        loading={false}
        now={NOW}
        onOpenThread={vi.fn()}
        onAction={vi.fn()}
      />,
    );
    expect(screen.getByText(/Nothing waiting/)).toBeInTheDocument();
  });

  it("stamps each card with when it arrived", () => {
    renderInbox();

    const row = screen
      .getByText("Inbox Manager needs a call")
      .closest("button");
    expect(within(row!).getByText(/^\d/)).toBeInTheDocument();
  });

  it("deduplicates a completed schedule fire instead of rendering it twice and avoids keyword misclassification", async () => {
    const cards: InboxCard[] = [
      {
        id: "ev-sched-1",
        threadId: "t-digest",
        runId: "run-sched-1",
        kind: "done",
        title: "Morning triage digest finished",
        summary: "finished",
        createdAt: at(10),
        payload: {
          source: "schedule",
          scheduleId: "sched-1",
          fireId: "fire-1",
        },
        source: { type: "bot", name: "Chief", color: "b-teal" },
      },
      {
        id: "ev-chat-copy",
        threadId: "t-chat",
        kind: "done",
        title: "Fix nightly cron digest copy in docs",
        summary: "Updated schedule wording in README",
        createdAt: at(20),
        source: { type: "code" },
      },
    ];
    const schedules: ScheduleView[] = [
      {
        ...SCHEDULES[0],
        recentFires: [
          {
            ...SCHEDULES[0].recentFires[0],
            runId: "run-sched-1",
          },
        ],
      },
    ];

    renderInbox({ cards, schedules });

    // One completed schedule fire renders ONCE, not twice.
    expect(screen.getAllByText(/Morning triage digest/)).toHaveLength(1);

    // Keyword-rich chat copy is NOT misclassified into Schedules.
    await userEvent.click(screen.getByRole("tab", { name: /^Schedules/ }));
    expect(
      screen.getByText("Morning triage digest finished"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Fix nightly cron digest copy in docs"),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: /^Chats/ }));
    expect(
      screen.getByText("Fix nightly cron digest copy in docs"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Morning triage digest finished"),
    ).not.toBeInTheDocument();
  });

  it("groups PR events by PR identity without suppressing other PRs on the same thread, and classifies checks_failed & changes_requested", async () => {
    const cards: InboxCard[] = [
      {
        id: "ev-pr-opened",
        threadId: "shared-thread",
        kind: "pr",
        title: "PR #10 opened",
        summary: "jabot-app · Historical PR",
        createdAt: at(60),
        readAt: at(55),
        payload: {
          event: "opened",
          prId: "pr-10",
          repo: "jabot-app",
          number: 10,
        },
        source: { type: "code" },
      },
      {
        id: "ev-pr-changes",
        threadId: "other-thread",
        kind: "pr",
        title: "PR #12 · changes requested",
        summary: "jabot-app · Tighten auth rules",
        createdAt: at(12),
        payload: {
          event: "changes_requested",
          prId: "pr-12",
          repo: "jabot-app",
          number: 12,
        },
        source: { type: "code" },
      },
      {
        id: "ev-pr-failed",
        threadId: "other-thread-2",
        kind: "pr",
        title: "PR #13 · checks failed",
        summary: "jabot-app · unit tests failed",
        createdAt: at(8),
        payload: {
          event: "checks_failed",
          prId: "pr-13",
          repo: "jabot-app",
          number: 13,
        },
        source: { type: "code" },
      },
    ];
    const prs: PullRequest[] = [
      {
        id: "pr-11",
        threadId: "shared-thread",
        provider: "github",
        repo: "jabot-app",
        number: 11,
        url: "https://example.invalid/11",
        title: "Second PR on the same thread",
        status: "open",
        checkState: "passing",
        reviewState: "review_required",
        updatedAt: at(5),
        additions: 10,
        deletions: 2,
      },
    ];

    const props = renderInbox({ cards, pullRequests: prs });

    // PR #11 on the same thread as historical PR #10 is NOT suppressed.
    expect(
      screen.getByText(/jabot-app#11 · Second PR on the same thread/),
    ).toBeInTheDocument();

    // Action required includes BOTH checks_failed (#13) and changes_requested (#12).
    await userEvent.click(
      screen.getByRole("tab", { name: /^Action required/ }),
    );
    expect(screen.getByText("PR #12 · changes requested")).toBeInTheDocument();
    expect(screen.getByText("PR #13 · checks failed")).toBeInTheDocument();
    expect(screen.queryByText("PR #10 opened")).not.toBeInTheDocument();

    // Failures includes checks_failed (#13) but NOT changes_requested (#12).
    await userEvent.click(screen.getByRole("tab", { name: /^Failures/ }));
    expect(screen.getByText("PR #13 · checks failed")).toBeInTheDocument();
    expect(
      screen.queryByText("PR #12 · changes requested"),
    ).not.toBeInTheDocument();

    // Clicking a PR notification targets that specific PR ID (action-required
    // pr-13 sits first, followed by unread pr-11).
    await userEvent.click(screen.getByRole("tab", { name: /^Pull requests/ }));
    const actionPrs = screen.getByRole("region", {
      name: "Action required notifications",
    });
    await userEvent.click(
      within(actionPrs).getAllByRole("button", {
        name: "View pull requests",
      })[0],
    );
    expect(props.onOpenPullRequests).toHaveBeenCalledWith("pr-13");

    const unreadPrs = screen.getByRole("region", { name: "Unread updates" });
    await userEvent.click(
      within(unreadPrs).getByRole("button", { name: "View pull requests" }),
    );
    expect(props.onOpenPullRequests).toHaveBeenCalledWith("pr-11");
  });

  it("reconciles failed mark-read writes and keeps unresolved action state independent", async () => {
    const onMarkRead = vi
      .fn<() => Promise<boolean>>()
      .mockRejectedValueOnce(new Error("write failed"))
      .mockResolvedValueOnce(true);

    renderInbox({ onMarkRead });

    // First attempt fails -> item stays unread and alert is shown.
    await userEvent.click(
      screen.getByRole("button", {
        name: 'Mark "Inbox Manager needs a call" read',
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("write failed");
    expect(
      screen.getByRole("button", {
        name: 'Mark "Inbox Manager needs a call" read',
      }),
    ).toBeInTheDocument();

    // Second attempt succeeds -> marked read, yet stays pinned in Action required!
    await userEvent.click(
      screen.getByRole("button", {
        name: 'Mark "Inbox Manager needs a call" read',
      }),
    );
    const actionSection = screen.getByRole("region", {
      name: "Action required notifications",
    });
    expect(
      within(actionSection).getByText("Inbox Manager needs a call"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: 'Mark "Inbox Manager needs a call" read',
      }),
    ).not.toBeInTheDocument();
  });

  it("refreshes schedule activity on mount while Notifications is open", () => {
    const onRefreshSchedules = vi.fn();
    renderInbox({ schedules: SCHEDULES, onRefreshSchedules });
    expect(onRefreshSchedules).toHaveBeenCalledTimes(1);
  });

  it("keeps a read running schedule fire read when its completion event arrives, while surfacing new failures or fires", () => {
    const runningSchedule: ScheduleView = {
      ...SCHEDULES[0],
      recentFires: [
        {
          ...SCHEDULES[0].recentFires[0],
          fireId: "fire-run-1",
          runId: "run-fire-1",
          state: "dispatched",
          detail: "Running morning triage",
        },
      ],
    };

    // 1. Running fire starts unread.
    const initialFeed = buildNotificationFeed({
      cards: [],
      schedules: [runningSchedule],
    });
    expect(initialFeed).toHaveLength(1);
    expect(initialFeed[0].read).toBe(false);
    expect(summarizeNotificationFeed(initialFeed).unreadTotal).toBe(1);

    // 2. User marks the running fire read via its canonical persisted fire ID.
    const readIds = new Set(initialFeed[0].readTargetIds);
    expect(readIds.has(scheduleNotificationId("sched-1", "fire-run-1"))).toBe(
      true,
    );
    const readRunningFeed = buildNotificationFeed({
      cards: [],
      schedules: [runningSchedule],
      readIds,
    });
    expect(readRunningFeed[0].read).toBe(true);
    expect(summarizeNotificationFeed(readRunningFeed).unreadTotal).toBe(0);

    // 3. Fire completes and emits an inbox_events completion card -> stays ONE
    //    row and stays read (bell stays 0, never flips back to 1).
    const completedSchedule: ScheduleView = {
      ...runningSchedule,
      recentFires: [
        {
          ...runningSchedule.recentFires[0],
          state: "delivered",
          detail: "Delivered summary to Chief",
        },
      ],
    };
    const completionCard: InboxCard = {
      id: "ev-sched-done-1",
      threadId: "t-digest",
      runId: "run-fire-1",
      kind: "done",
      title: "Morning triage digest finished",
      summary: "Delivered summary to Chief",
      createdAt: at(5),
      payload: {
        source: "schedule",
        scheduleId: "sched-1",
        fireId: "fire-run-1",
      },
      source: { type: "bot", name: "Chief", color: "b-teal" },
    };
    const completedFeed = buildNotificationFeed({
      cards: [completionCard],
      schedules: [completedSchedule],
      readIds,
    });
    expect(completedFeed).toHaveLength(1);
    expect(completedFeed[0].read).toBe(true);
    expect(summarizeNotificationFeed(completedFeed).unreadTotal).toBe(0);

    // 4. A genuinely new unread failure on the fire still surfaces as unread,
    //    and a brand-new fire on the same schedule also surfaces as unread.
    const failedCard: InboxCard = {
      id: "ev-sched-fail-1",
      threadId: "t-digest",
      runId: "run-fire-1",
      kind: "failed",
      title: "Morning triage digest failed",
      summary: "Upstream timeout",
      createdAt: at(4),
      payload: {
        source: "schedule",
        scheduleId: "sched-1",
        fireId: "fire-run-1",
      },
      source: { type: "bot", name: "Chief", color: "b-teal" },
    };
    const failedFeed = buildNotificationFeed({
      cards: [failedCard],
      schedules: [completedSchedule],
      readIds,
    });
    expect(failedFeed).toHaveLength(1);
    expect(failedFeed[0].read).toBe(false);
    expect(failedFeed[0].failure).toBe(true);
    expect(summarizeNotificationFeed(failedFeed).unreadTotal).toBe(1);

    const nextFireSchedule: ScheduleView = {
      ...completedSchedule,
      recentFires: [
        {
          ...completedSchedule.recentFires[0],
          fireId: "fire-run-2",
          runId: "run-fire-2",
          firedAt: at(1),
          state: "dispatched",
        },
        completedSchedule.recentFires[0],
      ],
    };
    const nextFireFeed = buildNotificationFeed({
      cards: [completionCard],
      schedules: [nextFireSchedule],
      readIds,
    });
    expect(nextFireFeed).toHaveLength(2);
    expect(summarizeNotificationFeed(nextFireFeed).unreadTotal).toBe(1);
  });

  it("lets current PR state override historical read checks_failed and changes_requested events while keeping them in history", async () => {
    const cards: InboxCard[] = [
      {
        id: "ev-pr-23-failed",
        threadId: "t-auth",
        kind: "pr",
        title: "PR #23 · checks failed",
        summary: "jabot-app · unit tests failed",
        createdAt: at(30),
        readAt: at(25),
        payload: {
          event: "checks_failed",
          prId: "pr-23",
          repo: "jabot-app",
          number: 23,
        },
        source: { type: "code" },
      },
      {
        id: "ev-pr-24-changes",
        threadId: "t-ui",
        kind: "pr",
        title: "PR #24 · changes requested",
        summary: "jabot-app · address feedback",
        createdAt: at(20),
        readAt: at(15),
        payload: {
          event: "changes_requested",
          prId: "pr-24",
          repo: "jabot-app",
          number: 24,
        },
        source: { type: "code" },
      },
    ];
    const pullRequests: PullRequest[] = [
      {
        ...PRS[0],
        id: "pr-23",
        number: 23,
        status: "open",
        checkState: "running",
        reviewState: "review_required",
      },
      {
        ...PRS[0],
        id: "pr-24",
        number: 24,
        url: "https://example.invalid/24",
        title: "Polish sidebar spacing",
        status: "open",
        checkState: "passing",
        reviewState: "review_required",
      },
    ];

    const feed = buildNotificationFeed({ cards, pullRequests });
    expect(feed).toHaveLength(2);
    const summary = summarizeNotificationFeed(feed);
    expect(summary.actionRequiredTotal).toBe(0);
    expect(summary.unreadTotal).toBe(0);
    expect(summary.byCategory.action).toBe(0);
    expect(summary.byCategory.failures).toBe(0);
    expect(summary.byCategory.prs).toBe(2);

    const pr23 = feed.find((item) => item.prId === "pr-23")!;
    expect(pr23.failure).toBe(false);
    expect(pr23.actionRequired).toBe(false);
    expect(pr23.read).toBe(true);
    expect(pr23.categories).toEqual(["prs"]);
    expect(pr23.tag.label).toBe("Checks running");

    const pr24 = feed.find((item) => item.prId === "pr-24")!;
    expect(pr24.failure).toBe(false);
    expect(pr24.actionRequired).toBe(false);
    expect(pr24.read).toBe(true);
    expect(pr24.categories).toEqual(["prs"]);
    expect(pr24.tag.label).toBe("Needs review");

    // Passing checks & approved reviews likewise stay quiet in history.
    const greenFeed = buildNotificationFeed({
      cards,
      pullRequests: [
        { ...pullRequests[0], checkState: "passing", reviewState: "approved" },
        { ...pullRequests[1], checkState: "passing", reviewState: "approved" },
      ],
    });
    expect(summarizeNotificationFeed(greenFeed).actionRequiredTotal).toBe(0);
    expect(summarizeNotificationFeed(greenFeed).unreadTotal).toBe(0);

    // UI verification: neither event appears in Action required or Failures,
    // while both remain visible in Read history under Pull requests.
    renderInbox({ cards, pullRequests });
    expect(
      screen.queryByRole("region", { name: "Action required notifications" }),
    ).not.toBeInTheDocument();
    const readRegion = screen.getByRole("region", {
      name: "Read notifications",
    });
    expect(
      within(readRegion).getByText("PR #23 · checks failed"),
    ).toBeInTheDocument();
    expect(
      within(readRegion).getByText("PR #24 · changes requested"),
    ).toBeInTheDocument();
  });
});

describe("InboxView, notification permission", () => {
  const status = (
    over: Partial<NotifyStatusResult> = {},
  ): NotifyStatusResult => ({
    supported: true,
    authorization: "denied",
    kinds: ["needs_you"],
    ...over,
  });

  it("says so when the OS has refused banners", () => {
    renderInbox({ notify: status() });

    const note = screen.getByText(/Notifications are turned off/);
    expect(note).toBeInTheDocument();
    expect(note).toHaveTextContent(/complete either way/);
  });

  it("stays quiet where there is nothing to permit", () => {
    renderInbox({
      notify: status({ supported: false, authorization: "unsupported" }),
    });

    expect(
      screen.queryByText(/Notifications are turned off/),
    ).not.toBeInTheDocument();
  });

  it("stays quiet before anyone has been asked", () => {
    renderInbox({ notify: status({ authorization: "notDetermined" }) });

    expect(
      screen.queryByText(/Notifications are turned off/),
    ).not.toBeInTheDocument();
  });

  it("stays quiet when banners are allowed", () => {
    renderInbox({ notify: status({ authorization: "granted" }) });

    expect(
      screen.queryByText(/Notifications are turned off/),
    ).not.toBeInTheDocument();
  });

  it("stays quiet when the host never answered", () => {
    renderInbox({ notify: null });

    expect(
      screen.queryByText(/Notifications are turned off/),
    ).not.toBeInTheDocument();
  });
});
