/**
 * The GitHub-shaped PR page: the derivations it draws from one `pr/detail`
 * answer (which review wins, what a failed check is, how big a change looks),
 * the shared pieces, and every tab and state the page can be in.
 */
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  avatarFor,
  diffBlocks,
  fileAnchor,
  formatDuration,
  groupCommits,
  groupFiles,
  prCheckRollup,
  prChecks,
  prCommentCount,
  prParticipants,
  prReviewers,
  summarizeChecks,
  timeAgo,
} from "../views/prDetails";
import {
  Avatar,
  CheckGlyph,
  LabelPill,
  PrTabs,
  StatePill,
} from "../views/prParts";
import { PrWorkspaceView } from "../views/PrWorkspaceView";
import { PullRequestsView } from "../views/PullRequestsView";
import type { HostClient } from "../host";
import type { PrWorkspace } from "../host/prWorkspace";
import type { PullRequest } from "../components/types";
import {
  workspaceFixture,
  workspacePr,
} from "../../tests/support/pr-workspace-fixture";

const NOW = new Date("2026-09-10T12:00:00Z");
const ago = (seconds: number) =>
  new Date(NOW.getTime() - seconds * 1000).toISOString();

/** The fixture as GitHub's full REST answer would carry it. */
const rich: PrWorkspace = {
  ...workspaceFixture,
  pr: {
    ...workspaceFixture.pr,
    created_at: "2026-09-04T17:00:00Z",
    updated_at: "2026-09-04T18:20:00Z",
    commits: 2,
    labels: [
      { name: "enhancement", color: "a2eeef" },
      { name: "odd", color: "not-hex" },
    ],
    assignees: [{ login: "alex" }, { login: "jo" }],
    requested_teams: [{ name: "core" }],
  },
  reviews: [
    {
      id: 7,
      user: { login: "riley" },
      body: "",
      state: "CHANGES_REQUESTED",
      submitted_at: "2026-09-04T18:06:00Z",
      html_url: "https://github.com/acme/workspace/pull/42#review-7",
    },
    {
      id: 8,
      user: { login: "riley" },
      body: "Fixed now, thanks.",
      state: "APPROVED",
      submitted_at: "2026-09-04T18:08:00Z",
      html_url: "https://github.com/acme/workspace/pull/42#review-8",
    },
    {
      id: 9,
      user: { login: "riley" },
      body: "nit: typo",
      state: "COMMENTED",
      submitted_at: "2026-09-04T18:09:00Z",
      html_url: "https://github.com/acme/workspace/pull/42#review-9",
    },
    {
      id: 10,
      user: { login: "alex" },
      body: "Self note",
      state: "COMMENTED",
      submitted_at: "2026-09-04T18:10:00Z",
      html_url: "https://github.com/acme/workspace/pull/42#review-10",
    },
  ],
  inline: [
    {
      id: 11,
      user: { login: "sam" },
      body: "Should this default to off?",
      created_at: "2026-09-04T18:11:00Z",
      path: "src/preferences.ts",
      line: 5,
      html_url: "https://github.com/acme/workspace/pull/42#discussion-11",
    },
  ],
  commits: [
    {
      sha: "aaa1111111",
      html_url: "https://github.com/acme/workspace/commit/aaa",
      commit: {
        message: "First step\n\nWith a body",
        author: { name: "Alex Morgan", date: "2026-09-03T10:00:00Z" },
      },
      author: { login: "alex" },
    },
    {
      sha: "abc123456789",
      html_url: "https://github.com/acme/workspace/commit/abc",
      commit: {
        message: "Add workspace notification preferences",
        author: { name: "Alex Morgan", date: "2026-09-04T10:00:00Z" },
      },
      author: null,
    },
  ],
  checks: {
    total_count: 120,
    check_runs: [
      {
        id: 1,
        name: "Tests",
        status: "completed",
        conclusion: "success",
        html_url: "https://ci.example/1",
        started_at: "2026-09-04T18:00:00Z",
        completed_at: "2026-09-04T18:03:12Z",
        app: { name: "GitHub Actions" },
      },
      {
        id: 2,
        name: "Lint",
        status: "completed",
        conclusion: "failure",
        html_url: "https://ci.example/2",
      },
      {
        id: 3,
        name: "Deploy preview",
        status: "in_progress",
        conclusion: null,
        html_url: "https://ci.example/3",
      },
    ],
  },
  statuses: {
    state: "success",
    total_count: 1,
    statuses: [
      {
        id: 4,
        context: "ci/legacy",
        state: "success",
        target_url: null,
        description: "Build OK",
      },
    ],
  },
};

