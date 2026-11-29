/**
 * The Pull Requests home, shaped like github.com/pulls: quick filters with
 * counts, a search and three narrowing dropdowns, and one dense row per PR.
 * The claims worth testing are the filing rules — a PR whose checks are still
 * running is not review-ready, a draft never claims review, a closed PR is
 * still findable — and that every row opens the PR page.
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { PullRequestsView } from "../views/PullRequestsView";
import { prefetchPrDetail, prTarget } from "../views/prDetails";
import type { HostClient } from "../host";
import type { PullRequest } from "../components/types";
import {
  workspaceFixture,
  workspacePr,
} from "../../tests/support/pr-workspace-fixture";

const NOW = new Date("2026-08-20T14:30:00Z");
const at = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();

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
    updatedAt: at(38),
    additions: 214,
    deletions: 96,
    headRef: "auth/sessions",
    baseRef: "main",
    filesChanged: 3,
    reviewState: "approved",
    author: "jabree",
    mine: true,
    threadTitle: "Auth refactor",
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
    updatedAt: at(186),
    additions: 64,
    deletions: 12,
    headRef: "nas/retry",
    baseRef: "trunk",
    reviewState: "review_required",
    summary: "2 of 3 checks done",
  },
  {
    id: "pr-19",
    threadId: "deps",
    provider: "github",
    repo: "jabot-app",
    number: 19,
    url: "https://example.invalid/19",
    title: "Bump dependencies",
    status: "draft",
    checkState: "failing",
    updatedAt: at(1500),
    additions: 302,
    deletions: 288,
  },
  {
    id: "pr-17",
    threadId: "cache",
    provider: "github",
    repo: "jabot-app",
    number: 17,
    url: "https://example.invalid/17",
    title: "Cache the harness probe",
    status: "closed",
    checkState: null,
    updatedAt: at(1700),
    additions: 40,
    deletions: 11,
  },
  {
    id: "pr-18",
    threadId: "onboarding",
    provider: "github",
    repo: "jabot-app",
    number: 18,
    url: "https://example.invalid/18",
    title: "Onboarding flow polish",
    status: "merged",
    checkState: "passing",
    updatedAt: at(1600),
    additions: 142,
    deletions: 58,
  },
];

function renderPrs(over: Partial<Parameters<typeof PullRequestsView>[0]> = {}) {
  const props = {
    pullRequests: PRS,
    now: NOW,
    onOpenThread: vi.fn(),
    onAction: vi.fn(),
    ...over,
  };
  render(<PullRequestsView {...props} />);
  return props;
}

const rowTitles = () =>
  screen
    .getAllByRole("listitem")
    .map((row) => row.querySelector(".pr-row-link")?.textContent);

async function choose(filter: string, option: string) {
  await userEvent.click(screen.getByRole("button", { name: filter }));
  await userEvent.click(screen.getByRole("option", { name: option }));
}

describe("PullRequestsView", () => {
  it("keeps refresh outside the scrolling content and preserves its action", async () => {
    const onRefresh = vi.fn();
    renderPrs({ onRefresh });

    const refresh = screen.getByRole("button", { name: "Refresh" });
    expect(refresh.closest(".pr-view-chrome")).toBeInTheDocument();
    expect(refresh.closest(".page-scroll")).not.toBeInTheDocument();
    expect(refresh.closest(".pr-toolbar")).not.toBeInTheDocument();

    await userEvent.click(refresh);
    expect(onRefresh).toHaveBeenCalledOnce();
  });

  it("counts each quick filter the way its rows are filed", () => {
    renderPrs();

    expect(screen.getByRole("tab", { name: "Open 2" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Draft 1" })).toBeInTheDocument();
    // The running PR is not review-ready, and the approved one has its verdict.
    expect(
      screen.getByRole("tab", { name: "Needs review 0" }),
    ).toBeInTheDocument();
    // Failing checks on a draft still count: it is still work in flight.
    expect(
      screen.getByRole("tab", { name: "Checks failing 1" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Closed 2" })).toBeInTheDocument();
  });

  it("keeps a PR whose checks run out of Needs review", async () => {
    renderPrs({
      pullRequests: PRS.map((pr) =>
        pr.id === "pr-23" ? { ...pr, reviewState: undefined } : pr,
      ),
    });
    await userEvent.click(screen.getByRole("tab", { name: /Needs review/ }));

    expect(rowTitles()).toEqual(["Migrate auth to sessions"]);
  });

  it("shows drafts only under Draft", async () => {
    renderPrs();

    expect(screen.queryByText("Bump dependencies")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: /Draft/ }));
    expect(screen.getByText("Bump dependencies")).toBeInTheDocument();
    expect(
      screen.queryByText("Migrate auth to sessions"),
    ).not.toBeInTheDocument();
  });

  it("draws the row's facts: repo, author, branch, review and checks", () => {
    renderPrs();

    const row = screen
      .getByRole("button", { name: "Migrate auth to sessions" })
      .closest("li")!;
    const scoped = within(row);
    expect(scoped.getByText("jabot-app #23")).toBeInTheDocument();
    expect(scoped.getByText("jabree")).toBeInTheDocument();
    expect(scoped.getByText("auth/sessions")).toBeInTheDocument();
    expect(scoped.getByText("Approved")).toBeInTheDocument();
    expect(
      scoped.getByRole("img", { name: "Checks passing" }),
    ).toBeInTheDocument();
    expect(scoped.getByRole("img", { name: "Open" })).toBeInTheDocument();
    expect(scoped.getByText("38 minutes ago")).toBeInTheDocument();

    const running = screen
      .getByRole("button", { name: "Add retry logic to NAS backup" })
      .closest("li")!;
    expect(
      within(running).getByRole("img", {
        name: "Checks running: 2 of 3 checks done",
      }),
    ).toBeInTheDocument();
    expect(within(running).getByText("Review required")).toBeInTheDocument();
  });

  it("reopens the session that opened the PR from its chip", async () => {
    const props = renderPrs();

    await userEvent.click(
      screen.getByRole("button", { name: "Auth refactor" }),
    );

    expect(props.onOpenThread).toHaveBeenCalledWith("auth");
    // The chip is its own control: it did not also open the PR page.
    expect(screen.getByRole("heading", { name: "Pull requests" })).toBeTruthy();
  });

  it("opens a PR on GitHub from the row", async () => {
    const props = renderPrs();

    await userEvent.click(
      screen.getByRole("button", { name: "Open #23 on GitHub" }),
    );

    expect(props.onAction).toHaveBeenCalledWith("pr-23", "diff");
  });

  it("shows the diff stat on every row", () => {
    renderPrs();

    expect(screen.getByText("+214")).toBeInTheDocument();
    expect(screen.getByText("−96")).toBeInTheDocument();
  });

  it("moves between filters with the arrow keys", async () => {
    renderPrs();

    screen.getByRole("tab", { name: /Open/ }).focus();
    await userEvent.keyboard("{ArrowRight}");

    expect(screen.getByRole("tab", { name: /Draft/ })).toHaveFocus();
    expect(screen.getByText("Bump dependencies")).toBeInTheDocument();

    // Left from the first tab wraps to the last rather than dead-ending.
    await userEvent.keyboard("{Home}{ArrowLeft}");
    expect(screen.getByRole("tab", { name: /Closed/ })).toHaveFocus();
    expect(screen.getByText("Onboarding flow polish")).toBeInTheDocument();
    await userEvent.keyboard("{End}");
    expect(screen.getByRole("tab", { name: /Closed/ })).toHaveFocus();
  });

  it("names the panel after the tab that is showing it", () => {
    renderPrs();

    expect(
      screen.getByRole("tabpanel", { name: "Open 2" }),
    ).toBeInTheDocument();
  });

  it("searches branch, author and #number, and clears back to the board", async () => {
    renderPrs();
    const search = screen.getByRole("searchbox", {
      name: "Search pull requests",
    });

    await userEvent.type(search, "nas/retry");
    expect(rowTitles()).toEqual(["Add retry logic to NAS backup"]);

    await userEvent.clear(search);
    await userEvent.type(search, "#23");
    expect(rowTitles()).toEqual(["Migrate auth to sessions"]);
    expect(screen.getByRole("tab", { name: "Open 1" })).toBeInTheDocument();

    await userEvent.clear(search);
    await userEvent.type(search, "nothing-like-this");
    expect(
      screen.getByText("No pull requests match these filters"),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Clear filters" }),
    );
    expect(search).toHaveValue("");
    expect(rowTitles()).toHaveLength(2);
  });

  it("narrows by author, review and repository", async () => {
    renderPrs();

    await choose("Author", "Authored by me");
    expect(rowTitles()).toEqual(["Migrate auth to sessions"]);
    await choose("Author", "Linked to sessions");
    expect(rowTitles()).toHaveLength(2);
    await choose("Author", "Everyone");

    await choose("Review", "Review required");
    expect(rowTitles()).toEqual(["Add retry logic to NAS backup"]);
    await choose("Review", "Any");

    await choose("Repository", "globnet-sync");
    expect(rowTitles()).toEqual(["Add retry logic to NAS backup"]);
  });

  it("groups by repository and sorts by size", async () => {
    renderPrs();

    await choose("Group by", "Repository");
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["globnet-sync1", "jabot-app1"]);
    await choose("Group by", "No grouping");

    await choose("Sort", "Largest change");
    expect(rowTitles()).toEqual([
      "Migrate auth to sessions",
      "Add retry logic to NAS backup",
    ]);
    await choose("Sort", "Least recently updated");
    expect(rowTitles()).toEqual([
      "Add retry logic to NAS backup",
      "Migrate auth to sessions",
    ]);
    await choose("Sort", "Most activity");
    expect(rowTitles()[0]).toBe("Migrate auth to sessions");
  });

  it("opens the PR page from the title or the row, and comes back", async () => {
    renderPrs();

    await userEvent.click(
      screen.getByRole("button", { name: "Migrate auth to sessions" }),
    );
    expect(
      screen.getByRole("heading", { level: 1, name: /Migrate auth/ }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Pull requests" }),
    );

    await userEvent.click(screen.getByText("jabot-app #23"));
    expect(
      screen.getByRole("heading", { level: 1, name: /Migrate auth/ }),
    ).toBeInTheDocument();
  });

  it("draws placeholders, not stand-in rows, until the host answers", () => {
    renderPrs({ loading: true });

    expect(
      screen.getByRole("status", { name: "Loading pull requests" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Migrate auth to sessions")).toBeNull();
    expect(screen.getByRole("tab", { name: "Open 0" })).toBeInTheDocument();
  });

  it("explains an empty tab rather than drawing nothing", async () => {
    renderPrs({ pullRequests: PRS.filter((pr) => pr.status !== "open") });

    expect(screen.getByText("No pull requests here.")).toBeInTheDocument();
    expect(
      screen.getByText("When a session opens a pull request, it lands here."),
    ).toBeInTheDocument();
  });
});

describe("PullRequestsView, closed pull requests", () => {
  it("files merged and closed PRs together under Closed", async () => {
    renderPrs();
    await userEvent.click(screen.getByRole("tab", { name: /Closed/ }));

    expect(screen.getByText("Cache the harness probe")).toBeInTheDocument();
    expect(screen.getByText("Onboarding flow polish")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Merged" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Closed" })).toBeInTheDocument();
    expect(screen.queryByText("Migrate auth to sessions")).toBeNull();
  });

  /** A closed PR is finished, so it must not inflate the count of work that
      still wants attention. */
  it("does not count a closed PR as open", () => {
    renderPrs();

    expect(screen.getByRole("tab", { name: "Open 2" })).toBeInTheDocument();
  });

  /** Closed is not draft. A draft is unfinished work you might come back to;
      a closed PR is a decision, and mixing them would misfile both. */
  it("keeps a closed PR out of Draft", async () => {
    renderPrs();
    await userEvent.click(screen.getByRole("tab", { name: /Draft/ }));

    expect(
      screen.queryByText("Cache the harness probe"),
    ).not.toBeInTheDocument();
  });
});

