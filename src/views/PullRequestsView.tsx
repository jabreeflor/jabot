//! Pull Requests — what the coding sessions produced, and what you have open.
//!
//! Laid out the way github.com/pulls is: quick filters with counts across the
//! top of one bordered list, a search and three narrowing dropdowns beside it,
//! and one dense row per PR with its state, where it lives, who wrote it, and
//! the four answers a reviewer scans for on the right — checks, review, talk,
//! size. Clicking a row opens the PR page (`PrWorkspaceView`) in place.
//!
//! Rows come from two places (#28). `thread_prs` joined with GitHub state is
//! the linkage half: what a session on this Mac opened, drawable with no
//! credential at all. `pr/mine` is the other half — every open pull request
//! the signed-in user wrote, wherever it lives — and it is why this view is
//! also where signing in happens. A row from the first always has a session to
//! reopen; a row from the second usually does not, and says so by simply not
//! drawing the session chip.
//!
//! Neither list call carries labels, reviewers or comment counts. Rather than
//! a detail read per row (several GitHub calls each), a row *draws* those
//! from the detail cache once its PR has been read ahead or hovered — the
//! first few rows are read ahead as soon as the board shows. Drawing is all
//! the cache is used for: search, the filters and every sort read only what
//! the list calls returned for every row, so what the board finds and the
//! order it shows never depend on which rows happened to be read ahead.
//!
//! Signed out, the board is exactly what it was, and the strip above it says
//! what signing in would add rather than blocking the view behind a login.

