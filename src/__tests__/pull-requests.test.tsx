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
    // "Most activity" was scored from comment counts only cached rows have;
    // it is gone rather than ordering the board by hover history.
    await userEvent.click(screen.getByRole("button", { name: "Sort" }));
    expect(screen.queryByRole("option", { name: "Most activity" })).toBeNull();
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

    // Drawn, but not searched: only cached rows know their labels, and a
    // search that found them would miss the same label on a cold row.
    await userEvent.type(
      screen.getByRole("searchbox", { name: "Search pull requests" }),
      "enhancement",
    );
    expect(
      screen.getByText("No pull requests match these filters"),
    ).toBeInTheDocument();
  });

  it("draws a review by a deleted account without taking the board down", async () => {
    // Codex's repro: GitHub sends `user: null` for a deleted reviewer, and the
    // board reads reviewers during prefetch, before anybody opens the PR.
    const detail = {
      ...workspaceFixture,
      pr: { ...workspaceFixture.pr, user: null },
      reviews: [
        {
          id: 9,
          user: null,
          body: "Looks right.",
          state: "APPROVED",
          submitted_at: "2026-09-04T18:10:00Z",
          html_url: "https://github.com/acme/workspace/pull/42#review-9",
        },
      ],
      comments: [{ ...workspaceFixture.comments[0], user: null }],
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
      expect(screen.getByRole("img", { name: "ghost" })).toBeInTheDocument(),
    );
    expect(screen.getByRole("img", { name: "sam" })).toBeInTheDocument();
    expect(screen.getByLabelText("2 comments")).toBeInTheDocument();
    expect(screen.getByText(workspacePr.title)).toBeInTheDocument();
  });
});

/*
 * Codex review of #320, finding 3: what the board finds and the order it
 * shows must not depend on which rows were read ahead or hovered. Six open
 * PRs, so two sit beyond the four the board reads ahead on its own.
 */
describe("PullRequestsView, search and sort do not depend on the cache", () => {
  const six: PullRequest[] = Array.from({ length: 6 }, (_, i) => ({
    id: `row-${i + 1}`,
    provider: "github",
    repo: i % 2 ? "acme/api" : "acme/web",
    number: 100 + i,
    url: `https://github.com/acme/${i % 2 ? "api" : "web"}/pull/${100 + i}`,
    title: `Change number ${i + 1}`,
    status: "open",
    checkState: "passing",
    updatedAt: at(10 * (i + 1)),
    // Row 5 is by far the biggest, so "Largest change" must put it first
    // even though nobody has read it.
    additions: i === 4 ? 900 : 10 * (i + 1),
    deletions: 1,
    headRef: `feature/${i + 1}`,
    baseRef: "main",
    // Linked-only rows (no `pr/mine` author) for the second half.
    author: i < 3 ? "jabree" : undefined,
    threadId: i >= 3 ? `t-${i + 1}` : undefined,
    threadTitle:
      ["", "", "", "Ops tidy", "Infra sweep", "Docs pass"][i] || undefined,
  }));

  function detailFor(number: number) {
    const i = number - 100;
    return {
      ...workspaceFixture,
      pr: {
        ...workspaceFixture.pr,
        title: `Change number ${i + 1}`,
        user: { login: `writer${i + 1}` },
        labels: [{ name: `label-${i + 1}` }],
      },
      // The cold fifth row is the most talked-about one.
      comments: Array.from({ length: i === 4 ? 9 : 1 }, (_, n) => ({
        ...workspaceFixture.comments[0],
        id: n + 1,
      })),
    };
  }

  function mountSix() {
    const pullRequestDetail = vi.fn(async (target: { number: number }) =>
      detailFor(target.number),
    );
    const client = {
      pullRequestDetail,
      pullRequestAction: vi.fn(),
    } as unknown as HostClient;
    render(
      <PullRequestsView
        client={client}
        pullRequests={six}
        now={NOW}
        onOpenThread={vi.fn()}
      />,
    );
    return { client, pullRequestDetail };
  }

  const search = () =>
    screen.getByRole("searchbox", { name: "Search pull requests" });

  async function matches(term: string): Promise<(string | null | undefined)[]> {
    await userEvent.clear(search());
    if (term) await userEvent.type(search(), term);
    return screen.queryAllByRole("listitem").length ? rowTitles() : [];
  }

  const QUERIES = [
    "label-1", // cached on a read-ahead row
    "label-5", // only known once row 5 is read
    "writer5", // a detail-only author on a linked row
    "jabree", // a board-level author
    "infra sweep", // a board-level session name
    "#104", // a number beyond the read-ahead
    "feature/6",
  ];

  it("finds the same rows on a cold board as on a fully warm one", async () => {
    const { client, pullRequestDetail } = mountSix();
    // The board reads ahead the top four on its own.
    await waitFor(() => expect(pullRequestDetail).toHaveBeenCalledTimes(4));
    await waitFor(() =>
      expect(screen.getByText("label-4")).toBeInTheDocument(),
    );
    expect(screen.queryByText("label-5")).toBeNull();

    const cold: Record<string, (string | null | undefined)[]> = {};
    for (const q of QUERIES) cold[q] = await matches(q);
    await userEvent.clear(search());

    // Now warm the rest, as hovering them would.
    await act(async () => {
      for (const pr of six) prefetchPrDetail(client, prTarget(pr));
    });
    await waitFor(() =>
      expect(screen.getByText("label-5")).toBeInTheDocument(),
    );
    expect(pullRequestDetail).toHaveBeenCalledTimes(6);

    for (const q of QUERIES) expect(await matches(q)).toEqual(cold[q]);
    // And what those queries find is decided by list data alone.
    expect(cold["label-1"]).toEqual([]);
    expect(cold["label-5"]).toEqual([]);
    expect(cold["writer5"]).toEqual([]);
    expect(cold["jabree"]).toEqual([
      "Change number 1",
      "Change number 2",
      "Change number 3",
    ]);
    expect(cold["infra sweep"]).toEqual(["Change number 5"]);
    expect(cold["#104"]).toEqual(["Change number 5"]);
    expect(cold["feature/6"]).toEqual(["Change number 6"]);
  });

  it("sorts the same way before and after the rest are read", async () => {
    const { client, pullRequestDetail } = mountSix();
    await waitFor(() => expect(pullRequestDetail).toHaveBeenCalledTimes(4));

    await choose("Sort", "Largest change");
    const cold = rowTitles();
    expect(cold[0]).toBe("Change number 5");
    await choose("Sort", "Least recently updated");
    const coldStale = rowTitles();
    expect(coldStale[0]).toBe("Change number 6");

    await act(async () => {
      for (const pr of six) prefetchPrDetail(client, prTarget(pr));
    });
    await waitFor(() =>
      expect(screen.getByText("label-5")).toBeInTheDocument(),
    );
    expect(rowTitles()).toEqual(coldStale);
    await choose("Sort", "Largest change");
    expect(rowTitles()).toEqual(cold);

    await userEvent.click(screen.getByRole("button", { name: "Sort" }));
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["Recently updated", "Least recently updated", "Largest change"]);
  });
});