describe("PullRequestsView, rows filled in from the detail cache", () => {
  it("shows labels, comment count and reviewers once a PR has been read", async () => {
    const detail = {
      ...workspaceFixture,
      pr: {
        ...workspaceFixture.pr,
        labels: [{ name: "enhancement", color: "a2eeef" }],
      },
      reviews: [
        {
          id: 9,
          user: { login: "riley" },
          body: "Looks right.",
          state: "APPROVED",
          submitted_at: "2026-09-04T18:10:00Z",
          html_url: "https://github.com/acme/workspace/pull/42#review-9",
        },
      ],
    };
    const client = {
      pullRequestDetail: vi.fn().mockResolvedValue(detail),
      pullRequestAction: vi.fn(),
    } as unknown as HostClient;
    render(
      <PullRequestsView
        client={client}
        pullRequests={[{ ...workspacePr, author: undefined }]}
        onOpenThread={vi.fn()}
      />,
    );

    await act(async () => {
      prefetchPrDetail(client, prTarget(workspacePr));
    });
    await waitFor(() =>
      expect(screen.getByText("enhancement")).toBeInTheDocument(),
    );
    expect(screen.getByLabelText("2 comments")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "riley" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "sam" })).toBeInTheDocument();
    // The author comes from GitHub's answer when the list did not say.
    expect(screen.getByText("alex")).toBeInTheDocument();

    // And the search reads those facts too.
    await userEvent.type(
      screen.getByRole("searchbox", { name: "Search pull requests" }),
      "enhancement",
    );
    expect(screen.getByText(workspacePr.title)).toBeInTheDocument();
  });
});