import { PrWorkspaceView } from "./PrWorkspaceView";
import { openableThread, resolvePullRequest } from "./pulls";
import {
  accountOf,
  peekPrDetail,
  prCommentCount,
  prefetchPrDetail,
  prReviewers,
  prTarget,
  timeAgo,
  usePrDetailCacheVersion,
  type Reviewer,
} from "./prDetails";
import {
  Avatar,
  BranchGlyph,
  CheckGlyph,
  CommentIcon,
  DiffStat,
  ExternalIcon,
  LabelPill,
  PrDraftIcon,
  PrMergedIcon,
  PrOpenIcon,
  PrStateIcon,
  PrTabs,
  RefreshIcon,
  SearchGlyph,
  SessionIcon,
  STATE_LABEL,
  type PrTabSpec,
} from "./prParts";
import type { HostClient } from "../host";
import {
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";

import { Select, type SelectOption } from "../components/Select";
import { tabButtonId } from "../components/Tabs";
import type { GithubStatusResult, PrUnavailable } from "../host";
import type { PrWorkspace } from "../host/prWorkspace";
import type { PullRequest } from "../components/types";

type QuickTab = "open" | "draft" | "review" | "failing" | "closed";
type AuthorFilter = "all" | "mine" | "linked";
type ReviewFilter =
  "any" | "approved" | "changes_requested" | "review_required";
type SortKey = "updated" | "stale" | "size";
type Grouping = "none" | "repo";

/**
 * How many rows from the top of the board to read ahead when it shows, so the
 * one somebody is most likely to open is already on screen when they click —
 * and so those rows can show their labels and reviewers. Small on purpose:
 * each read is several GitHub API calls.
 */
export const PREFETCH_TOP_ROWS = 4;

const AUTHOR_OPTIONS = [
  { value: "all", label: "Everyone" },
  { value: "mine", label: "Authored by me" },
  { value: "linked", label: "Linked to sessions" },
] as const satisfies readonly SelectOption[];

const REVIEW_OPTIONS = [
  { value: "any", label: "Any" },
  { value: "approved", label: "Approved" },
  { value: "changes_requested", label: "Changes requested" },
  { value: "review_required", label: "Review required" },
] as const satisfies readonly SelectOption[];

const SORT_OPTIONS = [
  { value: "updated", label: "Recently updated" },
  { value: "stale", label: "Least recently updated" },
  { value: "size", label: "Largest change" },
] as const satisfies readonly SelectOption[];

const GROUP_OPTIONS = [
  { value: "none", label: "No grouping" },
  { value: "repo", label: "Repository" },
] as const satisfies readonly SelectOption[];

/** Which quick filter a row belongs under. A row can sit under more than one. */
function inTab(pr: PullRequest, tab: QuickTab): boolean {
  switch (tab) {
    case "open":
      return pr.status === "open";
    case "draft":
      return pr.status === "draft";
    case "review":
      // Open, done building, and nobody has given a verdict yet.
      return (
        pr.status === "open" &&
        pr.checkState !== "running" &&
        pr.reviewState !== "approved" &&
        pr.reviewState !== "changes_requested"
      );
    case "failing":
      return (
        (pr.status === "open" || pr.status === "draft") &&
        pr.checkState === "failing"
      );
    case "closed":
      return pr.status === "merged" || pr.status === "closed";
  }
}

/** What the row knows beyond the list call, once its detail is cached. */
interface RowExtras {
  labels: { name: string; color?: string }[];
  comments: number | null;
  reviewers: Reviewer[];
  author?: string;
  authorAvatar?: string;
}

function extrasOf(data: PrWorkspace | null): RowExtras {
  if (!data)
    return { labels: [], comments: null, reviewers: [], author: undefined };
  const author = accountOf(data.pr.user);
  return {
    labels: data.pr.labels ?? [],
    comments: prCommentCount(data),
    reviewers: prReviewers(data),
    author: author.login,
    authorAvatar: author.avatarUrl,
  };
}

/**
 * What a search term is matched against: only what the list calls carry for
 * every row. Labels and a detail-only author are left out on purpose — they
 * exist only for rows whose detail happens to be cached, so matching on them
 * would make a fifth, never-hovered PR unfindable by the same term that finds
 * the first four.
 */
/** One pull request, whichever call's row it is — the board's merge key. */
function samePr(a: PullRequest, b: PullRequest): boolean {
  return (
    a.provider === b.provider && a.repo === b.repo && a.number === b.number
  );
}

export function prHaystack(pr: PullRequest): string {
  return [
    pr.title,
    `${pr.repo} #${pr.number}`,
    `#${pr.number}`,
    pr.headRef,
    pr.baseRef,
    pr.author,
    pr.threadTitle,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

export function PullRequestsView({
  pullRequests: given,
  initialPrId = null,
  onClearInitialPr,
  loading = false,
  client,
  now,
  unavailable,
  error,
  githubStatus,
  onSignIn,
  onRefresh,
  onOpenThread,
  onAction,
}: {
  client?: HostClient | null;
  pullRequests: readonly PullRequest[];
  /** Open this specific PR workspace directly (e.g. from a Board or Notification link). */
  initialPrId?: string | null;
  /** Cleared when navigating back from a deep-linked PR workspace to the list. */
  onClearInitialPr?: () => void;
  /** The host has not answered yet. Drawn as placeholder rows, not as
      "No pull requests here", which would be a claim nobody has checked. */
  loading?: boolean;
  now?: Date;
  /** Why the last poll did not reach GitHub, if it did not (#28). Drawn as a
      strip rather than as an empty board: the rows are linkage, which needs no
      credential, and they are still true when GitHub is unreachable. */
  unavailable?: PrUnavailable | null;
  error?: string | null;
  /** Whether the host can ask GitHub as anybody, and as whom (#16). `null`
      until it has answered — a preview build or a unit test — which draws no
      strip at all rather than an offer to sign in that would go nowhere. */
  githubStatus?: GithubStatusResult | null;
  /** Open the sign-in dialog. Absent means this build cannot sign in. */
  onSignIn?: () => void;
  onRefresh?: () => void;
  onOpenThread: (threadId: string) => void;
  /** Row actions by id; today `diff`, "open it on GitHub". */
  onAction?: (prId: string, actionId: string) => void;
}) {
  const [opened, setSelected] = useState<PullRequest | null>(() =>
    !loading && initialPrId
      ? (resolvePullRequest(given, { id: initialPrId }) ?? null)
      : null,
  );
  // The PR page draws the board's *current* row, not the one that was
  // clicked: a poll that learns the session was deleted must take "Open
  // session" off the page that is already open. The clicked row stands in
  // if the board stops listing it — which, for a row with a session, is the
  // host saying that session was deleted (`pr/list` drops a deleted
  // thread's PRs), so the stand-in offers no session.
  const selected = useMemo(() => {
    if (!opened) return null;
    const live = given.find((pr) => samePr(pr, opened));
    if (live) return live;
    return opened.threadId ? { ...opened, sessionAvailable: false } : opened;
  }, [opened, given]);
  // While the host has not answered, whatever rows arrived are stand-ins (a
  // preview's fixtures), not the board — so nothing is counted or drawn.
  const pullRequests = useMemo(() => (loading ? [] : given), [loading, given]);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<QuickTab>("open");
  const [repo, setRepo] = useState("all");
  const [author, setAuthor] = useState<AuthorFilter>("all");
  const [review, setReview] = useState<ReviewFilter>("any");
  const [sort, setSort] = useState<SortKey>("updated");
  const [grouping, setGrouping] = useState<Grouping>("none");
  // Rows re-read the cache whenever a detail lands in it.
  const cacheVersion = usePrDetailCacheVersion();

  const extras = useMemo(() => {
    const out = new Map<string, RowExtras>();
    for (const pr of pullRequests)
      out.set(pr.id, extrasOf(peekPrDetail(client, prTarget(pr))));
    return out;
    // `cacheVersion` is the signal that the cache under `peekPrDetail` moved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pullRequests, client, cacheVersion]);
  const extra = (pr: PullRequest) => extras.get(pr.id) ?? extrasOf(null);

  const repos = useMemo(
    () => [...new Set(pullRequests.map((pr) => pr.repo))].sort(),
    [pullRequests],
  );
  // Sync deep-link target whenever `initialPrId` changes or rows finish loading.
  useEffect(() => {
    if (!initialPrId) return;
    const target = resolvePullRequest(pullRequests, { id: initialPrId });
    if (target) setSelected(target);
  }, [initialPrId, pullRequests]);

  const repoOptions: SelectOption[] = [
    { value: "all", label: "All repositories" },
    ...repos.map((name) => ({ value: name, label: name })),
  ];

  // Everything but the quick filter, so each tab's count answers "how many
  // would I see if I clicked it", the way GitHub's do.
  const terms = search.toLowerCase().split(/\s+/).filter(Boolean);
  const narrowed = pullRequests.filter((pr) => {
    if (repo !== "all" && pr.repo !== repo) return false;
    if (author === "mine" && !pr.mine) return false;
    if (author === "linked" && !pr.threadId) return false;
    if (review !== "any" && pr.reviewState !== review) return false;
    const hay = prHaystack(pr);
    return terms.every((term) => hay.includes(term));
  });
  const count = (id: QuickTab) => narrowed.filter((pr) => inTab(pr, id)).length;

  const tabs: readonly PrTabSpec<QuickTab>[] = [
    {
      id: "open",
      label: "Open",
      count: count("open"),
      icon: <PrOpenIcon className="pr-tab-icon open" />,
    },
    {
      id: "draft",
      label: "Draft",
      count: count("draft"),
      icon: <PrDraftIcon className="pr-tab-icon draft" />,
    },
    {
      id: "review",
      label: "Needs review",
      count: count("review"),
      icon: <CommentIcon className="pr-tab-icon" />,
    },
    {
      id: "failing",
      label: "Checks failing",
      count: count("failing"),
      icon: <CheckGlyph tone="failing" />,
    },
    {
      id: "closed",
      label: "Closed",
      count: count("closed"),
      icon: <PrMergedIcon className="pr-tab-icon merged" />,
    },
  ];

  const rows = narrowed
    .filter((pr) => inTab(pr, tab))
    .sort((a, b) => {
      switch (sort) {
        case "stale":
          return a.updatedAt.localeCompare(b.updatedAt);
        case "size":
          return b.additions + b.deletions - (a.additions + a.deletions);
        default:
          return b.updatedAt.localeCompare(a.updatedAt);
      }
    });
  const groups =
    grouping === "repo"
      ? [...new Set(rows.map((pr) => pr.repo))].sort().map((name) => ({
          title: name,
          rows: rows.filter((pr) => pr.repo === name),
        }))
      : [{ title: "", rows }];

  const filtered =
    search.trim() !== "" ||
    repo !== "all" ||
    author !== "all" ||
    review !== "any";
  function clearFilters() {
    setSearch("");
    setRepo("all");
    setAuthor("all");
    setReview("any");
  }

  // Read ahead the top rows of the board once it is drawn and the browser is
  // idle. Opening one of them then paints from the cache, like a github.com
  // link the cursor has already rested on — and the rows fill in.
  // From the unfiltered board, so typing in the search box does not start
  // a read per keystroke.
  const warm = pullRequests
    .filter((pr) => pr.status === "open" || pr.status === "draft")
    .slice(0, PREFETCH_TOP_ROWS)
    .map((pr) => pr.url)
    .join(" ");
  useEffect(() => {
    if (!client || selected || !warm) return;
    const urls = new Set(warm.split(" "));
    const targets = pullRequests.filter((pr) => urls.has(pr.url));
    const go = () =>
      targets.forEach((pr) => prefetchPrDetail(client, prTarget(pr)));
    const idle = window.requestIdleCallback
      ? window.requestIdleCallback(go, { timeout: 1500 })
      : window.setTimeout(go, 300);
    return () => {
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
    };
    // `warm` is the dependency that matters: the rows, not the array identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, warm, selected]);

  if (selected)
    return (
      <PrWorkspaceView
        // The clicked row's id: a merge that re-labels the live row must not
        // remount the page and throw away its tab and scroll.
        key={opened?.id ?? selected.id}
        pr={selected}
        client={client ?? null}
        onBack={(changed) => {
          setSelected(null);
          onClearInitialPr?.();
          // Going back is instant: the board is already in memory. Only ask
          // GitHub again when this visit changed the PR (merged it, closed
          // it, reviewed it), so the row reflects it straight away.
          if (changed) onRefresh?.();
        }}
        onOpenThread={onOpenThread}
      />
    );

  const openTotal = pullRequests.filter((pr) => pr.status === "open").length;

  return (
    <div className="view pr-gh">
      <header className="page-top pr-view-chrome">
        <div className="pr-chrome-title">
          <h1>Pull requests</h1>
          <p>
            {githubStatus?.authenticated
              ? `${openTotal} open · everything you have open, and what your sessions opened`
              : "Opened by your coding sessions — review, merge, or send back"}
          </p>
        </div>
        {onRefresh && (
          <button type="button" className="btn pr-btn" onClick={onRefresh}>
            <RefreshIcon />
            Refresh
          </button>
        )}
      </header>
      <div className="page-scroll">
        <div className="pr-home">
          <GithubStrip status={githubStatus} onSignIn={onSignIn} />

          {(unavailable || error) && (
            <div className="page-notice" role="status">
              <span>
                {unavailable
                  ? `${unavailable.detail}${
                      unavailable.remedy ? ` Try: ${unavailable.remedy}` : ""
                    }`
                  : error}
              </span>
              {onRefresh && (
                <button type="button" className="btn" onClick={onRefresh}>
                  Retry
                </button>
              )}
            </div>
          )}

          <div className="pr-toolbar pr-home-toolbar">
            <label className="pr-search">
              <SearchGlyph />
              <input
                type="search"
                aria-label="Search pull requests"
                placeholder="Search by title, repository, branch, author, or #number"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <div className="pr-filters">
              <Filter label="Repository">
                <Select
                  variant="chip"
                  aria-label="Repository"
                  value={repo}
                  options={repoOptions}
                  onChange={setRepo}
                />
              </Filter>
              <Filter label="Author">
                <Select
                  variant="chip"
                  aria-label="Author"
                  value={author}
                  options={AUTHOR_OPTIONS}
                  onChange={(value) => setAuthor(value as AuthorFilter)}
                />
              </Filter>
              <Filter label="Review">
                <Select
                  variant="chip"
                  aria-label="Review"
                  value={review}
                  options={REVIEW_OPTIONS}
                  onChange={(value) => setReview(value as ReviewFilter)}
                />
              </Filter>
            </div>
          </div>

          <section className="pr-list" aria-label="Pull request list">
            <div className="pr-list-head">
              <PrTabs
                label="Pull request filter"
                panelId="prs-panel"
                tabs={tabs}
                value={tab}
                onChange={setTab}
                className="pr-quick"
              />
              <div className="pr-list-tools">
                <Filter label="Group">
                  <Select
                    variant="chip"
                    aria-label="Group by"
                    value={grouping}
                    options={GROUP_OPTIONS}
                    onChange={(value) => setGrouping(value as Grouping)}
                  />
                </Filter>
                <Filter label="Sort">
                  <Select
                    variant="chip"
                    aria-label="Sort"
                    value={sort}
                    options={SORT_OPTIONS}
                    onChange={(value) => setSort(value as SortKey)}
                  />
                </Filter>
              </div>
            </div>

            <div
              id="prs-panel"
              role="tabpanel"
              aria-labelledby={tabButtonId("prs-panel", tab)}
              className="pr-list-body"
            >
              {loading ? (
                <PrRowsPlaceholder />
              ) : rows.length === 0 ? (
                <div className="pr-list-empty">
                  <PrStateIcon
                    status={tab === "closed" ? "merged" : "open"}
                    className="pr-empty-icon"
                  />
                  <strong>
                    {filtered
                      ? "No pull requests match these filters"
                      : "No pull requests here."}
                  </strong>
                  <span>
                    {filtered
                      ? "Try a different search, or clear the filters."
                      : tab === "open"
                        ? "When a session opens a pull request, it lands here."
                        : "Nothing in this view right now."}
                  </span>
                  {filtered && (
                    <button
                      type="button"
                      className="btn pr-btn"
                      onClick={clearFilters}
                    >
                      Clear filters
                    </button>
                  )}
                </div>
              ) : (
                groups.map((group) => (
                  <div className="pr-group" key={group.title || "all"}>
                    {group.title && (
                      <h2 className="pr-group-head">
                        {group.title}
                        <span className="pr-count">{group.rows.length}</span>
                      </h2>
                    )}
                    <ul className="pr-rows">
                      {group.rows.map((pr) => (
                        <PrRow
                          key={pr.id}
                          pr={pr}
                          extras={extra(pr)}
                          now={now}
                          onOpen={() => setSelected(pr)}
                          onIntent={() =>
                            prefetchPrDetail(client, prTarget(pr))
                          }
                          onOpenThread={onOpenThread}
                          onAction={onAction}
                        />
                      ))}
                    </ul>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function Filter({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="pr-filter">
      <span className="pr-filter-label" aria-hidden="true">
        {label}
      </span>
      {children}
    </div>
  );
}

/**
 * An offer to make the board show more when GitHub is signed out.
 *
 * Never a gate. The rows underneath are linkage, they needed no credential to
 * collect, and they are still true for a user who will never sign in — so this
 * is one line above them, not a wall in front of them. Once signed in, the
 * board needs no persistent account subtitle.
 *
 * The three states are the three the host reports, because they have three
 * different ways forward: signed in (show nothing), signed out (offer the
 * dialog), and no `gh` at all (still offer it — the dialog is where the
 * install line is written, and it is a better place for it than a strip that
 * everybody who *is* signed in would also have to read past).
 */
function GithubStrip({
  status,
  onSignIn,
}: {
  status?: GithubStatusResult | null;
  onSignIn?: () => void;
}) {
  if (!status || status.authenticated) return null;

  return (
    <div className="page-notice offer pr-signin" role="status">
      <span>
        Sign in to GitHub to see every pull request you have open — not just the
        ones opened here.
      </span>
      {onSignIn && (
        <button type="button" className="btn primary" onClick={onSignIn}>
          Sign in with GitHub
        </button>
      )}
    </div>
  );
}

const REVIEW_PILL: Record<
  NonNullable<PullRequest["reviewState"]>,
  { label: string; tone: string }
> = {
  approved: { label: "Approved", tone: "ok" },
  changes_requested: { label: "Changes requested", tone: "bad" },
  review_required: { label: "Review required", tone: "wait" },
};

const CHECK_WORD = {
  passing: "Checks passing",
  failing: "Checks failing",
  running: "Checks running",
} as const;

/** True when the click landed on something that is its own control. */
function fromControl(event: MouseEvent): boolean {
  return (event.target as HTMLElement).closest("button, a, input") !== null;
}

function PrRow({
  pr,
  extras,
  now,
  onOpen,
  onIntent,
  onOpenThread,
  onAction,
}: {
  pr: PullRequest;
  extras: RowExtras;
  now?: Date;
  onOpen: () => void;
  /** The pointer or focus is on the row: a cue to start reading it. */
  onIntent?: () => void;
  onOpenThread: (threadId: string) => void;
  onAction?: (prId: string, actionId: string) => void;
}) {
  const author = pr.author ?? extras.author;
  const review = pr.reviewState ? REVIEW_PILL[pr.reviewState] : null;
  const quiet = pr.status === "merged" || pr.status === "closed";
  const updated = timeAgo(pr.updatedAt, now);
  const people = extras.reviewers.slice(0, 3);
  const sessionId = openableThread(pr);

  return (
    <li
      className={quiet ? "pr-row quiet" : "pr-row"}
      onPointerEnter={onIntent}
      // The title is the keyboard way in; the rest of the row is a bigger
      // mouse target for the same thing, as on github.com.
      onClick={(event) => {
        if (!fromControl(event)) onOpen();
      }}
    >
      <span
        className={`pr-row-state ${pr.status}`}
        role="img"
        aria-label={STATE_LABEL[pr.status]}
        title={STATE_LABEL[pr.status]}
      >
        <PrStateIcon status={pr.status} />
      </span>
      <div className="pr-row-main">
        <div className="pr-row-title">
          <button
            type="button"
            className="pr-row-link"
            onPointerDown={onIntent}
            onFocus={onIntent}
            onClick={onOpen}
          >
            {pr.title}
          </button>
          {extras.labels.map((label) => (
            <LabelPill key={label.name} name={label.name} color={label.color} />
          ))}
        </div>
        <div className="pr-row-meta">
          <span className="pr-repo">
            {pr.repo} #{pr.number}
          </span>
          {author && (
            <span className="pr-author">
              by <b>{author}</b>
            </span>
          )}
          {pr.headRef && (
            <span className="pr-branch" title={`${pr.headRef} → ${pr.baseRef}`}>
              <BranchGlyph />
              <code>{pr.headRef}</code>
              <span aria-hidden="true">→</span>
              <span className="sr-only">into</span>
              <code>{pr.baseRef}</code>
            </span>
          )}
          {updated && (
            <span>
              updated{" "}
              <time dateTime={pr.updatedAt} title={pr.updatedAt}>
                {updated}
              </time>
            </span>
          )}
          {sessionId && (
            <button
              type="button"
              className="pr-session-chip"
              onClick={() => onOpenThread(sessionId)}
              title="Open the session that opened this pull request"
            >
              <SessionIcon />
              {pr.threadTitle ?? "Session"}
            </button>
          )}
        </div>
      </div>
      <div className="pr-row-cols">
        <span className="pr-col ci">
          {pr.checkState && (
            <CheckGlyph
              tone={pr.checkState === "running" ? "pending" : pr.checkState}
              label={
                pr.summary && pr.checkState !== "passing"
                  ? `${CHECK_WORD[pr.checkState]}: ${pr.summary}`
                  : CHECK_WORD[pr.checkState]
              }
            />
          )}
        </span>
        <span className="pr-col review">
          {review && (
            <span className={`pr-review-pill ${review.tone}`}>
              {review.label}
            </span>
          )}
        </span>
        <span className="pr-col talk">
          {extras.comments ? (
            <span
              className="pr-talk"
              aria-label={`${extras.comments} comments`}
              title={`${extras.comments} comments`}
            >
              <CommentIcon />
              {extras.comments}
            </span>
          ) : null}
        </span>
        <span className="pr-col size">
          <DiffStat
            additions={pr.additions}
            deletions={pr.deletions}
            blocks={false}
          />
        </span>
        <span className="pr-col people">
          {people.length > 0 && (
            <span className="pr-avatar-stack">
              {people.map((person) => (
                <Avatar
                  key={person.key}
                  login={person.login}
                  url={person.avatarUrl}
                  size={20}
                  label
                />
              ))}
            </span>
          )}
        </span>
        {onAction && (
          <button
            type="button"
            className="pr-row-out"
            aria-label={`Open #${pr.number} on GitHub`}
            title="Open on GitHub"
            onClick={() => onAction(pr.id, "diff")}
          >
            <ExternalIcon />
          </button>
        )}
      </div>
    </li>
  );
}

/** Grey rows in the shape of the real ones while the host is first asked. */
function PrRowsPlaceholder() {
  return (
    <div role="status" aria-label="Loading pull requests">
      {[0, 1, 2, 3].map((i) => (
        <div className="pr-row pr-skeleton" key={i} aria-hidden="true">
          <span className="pr-row-state" />
          <div className="pr-row-main">
            <span className="pr-skeleton-line wide" />
            <span className="pr-skeleton-line" />
          </div>
        </div>
      ))}
    </div>
  );
}
