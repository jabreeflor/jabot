//! Pull Requests — what the coding sessions produced, and what you have open.
//!
//! Sections are ordered by what the human can act on: PRs waiting for review,
//! then PRs whose checks are still running (nothing to do yet), then what has
//! already landed. A draft is listed under Open but never claims review.
//!
//! Rows come from two places (#28). `thread_prs` joined with GitHub state is
//! the linkage half: what a session on this Mac opened, drawable with no
//! credential at all. `pr/mine` is the other half — every open pull request
//! the signed-in user wrote, wherever it lives — and it is why this view is
//! also where signing in happens. A row from the first always has a session to
//! reopen; a row from the second usually does not, and says so by simply not
//! offering the button.
//!
//! Signed out, the board is exactly what it was, and the strip above it says
//! what signing in would add rather than blocking the view behind a login.

import { PrWorkspaceView } from "./PrWorkspaceView";
import { prefetchPrDetail, prTarget } from "./prDetails";
import { resolvePullRequest } from "./pulls";
import type { HostClient } from "../host";
import { useEffect, useState } from "react";

import {
  CheckIcon,
  CrossIcon,
  DotIcon,
  PullRequestIcon,
  PullRequestMergedIcon,
} from "../components/Icon";
import { formatWhen } from "../components/format";
import { prTag } from "../components/status";
import { Tabs, tabButtonId, type TabSpec } from "../components/Tabs";
import type { GithubStatusResult, PrUnavailable } from "../host";
import type { PullRequest } from "../components/types";

type PrTab = "open" | "merged" | "drafts";

/**
 * How many rows from the top of the board to read ahead when it shows, so the
 * one somebody is most likely to open is already on screen when they click.
 * Small on purpose: each read is several GitHub API calls.
 */
export const PREFETCH_TOP_ROWS = 3;