function mount(
  data: PrWorkspace = rich,
  pr: PullRequest = { ...workspacePr, threadId: "t1", threadTitle: "Notify" },
) {
  const client = {
    pullRequestDetail: vi.fn().mockResolvedValue(data),
    pullRequestAction: vi.fn().mockResolvedValue({}),
  };
  const onOpenThread = vi.fn();
  const onBack = vi.fn();
  const view = render(
    <PrWorkspaceView
      pr={pr}
      client={client as unknown as HostClient}
      onBack={onBack}
      onOpenThread={onOpenThread}
    />,
  );
  return { client, onOpenThread, onBack, ...view };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PR derivations", () => {
  it("folds check runs and statuses into one list, worst first", () => {
    const checks = prChecks(rich);
    expect(checks.map((check) => [check.name, check.tone])).toEqual([
      ["Lint", "failing"],
      ["Deploy preview", "pending"],
      ["ci/legacy", "passing"],
      ["Tests", "passing"],
    ]);
    expect(checks.find((c) => c.name === "Tests")?.durationMs).toBe(192_000);
    expect(checks.find((c) => c.name === "ci/legacy")?.detail).toBe("Build OK");
  });

  it("reads every conclusion GitHub can send", () => {
    const run = (status: string, conclusion: string | null) =>
      prChecks({
        ...rich,
        statuses: null,
        checks: {
          total_count: 1,
          check_runs: [{ id: 1, name: "x", status, conclusion, html_url: "" }],
        },
      })[0].tone;
    expect(run("completed", "skipped")).toBe("skipped");
    expect(run("completed", "neutral")).toBe("skipped");
    expect(run("completed", "timed_out")).toBe("failing");
    expect(run("completed", null)).toBe("pending");
    expect(run("queued", null)).toBe("pending");
    const status = (state: string) =>
      prChecks({
        ...rich,
        checks: null,
        statuses: {
          state,
          total_count: 1,
          statuses: [{ id: 1, context: "s", state, target_url: null }],
        },
      })[0].tone;
    expect(status("pending")).toBe("pending");
    expect(status("error")).toBe("failing");
  });

  it("phrases the rollup the way GitHub does", () => {
    expect(summarizeChecks([]).headline).toBe("No checks reported");
    expect(summarizeChecks(prChecks(rich))).toMatchObject({
      tone: "failing",
      headline: "1 check failed",
      detail: "1 failing, 1 in progress, 2 successful",
    });
    const pass = prChecks(rich).filter((c) => c.tone === "passing");
    expect(summarizeChecks(pass).headline).toBe("All checks have passed");
    const pending = prChecks(rich).filter((c) => c.tone !== "failing");
    expect(summarizeChecks(pending).headline).toBe(
      "Some checks haven’t completed yet",
    );
    const fail = prChecks(rich).filter((c) => c.tone === "failing");
    expect(summarizeChecks([...fail, ...fail]).headline).toBe(
      "2 checks failed",
    );
    const skipped = [{ ...pass[0], tone: "skipped" as const }];
    expect(summarizeChecks(skipped)).toMatchObject({
      tone: "skipped",
      headline: "All checks were skipped",
    });
  });

  it("keeps a verdict over a later comment, and re-requested means pending", () => {
    expect(prReviewers(rich)).toEqual([
      { key: "riley", login: "riley", avatarUrl: undefined, state: "approved" },
      { key: "sam", login: "sam", avatarUrl: undefined, state: "pending" },
    ]);
    const words = (state: string) =>
      prReviewers({
        ...rich,
        pr: { ...rich.pr, requested_reviewers: [] },
        reviews: [{ ...rich.reviews[0], state }],
      })[0].state;
    expect(words("DISMISSED")).toBe("dismissed");
    expect(words("PENDING")).toBe("pending");
    expect(words("COMMENTED")).toBe("commented");
  });

  it("names everybody once, author first, and counts what they wrote", () => {
    expect(prParticipants(rich).map((p) => p.login)).toEqual([
      "alex",
      "sam",
      "riley",
      "jo",
    ]);
    // One issue comment, one line comment, three reviews with a body.
    expect(prCommentCount(rich)).toBe(5);
  });

  it("formats durations and relative times", () => {
    expect(formatDuration(null)).toBe("");
    expect(formatDuration(45_000)).toBe("45s");
    expect(formatDuration(180_000)).toBe("3m");
    expect(formatDuration(192_000)).toBe("3m 12s");
    expect(formatDuration(3_600_000)).toBe("1h");
    expect(formatDuration(3_840_000)).toBe("1h 4m");

    expect(timeAgo(undefined, NOW)).toBe("");
    expect(timeAgo("nope", NOW)).toBe("");
    expect(timeAgo(ago(10), NOW)).toBe("just now");
    expect(timeAgo(ago(60), NOW)).toBe("1 minute ago");
    expect(timeAgo(ago(600), NOW)).toBe("10 minutes ago");
    expect(timeAgo(ago(3600), NOW)).toBe("1 hour ago");
    expect(timeAgo(ago(5 * 3600), NOW)).toBe("5 hours ago");
    expect(timeAgo(ago(30 * 3600), NOW)).toBe("yesterday");
    expect(timeAgo(ago(3 * 86400), NOW)).toBe("3 days ago");
    expect(timeAgo(ago(9 * 86400), NOW)).toBe("last week");
    expect(timeAgo(ago(21 * 86400), NOW)).toBe("3 weeks ago");
    expect(timeAgo(ago(40 * 86400), NOW)).toBe("last month");
    expect(timeAgo(ago(100 * 86400), NOW)).toBe("3 months ago");
    expect(timeAgo(ago(400 * 86400), NOW)).toBe("last year");
    expect(timeAgo(ago(800 * 86400), NOW)).toBe("2 years ago");
  });

  it("paints GitHub's five diffstat squares in proportion", () => {
    expect(diffBlocks(0, 0)).toEqual(["none", "none", "none", "none", "none"]);
    expect(diffBlocks(2, 0)).toEqual(["add", "add", "none", "none", "none"]);
    expect(diffBlocks(100, 0)).toEqual(["add", "add", "add", "add", "add"]);
    expect(diffBlocks(0, 100)).toEqual(["del", "del", "del", "del", "del"]);
    // Any deletion keeps one red square; any addition keeps one green.
    expect(diffBlocks(1000, 1)).toEqual(["add", "add", "add", "add", "del"]);
    expect(diffBlocks(1, 1000)).toEqual(["add", "del", "del", "del", "del"]);
  });

  it("groups files by folder and commits by day", () => {
    expect(
      groupFiles([
        { ...rich.files[0], filename: "README.md" },
        ...rich.files,
      ]).map((group) => [group.dir, group.files.length]),
    ).toEqual([
      ["", 1],
      ["src", 2],
    ]);
    expect(fileAnchor("src/a b.ts")).toBe("pr-file-src-2f-a-20-b-2e-ts");
    const groups = groupCommits([
      ...rich.commits,
      { ...rich.commits[1], sha: "x" },
      {
        ...rich.commits[1],
        sha: "y",
        commit: { message: "m", author: { name: "n" } },
      },
    ]);
    expect(groups.map((group) => group.commits.length)).toEqual([1, 2, 1]);
    expect(groups[2].day).toBe("Undated");
  });

  it("asks GitHub for an avatar at the size drawn", () => {
    expect(avatarFor("octo cat", 40)).toBe(
      "https://github.com/octo%20cat.png?size=40",
    );
    expect(avatarFor("x", 20, "https://avatars.example/u/1?v=4")).toBe(
      "https://avatars.example/u/1?v=4&s=20",
    );
    expect(avatarFor("x", 20, "https://avatars.example/u/1")).toBe(
      "https://avatars.example/u/1?s=20",
    );
  });
});

describe("shared PR pieces", () => {
  it("falls back to an initial when the avatar cannot load", () => {
    render(<Avatar login="riley" label />);
    fireEvent.error(screen.getByRole("img", { name: "riley" }));
    expect(screen.getByRole("img", { name: "riley" })).toHaveTextContent("R");
  });

  it("draws a decorative avatar and fallback without a name", () => {
    const { container } = render(<Avatar login="quinn" />);
    const img = container.querySelector("img")!;
    expect(img).toHaveAttribute("alt", "");
    fireEvent.error(img);
    expect(container.querySelector(".fallback")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("colours a label only from a real hex", () => {
    render(
      <>
        <LabelPill name="good" color="a2eeef" />
        <LabelPill name="bad" color="javascript:" />
      </>,
    );
    expect(screen.getByText("good").getAttribute("style")).toContain("#a2eeef");
    expect(screen.getByText("bad").getAttribute("style")).toBeNull();
  });

  it("names a check glyph when asked to, and hides it otherwise", () => {
    const { container } = render(
      <>
        <CheckGlyph tone="skipped" label="Skipped" />
        <CheckGlyph tone="none" />
      </>,
    );
    expect(screen.getByRole("img", { name: "Skipped" })).toBeInTheDocument();
    expect(container.querySelector(".none")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("labels each state pill", () => {
    render(
      <>
        <StatePill status="open" />
        <StatePill status="draft" />
        <StatePill status="merged" />
        <StatePill status="closed" />
      </>,
    );
    for (const word of ["Open", "Draft", "Merged", "Closed"])
      expect(screen.getByText(word)).toBeInTheDocument();
  });

  it("ignores keys that are not the tablist's", () => {
    const onChange = vi.fn();
    render(
      <PrTabs
        label="t"
        panelId="p"
        value="a"
        onChange={onChange}
        tabs={[
          { id: "a", label: "A" },
          { id: "b", label: "B", count: 2 },
        ]}
      />,
    );
    fireEvent.keyDown(screen.getByRole("tab", { name: "A" }), { key: "x" });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("tab", { name: "A" }), {
      key: "End",
    });
    expect(onChange).toHaveBeenCalledWith("b");
  });
});

describe("the PR page", () => {
  it("leads with the header GitHub draws", async () => {
    mount();
    expect(
      await screen.findByText(/wants to merge 2 commits into/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Open", { selector: ".pr-state-pill" }),
    ).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Overview 5/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Commits 2/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Checks 4/ })).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: /Files changed 2/ }),
    ).toBeInTheDocument();
  });

  it("tells the timeline: verdicts, review bodies, line comments", async () => {
    mount();
    expect(
      await screen.findByText("approved these changes"),
    ).toBeInTheDocument();
    expect(screen.getByText("requested changes")).toBeInTheDocument();
    expect(screen.getByText("Fixed now, thanks.")).toBeInTheDocument();
    expect(screen.getByText("src/preferences.ts:5")).toBeInTheDocument();
    expect(screen.getByText("commented on a line")).toBeInTheDocument();
    // The author's own comments wear the badge.
    expect(screen.getAllByText("Author").length).toBeGreaterThan(1);
  });

  it("fills the sidebar", async () => {
    const { onOpenThread } = mount();
    const aside = await screen.findByRole("complementary", {
      name: "Pull request details",
    });
    const side = within(aside);
    expect(side.getByRole("img", { name: "Approved" })).toBeInTheDocument();
    expect(
      side.getByRole("img", { name: "Awaiting review" }),
    ).toBeInTheDocument();
    expect(side.getByText("Team: core")).toBeInTheDocument();
    expect(side.getByText("jo")).toBeInTheDocument();
    expect(side.getByText("enhancement")).toBeInTheDocument();
    expect(side.getByText("1 check failed")).toBeInTheDocument();
    expect(side.getByText("4 participants")).toBeInTheDocument();

    await userEvent.click(
      side.getByRole("button", { name: /Open coding session/ }),
    );
    expect(onOpenThread).toHaveBeenCalledWith("t1");

    await userEvent.click(side.getByRole("button", { name: /1 check failed/ }));
    expect(screen.getByRole("tab", { name: /Checks/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("lists commits under their day", async () => {
    mount();
    await userEvent.click(await screen.findByRole("tab", { name: /Commits/ }));
    expect(screen.getAllByText(/^Commits on /)).toHaveLength(2);
    expect(screen.getByText("First step")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Commit abc1234 on GitHub" }),
    ).toHaveAttribute("href", "https://github.com/acme/workspace/commit/abc");
    expect(screen.getByText("Alex Morgan")).toBeInTheDocument();
  });

  it("lists checks worst first, with times and links", async () => {
    mount();
    await userEvent.click(await screen.findByRole("tab", { name: /Checks/ }));
    const items = screen.getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Lint");
    expect(screen.getByText("3m 12s")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Details for Tests" }),
    ).toHaveAttribute("href", "https://ci.example/1");
    expect(
      screen.getByText(/Showing the first 100 checks/),
    ).toBeInTheDocument();
  });

  it("jumps from the file tree to a diff, and filters both", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    mount();
    await userEvent.click(
      await screen.findByRole("tab", { name: /Files changed/ }),
    );
    const tree = screen.getByRole("navigation", { name: "Changed files" });
    await userEvent.click(within(tree).getByText("preferences.ts"));
    expect(scroll).toHaveBeenCalled();
    expect(screen.getAllByLabelText("modified")).toHaveLength(2);

    await userEvent.type(screen.getByLabelText("Filter files"), "notif");
    expect(within(tree).queryByText("preferences.ts")).toBeNull();
    expect(within(tree).getByText("notifications.ts")).toBeInTheDocument();
  });

  it("copies the branch, and says it when the clipboard refuses", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    mount();
    await screen.findByText(/wants to merge/);
    await userEvent.click(screen.getByRole("button", { name: "Copy branch" }));
    expect(writeText).toHaveBeenCalledWith("feat/notifications");
    expect(screen.getByRole("button", { name: /Copied/ })).toBeInTheDocument();

    writeText.mockRejectedValueOnce(new Error("denied"));
    await userEvent.click(
      screen.getByRole("button", {
        name: "Copy branch name feat/notifications",
      }),
    );
    expect(
      await screen.findByText("Branch: feat/notifications"),
    ).toBeInTheDocument();
  });

  it("opens the linked session from the chrome", async () => {
    const { onOpenThread } = mount();
    await userEvent.click(screen.getByRole("button", { name: "Open session" }));
    expect(onOpenThread).toHaveBeenCalledWith("t1");
  });

  it("draws a merged PR's banner instead of merge controls", async () => {
    mount({
      ...rich,
      pr: {
        ...rich.pr,
        state: "closed",
        merged: true,
        merged_by: { login: "sam" },
        merge_commit_sha: "deadbeef00",
        merged_at: "2026-09-05T00:00:00Z",
      },
    });
    expect(await screen.findByRole("heading", { name: "Merged" })).toBeTruthy();
    expect(screen.getByText("deadbee")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Merge pull request…" }),
    ).toBeNull();
    expect(screen.getByText(/merged 2 commits into/)).toBeInTheDocument();
  });

  it("offers to reopen a closed PR", async () => {
    const { client } = mount({ ...rich, pr: { ...rich.pr, state: "closed" } });
    await userEvent.click(
      await screen.findByRole("button", { name: "Reopen pull request" }),
    );
    expect(client.pullRequestAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: "reopen" }),
    );
    expect(await screen.findByText("Pull request reopened.")).toBeTruthy();
  });

  it.each([
    [{ draft: true }, "This pull request is still a work in progress"],
    [{ mergeable: false }, "This branch has conflicts that must be resolved"],
    [
      { mergeable_state: "behind" },
      "This branch is out-of-date with the base branch",
    ],
    [{ mergeable_state: "blocked" }, "Merging is blocked"],
    [{ mergeable: null }, "Checking mergeability…"],
  ])("explains why a PR cannot merge (%o)", async (over, line) => {
    mount({ ...rich, pr: { ...rich.pr, ...over } });
    expect(await screen.findByText(line)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Merge pull request…" }),
    ).toBeDisabled();
  });

  it("closes only after confirming", async () => {
    const { client } = mount();
    await userEvent.click(
      await screen.findByRole("button", { name: "Close pull request…" }),
    );
    expect(
      screen.getByText("Close this pull request without merging?"),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(client.pullRequestAction).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: "Close pull request…" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Confirm close" }),
    );
    expect(client.pullRequestAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: "close" }),
    );
  });

  it("requests reviewers and edits the description", async () => {
    const { client } = mount();
    await userEvent.type(
      await screen.findByLabelText("Request reviewers"),
      "@kai, lee",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Request review" }),
    );
    expect(client.pullRequestAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "reviewers",
        reviewers: ["kai", "lee"],
      }),
    );

    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await userEvent.clear(screen.getByLabelText("Title"));
    await userEvent.type(screen.getByLabelText("Title"), "New title");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(client.pullRequestAction).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "edit", title: "New title" }),
    );
    await waitFor(() => expect(screen.queryByLabelText("Title")).toBeNull());
  });

  it("converts to draft and back", async () => {
    const { client } = mount();
    await userEvent.click(
      await screen.findByRole("button", { name: "Convert to draft" }),
    );
    expect(client.pullRequestAction).toHaveBeenCalledWith(
      expect.objectContaining({ action: "draft" }),
    );
  });

  it("says so when there is nothing to show in a tab", async () => {
    mount({
      ...workspaceFixture,
      comments: [],
      commits: [],
      files: [],
      checks: null,
      statuses: null,
      checksError: "Resource not accessible",
      pr: { ...workspaceFixture.pr, changed_files: 0 },
    });
    expect(await screen.findByText("No comments yet.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: /Commits/ }));
    expect(screen.getByText("No commits.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: /Checks/ }));
    // A failed read is not "nothing ran": the rollup says it could not see.
    expect(screen.queryByText("No checks reported")).toBeNull();
    expect(
      screen.getAllByText("Checks could not be fully loaded").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByText(/Some checks could not be loaded: Resource/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: /Files changed/ }));
    expect(
      screen.getByText("No files changed in this pull request."),
    ).toBeInTheDocument();
  });

  it("asks for a host when there is none", () => {
    render(
      <PrWorkspaceView
        pr={workspacePr}
        client={null}
        onBack={vi.fn()}
        onOpenThread={vi.fn()}
      />,
    );
    expect(screen.getByText(/Connect to the desktop host/)).toBeInTheDocument();
    expect(screen.getByText("Merging into")).toBeInTheDocument();
  });

  it("goes back without claiming a change", async () => {
    const { onBack } = mount();
    await act(async () => {});
    await userEvent.click(
      screen.getByRole("button", { name: "Pull requests" }),
    );
    expect(onBack).toHaveBeenCalledWith(false);
  });
});

/*
 * Regressions from the Codex review of #320. Each block is one finding: the
 * input that broke, and what the page must do with it instead.
 */
describe("a deleted GitHub account (user: null)", () => {
  /** GitHub answers `user: null` for a review or comment whose author was
      deleted, and for a pull request opened by one. */
  const ghostly: PrWorkspace = {
    ...rich,
    pr: { ...rich.pr, user: null },
    comments: [{ ...rich.comments[0], id: 21, user: null, body: "Gone now" }],
    reviews: [
      ...rich.reviews,
      {
        id: 22,
        user: null,
        body: "Ship it",
        state: "APPROVED",
        submitted_at: "2026-09-04T18:12:00Z",
        html_url: "https://github.com/acme/workspace/pull/42#review-22",
      },
      {
        id: 23,
        user: null,
        body: "",
        state: "CHANGES_REQUESTED",
        submitted_at: "2026-09-04T18:13:00Z",
        html_url: "https://github.com/acme/workspace/pull/42#review-23",
      },
    ],
    inline: [{ ...rich.inline[0], user: undefined }],
  };

  it("folds reviewers without throwing, one ghost line per review", () => {
    const reviewers = prReviewers(ghostly);
    // The PR author is a ghost too, so alex's own review now counts — and two
    // ghosts are never assumed to be the same person.
    expect(reviewers.map((r) => [r.login, r.state])).toEqual([
      ["riley", "approved"],
      ["alex", "commented"],
      ["ghost", "approved"],
      ["ghost", "changes_requested"],
      ["sam", "pending"],
    ]);
    expect(new Set(reviewers.map((r) => r.key)).size).toBe(reviewers.length);
  });

  it("names a ghost once among the participants", () => {
    // The author, the comment, a review and the line comment are all ghosts
    // — one entry, not four, and no crash on the `undefined` one.
    expect(prParticipants(ghostly).map((p) => p.login)).toEqual([
      "ghost",
      "riley",
      "alex",
      "jo",
    ]);
    // A ghost's words still count: one comment, one line comment, and four
    // reviews with a body.
    expect(prCommentCount(ghostly)).toBe(6);
  });

  it("draws the header, timeline and sidebar with ghost in place", async () => {
    mount(ghostly);
    expect(
      await screen.findByText(/wants to merge 2 commits into/),
    ).toBeInTheDocument();
    expect(screen.getByText("Gone now")).toBeInTheDocument();
    expect(screen.getByText("Ship it")).toBeInTheDocument();
    expect(screen.getAllByText("ghost").length).toBeGreaterThan(3);
    // A ghost comment is not the (ghost) author's: nobody can tell.
    const gone = screen.getByText("Gone now").closest(".pr-comment")!;
    expect(within(gone as HTMLElement).queryByText("Author")).toBeNull();
    const aside = screen.getByRole("complementary", {
      name: "Pull request details",
    });
    expect(
      within(aside).getAllByRole("img", { name: "Approved" }).length,
    ).toBeGreaterThan(1);
  });
});

describe("a check rollup that could not see every check", () => {
  /** Codex's repro: check-runs refused, one green commit status left. */
  const refused: PrWorkspace = {
    ...workspaceFixture,
    checks: null,
    statuses: {
      state: "success",
      total_count: 1,
      statuses: [
        {
          id: 4,
          context: "ci/legacy",
          state: "success",
          target_url: null,
          description: "Build OK",
        },
      ],
    },
    checksError: "GitHub API 403: Resource not accessible by integration",
  };
  const green = prChecks(rich).filter((c) => c.tone === "passing");

  it("never says passed when an endpoint failed", () => {
    const { summary } = prCheckRollup(refused);
    expect(summary).toMatchObject({
      tone: "pending",
      partial: true,
      headline: "Checks could not be fully loaded",
      detail: "1 successful. Some checks could not be loaded.",
    });
    expect(summary.headline).not.toMatch(/passed/);
  });

  it("never says passed when GitHub truncated the list", () => {
    const summary = summarizeChecks(green, { truncated: true });
    expect(summary).toMatchObject({
      tone: "pending",
      partial: true,
      headline: "Not all checks are shown",
      partialReason: "GitHub returned only the first page of checks.",
    });
    // total_count 120 against three runs is a truncated answer.
    expect(
      prCheckRollup({
        ...rich,
        checks: {
          ...rich.checks!,
          check_runs: rich.checks!.check_runs.slice(0, 1),
        },
      }).summary.partial,
    ).toBe(true);
    // Statuses can be truncated too.
    expect(
      prCheckRollup({
        ...workspaceFixture,
        statuses: { state: "success", statuses: [], total_count: 3 },
      }).summary.headline,
    ).toBe("Not all checks are shown");
  });

  it("still reports a failure it saw, and marks the rest as partial", () => {
    expect(summarizeChecks(prChecks(rich), { error: "boom" })).toMatchObject({
      tone: "failing",
      headline: "1 check failed",
      partial: true,
      detail:
        "1 failing, 1 in progress, 2 successful. Some checks could not be loaded.",
    });
  });

  it("does not call a failed read 'No checks reported'", () => {
    expect(prCheckRollup({ ...refused, statuses: null }).summary).toMatchObject(
      {
        tone: "pending",
        headline: "Checks could not be fully loaded",
        detail: "Some checks could not be loaded.",
      },
    );
  });

  it("leaves a complete green answer green", () => {
    expect(prCheckRollup(workspaceFixture).summary).toMatchObject({
      tone: "passing",
      partial: false,
      headline: "All checks have passed",
    });
    expect(prCheckRollup(workspaceFixture).summary.partialReason).toBe(
      undefined,
    );
  });

  it("marks Overview, Checks and the sidebar partial — no green beside Merge", async () => {
    mount(refused);
    const rollups = await screen.findAllByRole("button", {
      name: /Checks could not be fully loaded/,
    });
    // One in the merge box (Overview), one in the sidebar.
    expect(rollups).toHaveLength(2);
    expect(rollups.some((b) => b.closest(".pr-mergebox"))).toBe(true);
    expect(screen.queryByText("All checks have passed")).toBeNull();
    const aside = screen.getByRole("complementary", {
      name: "Pull request details",
    });
    expect(
      within(aside).getByText("Checks could not be fully loaded"),
    ).toBeInTheDocument();
    expect(
      within(aside).getByText(/Some checks could not be loaded/),
    ).toBeInTheDocument();
    // No all-green proportion bar for an answer with a hole in it.
    expect(aside.querySelector(".pr-check-bar")).toBeNull();

    await userEvent.click(screen.getByRole("tab", { name: /Checks/ }));
    expect(
      screen.getByRole("heading", { name: "Checks could not be fully loaded" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Resource not accessible/)).toBeInTheDocument();
    expect(screen.queryByText("All checks have passed")).toBeNull();
  });
});

describe("a complete check rollup", () => {
  it("still draws green, with its proportion bar", async () => {
    mount(workspaceFixture);
    const aside = await screen.findByRole("complementary", {
      name: "Pull request details",
    });
    expect(
      within(aside).getByText("All checks have passed"),
    ).toBeInTheDocument();
    expect(aside.querySelector(".pr-check-bar")).not.toBeNull();
  });
});

describe("a linked session that has been deleted", () => {
  it("offers no Open session in the chrome or the sidebar", async () => {
    const { onOpenThread } = mount(rich, {
      ...workspacePr,
      threadId: "t1",
      threadTitle: "Notify",
      sessionAvailable: false,
    });
    await screen.findByRole("complementary", { name: "Pull request details" });
    expect(screen.queryByRole("button", { name: "Open session" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Open coding session/ }),
    ).toBeNull();
    expect(screen.queryByText("Linked session")).toBeNull();
    expect(onOpenThread).not.toHaveBeenCalled();
  });
});

describe("a linked session deleted while its PR page is open", () => {
  /* Codex re-review of #320: the page drew the row captured at click time,
     so a poll that learned the session was gone left "Open session" up. */
  it("hides both session controls when the poll drops the row (signed out)", async () => {
    const client = {
      pullRequestDetail: vi.fn().mockResolvedValue(rich),
      pullRequestAction: vi.fn().mockResolvedValue({}),
    } as unknown as HostClient;
    const live: PullRequest = {
      ...workspacePr,
      threadId: "t1",
      threadTitle: "Notify",
      sessionAvailable: true,
    };
    const board = (rows: PullRequest[]) => (
      <PullRequestsView
        pullRequests={rows}
        client={client}
        onOpenThread={vi.fn()}
      />
    );
    const { rerender } = render(board([live]));
    await userEvent.click(
      screen.getByRole("button", { name: workspacePr.title }),
    );
    await screen.findByText("Linked session");

    // `pr/list` stops listing a PR whose thread was deleted.
    rerender(board([]));
    expect(screen.queryByRole("button", { name: "Open session" })).toBeNull();
    expect(screen.queryByText("Linked session")).toBeNull();
    expect(
      screen.getByRole("heading", { level: 1, name: /Add workspace activity/ }),
    ).toBeInTheDocument();
  });

  it("takes both session controls off the page and the chip off the row", async () => {
    const client = {
      pullRequestDetail: vi.fn().mockResolvedValue(rich),
      pullRequestAction: vi.fn().mockResolvedValue({}),
    } as unknown as HostClient;
    const onOpenThread = vi.fn();
    const live: PullRequest = {
      ...workspacePr,
      threadId: "t1",
      threadTitle: "Notify",
      sessionAvailable: true,
    };
    const board = (pr: PullRequest) => (
      <PullRequestsView
        pullRequests={[pr]}
        client={client}
        onOpenThread={onOpenThread}
      />
    );
    const { rerender } = render(board(live));
    await userEvent.click(
      screen.getByRole("button", { name: workspacePr.title }),
    );
    await screen.findByText("Linked session");
    expect(
      screen.getByRole("button", { name: "Open session" }),
    ).toBeInTheDocument();

    // The next poll: same PR, its session now a tombstone.
    rerender(board({ ...live, sessionAvailable: false }));
    expect(screen.queryByRole("button", { name: "Open session" })).toBeNull();
    expect(screen.queryByText("Linked session")).toBeNull();
    // Still the same page — not remounted back to the board.
    expect(
      screen.getByRole("heading", { level: 1, name: /Add workspace activity/ }),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Pull requests" }),
    );
    expect(screen.getByRole("heading", { name: "Pull requests" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Notify" })).toBeNull();
    expect(onOpenThread).not.toHaveBeenCalled();
  });
});

describe("file anchors for paths that differ only in punctuation", () => {
  const twins = ["src/a-b.ts", "src/a/b.ts", "src/a_b.ts", "src/a.b.ts"];

  it("gives every path its own id", () => {
    const ids = twins.map(fileAnchor);
    expect(new Set(ids).size).toBe(twins.length);
    expect(fileAnchor("src/a-b.ts")).toBe("pr-file-src-2f-a-2d-b-2e-ts");
    expect(fileAnchor("src/a/b.ts")).toBe("pr-file-src-2f-a-2f-b-2e-ts");
    // Non-ASCII paths stay distinct and valid as ids.
    expect(fileAnchor("docs/é.md")).not.toBe(fileAnchor("docs/e.md"));
    expect(fileAnchor("docs/😀.md")).toBe("pr-file-docs-2f--1f600--2e-md");
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
    // A diff body id can never equal some other file's section id.
    expect(twins.map((f) => `${fileAnchor(f)}-diff`)).not.toContain(
      fileAnchor("src/a-b.ts-diff"),
    );
  });

  it("links each tree entry and disclosure to its own diff", async () => {
    const scroll = vi.fn(function (this: Element) {
      return this.id;
    });
    Element.prototype.scrollIntoView = scroll;
    mount({
      ...rich,
      files: [
        { ...rich.files[0], filename: "src/a-b.ts" },
        { ...rich.files[1], filename: "src/a/b.ts" },
      ],
    });
    await userEvent.click(
      await screen.findByRole("tab", { name: /Files changed/ }),
    );
    const first = screen.getByRole("region", { name: "src/a-b.ts" });
    const second = screen.getByRole("region", { name: "src/a/b.ts" });
    expect(first.id).not.toBe(second.id);
    const toggles = [first, second].map((section) =>
      within(section)
        .getByRole("button", { expanded: true })
        .getAttribute("aria-controls"),
    );
    expect(toggles[0]).not.toBe(toggles[1]);
    for (const id of toggles)
      expect(document.getElementById(id!)).not.toBeNull();
    expect(document.getElementById(toggles[0]!)!.closest("section")).toBe(
      first,
    );
    expect(document.getElementById(toggles[1]!)!.closest("section")).toBe(
      second,
    );

    const tree = screen.getByRole("navigation", { name: "Changed files" });
    const links = within(tree).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(
      expect.arrayContaining([`#${first.id}`, `#${second.id}`]),
    );
    const toSecond = links.find(
      (link) => link.getAttribute("href") === `#${second.id}`,
    )!;
    await userEvent.click(toSecond);
    const contexts = scroll.mock.contexts;
    expect(contexts[contexts.length - 1]).toBe(second);
  });
});