export function PullRequestsView({
  pullRequests,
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
  onAction?: (prId: string, actionId: string) => void;
}) {
  const [selected, setSelected] = useState<PullRequest | null>(() =>
    initialPrId
      ? (resolvePullRequest(pullRequests, { id: initialPrId }) ?? null)
      : null,
  );
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<PrTab>("open");
  const [openId, setOpenId] = useState<string | null>(
    pullRequests.find((pr) => pr.detail)?.id ?? null,
  );

  // Sync deep-link target whenever `initialPrId` changes or rows finish loading.
  useEffect(() => {
    if (!initialPrId) return;
    const target = resolvePullRequest(pullRequests, { id: initialPrId });
    if (target) setSelected(target);
  }, [initialPrId, pullRequests]);

  const open = pullRequests.filter((pr) => pr.status === "open");
  const drafts = pullRequests.filter((pr) => pr.status === "draft");
  const merged = pullRequests.filter((pr) => pr.status === "merged");
  // Closed-without-merging. The host has parsed, stored and served this status
  // all along and `prTag` has always had a pill for it, but no section ever
  // held one — so a PR someone closed simply vanished off the board, which
  // reads as "JaBot lost it" rather than "somebody closed it".
  const closed = pullRequests.filter((pr) => pr.status === "closed");

  const tabs: readonly TabSpec<PrTab>[] = [
    { id: "open", label: "Open", count: open.length },
    { id: "merged", label: "Merged" },
    { id: "drafts", label: "Drafts" },
  ];

  const sections =
    tab === "open"
      ? [
          {
            title: "Needs review",
            rows: open.filter((pr) => pr.checkState !== "running"),
          },
          {
            title: "Checks running",
            rows: open.filter((pr) => pr.checkState === "running"),
          },
          { title: "Recently merged", rows: merged },
          // On the Open tab as well as the Merged one, and for the same
          // reason RECENTLY MERGED is here: the question a vanished row
          // raises is asked while looking at Open. Empty sections are
          // dropped below, so this costs nothing on a board with none.
          { title: "Closed without merging", rows: closed },
        ]
      : tab === "merged"
        ? [
            { title: "Merged", rows: merged },
            { title: "Closed without merging", rows: closed },
          ]
        : [{ title: "Drafts", rows: drafts }];

  const visible = sections
    .map((section) => ({
      ...section,
      rows: section.rows.filter((pr) =>
        `${pr.title} ${pr.repo} #${pr.number}`
          .toLowerCase()
          .includes(search.toLowerCase()),
      ),
    }))
    .filter((section) => section.rows.length > 0);

  // Read ahead the top rows of the board once it is drawn and the browser is
  // idle. Opening one of them then paints from the cache, like a github.com
  // link the cursor has already rested on.
  // From the unfiltered sections, so typing in the search box does not start
  // a read per keystroke.
  const warm = sections
    .flatMap((section) => section.rows)
    .slice(0, PREFETCH_TOP_ROWS)
    .map((pr) => pr.url)
    .join(" ");
  useEffect(() => {
    if (!client || selected || !warm) return;
    const urls = new Set(warm.split(" "));
    const rows = pullRequests.filter((pr) => urls.has(pr.url));
    const go = () =>
      rows.forEach((pr) => prefetchPrDetail(client, prTarget(pr)));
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
        key={selected.id}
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

  return (
    <div className="view">
      <header className="page-top pr-view-chrome">
        <div>
          <h1>Pull requests</h1>
          <p>
            {githubStatus?.authenticated
              ? "Everything you have open, and what your sessions opened"
              : "Opened by your coding sessions — review, merge, or send back"}
          </p>
        </div>
        {onRefresh && (
          <button type="button" className="btn" onClick={onRefresh}>
            Refresh
          </button>
        )}
      </header>
      <div className="page-scroll">
        <div className="page">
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

          <div className="pr-toolbar">
            <input
              type="search"
              aria-label="Search pull requests"
              placeholder="Search title, repository, or number…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Tabs
            label="Pull request filter"
            panelId="prs-panel"
            tabs={tabs}
            value={tab}
            onChange={setTab}
          />

          <div
            id="prs-panel"
            role="tabpanel"
            aria-labelledby={tabButtonId("prs-panel", tab)}
          >
            {loading && pullRequests.length === 0 ? (
              <PrRowsPlaceholder />
            ) : (
              visible.length === 0 && (
                <div className="page-empty">No pull requests here.</div>
              )
            )}
            {visible.map((section) => (
              <div key={section.title}>
                <div className="page-section">{section.title}</div>
                {section.rows.map((pr) => (
                  <PrRow
                    key={pr.id}
                    pr={pr}
                    now={now}
                    open={openId === pr.id}
                    onToggle={() => setOpenId(openId === pr.id ? null : pr.id)}
                    onReview={() => setSelected(pr)}
                    onIntent={() => prefetchPrDetail(client, prTarget(pr))}
                    onOpenThread={onOpenThread}
                    onAction={onAction}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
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
    <div className="page-notice offer" role="status">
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

function PrRow({
  pr,
  now,
  open,
  onToggle,
  onReview,
  onIntent,
  onOpenThread,
  onAction,
}: {
  pr: PullRequest;
  now?: Date;
  open: boolean;
  onToggle: () => void;
  onReview: () => void;
  /** The pointer or focus is on the row: a cue to start reading it. */
  onIntent?: () => void;
  onOpenThread: (threadId: string) => void;
  onAction?: (prId: string, actionId: string) => void;
}) {
  const tag = prTag(pr);
  const quiet = pr.status === "merged" || pr.status === "draft";

  return (
    <div
      className={["card-row", open ? "open" : "", quiet ? "dim" : ""]
        .filter(Boolean)
        .join(" ")}
      onPointerEnter={onIntent}
      onFocus={onIntent}
    >
      <div className={`prav ${pr.status}`}>
        {pr.status === "merged" ? (
          <PullRequestMergedIcon />
        ) : (
          <PullRequestIcon />
        )}
      </div>
      <div className="bd">
        <button
          type="button"
          className="card-summary"
          aria-expanded={pr.detail ? open : undefined}
          onClick={onToggle}
        >
          <span className="r1">
            <span className="ti">{pr.title}</span>
            <span className="when">{formatWhen(pr.updatedAt, now)}</span>
          </span>
          <span className="de">
            {pr.repo} #{pr.number}
            {pr.summary ? ` · ${pr.summary}` : ""} ·{" "}
            <span className="diffstat">
              <span className="a">+{pr.additions}</span>{" "}
              <span className="d">−{pr.deletions}</span>
            </span>
          </span>
          <span className={`tagpill ${tag.tone}`}>{tag.label}</span>
        </button>

        <button
          className="btn pr-open"
          onPointerDown={onIntent}
          onClick={onReview}
        >
          Open pull request →
        </button>
        {open && pr.detail && (
          <div className="card-detail">
            <div className="path">
              {pr.headRef} → <b>{pr.baseRef}</b>
              {pr.filesChanged !== undefined &&
                ` · ${pr.filesChanged} files changed`}
            </div>
            <div className="checkline">
              {pr.detail.checks.map((check) => (
                <span key={check.label}>
                  <span
                    className={
                      check.state === "passing"
                        ? "tick"
                        : check.state === "running"
                          ? "spin"
                          : "fail"
                    }
                  >
                    {check.state === "passing" ? (
                      <CheckIcon />
                    ) : check.state === "running" ? (
                      <DotIcon />
                    ) : (
                      <CrossIcon />
                    )}
                  </span>{" "}
                  {check.label}
                </span>
              ))}
            </div>
            <ul>
              {pr.detail.bullets.map((bullet) => (
                <li key={bullet}>{bullet}</li>
              ))}
            </ul>
            <div className="acts">
              {pr.detail.actions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  className={action.primary ? "btn primary" : "btn"}
                  onClick={() =>
                    action.id === "reopen" && pr.threadId
                      ? onOpenThread(pr.threadId)
                      : onAction?.(pr.id, action.id)
                  }
                >
                  {action.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Grey rows in the shape of the real ones while the host is first asked. */
function PrRowsPlaceholder() {
  return (
    <div role="status" aria-label="Loading pull requests">
      <div className="page-section">NEEDS REVIEW</div>
      {[0, 1, 2].map((i) => (
        <div className="card-row pr-skeleton" key={i} aria-hidden="true">
          <div className="prav" />
          <div className="bd">
            <span className="pr-skeleton-line wide" />
            <span className="pr-skeleton-line" />
          </div>
        </div>
      ))}
    </div>
  );
}
