//! One pull request, laid out like its page on github.com.
//!
//! A header with the title, the state pill, who wants to merge what into
//! where, and the size of the change; a tab row (Overview, Commits, Checks,
//! Files changed) with counts; then the active tab beside a metadata sidebar —
//! activity, reviewers, assignees, labels, checks, the linked session, and
//! everybody who took part. Files changed trades the sidebar for a file tree,
//! as GitHub does, because a diff needs the width more than the metadata does.
//!
//! Every write still goes through `pr/action` against the head commit this
//! page last read: a review, a line comment or a merge is never silently
//! retargeted at commits that landed while it was being written.

import {
  accountOf,
  fileAnchor,
  formatDuration,
  groupCommits,
  groupFiles,
  prCheckRollup,
  prCommentCount,
  prParticipants,
  prReviewers,
  sameAccount,
  summarizeChecks,
  timeAgo,
  usePrDetails,
  prWorkspaceError as message,
  type CheckSummary,
  type PrCheckItem,
  type Reviewer,
} from "./prDetails";
import { openableThread } from "./pulls";
import {
  Avatar,
  BackGlyph,
  CheckGlyph,
  ChecksIcon,
  ChevronGlyph,
  CommentIcon,
  CommitIcon,
  ConversationIcon,
  CopyGlyph,
  DiffStat,
  ExternalIcon,
  FilesIcon,
  LabelPill,
  PrStateIcon,
  PrTabs,
  RefreshIcon,
  SessionIcon,
  StatePill,
} from "./prParts";
import { GithubMarkdown } from "../components/GithubMarkdown";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { HostClient } from "../host";
import type { PrStatus, PullRequest } from "../components/types";
import type {
  PrAction,
  PrComment,
  PrFile,
  PrWorkspace,
} from "../host/prWorkspace";
import { Select, type SelectOption } from "../components/Select";
import { tabButtonId } from "../components/Tabs";

type Section = "overview" | "commits" | "checks" | "files";
type LineTarget = { path: string; line: number; side: "LEFT" | "RIGHT" };

const MERGE_METHODS = [
  { value: "squash", label: "Squash and merge" },
  { value: "merge", label: "Create a merge commit" },
  { value: "rebase", label: "Rebase and merge" },
] as const satisfies readonly SelectOption[];

/** The page's state word, from GitHub's answer when there is one. */
function statusOf(detail: PrWorkspace["pr"] | undefined, pr: PullRequest) {
  if (!detail) return pr.status;
  if (detail.merged) return "merged";
  if (detail.state !== "open") return "closed";
  return detail.draft ? "draft" : "open";
}

export function PrWorkspaceView({
  pr,
  client,
  onBack,
  onOpenThread,
}: {
  pr: PullRequest;
  client: HostClient | null;
  /** `changed` is whether anything was posted to GitHub during this visit. */
  onBack: (changed: boolean) => void;
  onOpenThread: (id: string) => void;
}) {
  const changed = useRef(false);
  const [section, setSection] = useState<Section>("overview");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [reviewers, setReviewers] = useState("");
  const [body, setBody] = useState("");
  const [review, setReview] = useState<
    "COMMENT" | "APPROVE" | "REQUEST_CHANGES"
  >("COMMENT");
  const [strategy, setStrategy] = useState<"squash" | "merge" | "rebase">(
    "squash",
  );
  const [confirm, setConfirm] = useState<"merge" | "close" | null>(null);
  const [line, setLine] = useState<LineTarget | null>(null);
  const [inlineBody, setInlineBody] = useState("");
  const [fileSearch, setFileSearch] = useState("");
  const [viewed, setViewed] = useState<Set<string>>(new Set());
  const [copied, setCopied] = useState(false);
  const inFlight = useRef(false);
  const target = {
    repo: pr.repo,
    number: pr.number,
    host: new URL(pr.url).hostname,
  };
  const {
    data,
    loading,
    refreshing,
    refreshError,
    pendingHead,
    refresh: load,
  } = usePrDetails(client, target, inFlight);
  useEffect(() => {
    setViewed(new Set());
    setConfirm(null);
    setLine(null);
  }, [data?.pr.head.sha]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function act(action: PrAction["action"]) {
    if (!client || !data || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      await client.pullRequestAction({
        ...target,
        action,
        body:
          action === "inline"
            ? inlineBody
            : action === "edit"
              ? editBody
              : body,
        title: editTitle,
        reviewers: reviewers
          .split(",")
          .map((name) => name.trim().replace(/^@/, ""))
          .filter(Boolean),
        sha: data.pr.head.sha,
        method: strategy,
        ...(action === "inline" ? line : {}),
      });
      changed.current = true;
      setNotice(
        action === "merge"
          ? "Pull request merged."
          : action === "close"
            ? "Pull request closed."
            : action === "reopen"
              ? "Pull request reopened."
              : "Posted to GitHub.",
      );
      if (action === "inline") {
        setInlineBody("");
        setLine(null);
      } else if (
        ["comment", "COMMENT", "APPROVE", "REQUEST_CHANGES"].includes(action)
      )
        setBody("");
      if (action === "edit") setEditing(false);
      if (action === "reviewers") setReviewers("");
      setConfirm(null);
      await load();
    } catch (e) {
      setError(
        `${message(e)} If the request timed out, refresh before retrying to check whether GitHub received it.`,
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const detail = data?.pr;
  const status: PrStatus = statusOf(detail, pr);
  const open = detail?.state === "open" && !detail.merged;
  const headRef = detail?.head.ref ?? pr.headRef;
  const baseRef = detail?.base.ref ?? pr.baseRef;
  // One rollup for Overview, Checks and the sidebar, so all three agree on
  // whether the answer is complete — a check-runs read that failed must not
  // leave a lone green status saying "All checks have passed" beside Merge.
  const { checks, summary } = data
    ? prCheckRollup(data)
    : { checks: [], summary: summarizeChecks([]) };
  const author = accountOf(detail?.user);
  const sessionId = openableThread(pr);
  const blocked =
    !!pendingHead ||
    !open ||
    detail?.draft ||
    detail?.mergeable !== true ||
    ["blocked", "dirty", "behind", "unknown"].includes(
      detail?.mergeable_state ?? "unknown",
    );
  const commitCount = detail?.commits ?? data?.commits.length;

  async function copyBranch() {
    if (!headRef) return;
    try {
      await navigator.clipboard.writeText(headRef);
      setCopied(true);
    } catch {
      setNotice(`Branch: ${headRef}`);
    }
  }

  return (
    <div className="view pr-gh">
      <div className="pr-view-chrome pr-detail-chrome">
        <div className="pr-chrome-context">
          <button
            type="button"
            className="pr-crumb"
            onClick={() => onBack(changed.current)}
            disabled={busy}
          >
            <BackGlyph />
            Pull requests
          </button>
          <span className="pr-crumb-sep" aria-hidden="true">
            /
          </span>
          <span className="pr-crumb-here">
            {pr.repo} <span>#{pr.number}</span>
          </span>
        </div>
        <div className="pr-chrome-actions">
          {headRef && (
            <button
              type="button"
              className="btn pr-btn"
              onClick={() => void copyBranch()}
              title={`Copy ${headRef}`}
            >
              <CopyGlyph />
              {copied ? "Copied" : "Copy branch"}
            </button>
          )}
          {sessionId && (
            <button
              type="button"
              className="btn pr-btn"
              onClick={() => onOpenThread(sessionId)}
            >
              <SessionIcon />
              Open session
            </button>
          )}
          <a
            className="btn pr-btn"
            href={detail?.html_url ?? pr.url}
            target="_blank"
            rel="noreferrer"
          >
            <ExternalIcon />
            Open in GitHub
          </a>
          <button
            type="button"
            className="btn pr-btn"
            onClick={() => void load()}
            disabled={refreshing || busy || !client}
          >
            <RefreshIcon className={refreshing ? "spin" : undefined} />
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>
      <div className="page-scroll">
        <div className="pr-workspace">
          <header className="pr-header">
            <h1>
              {detail?.title ?? pr.title} <span>#{pr.number}</span>
            </h1>
            <div className="pr-meta">
              <StatePill status={status} />
              <span className="pr-meta-text">
                {detail ? (
                  <>
                    <Avatar
                      login={author.login}
                      url={author.avatarUrl}
                      size={20}
                    />
                    <b>{author.login}</b>{" "}
                    {status === "merged"
                      ? "merged"
                      : status === "closed"
                        ? "proposed"
                        : "wants to merge"}{" "}
                    {commitCount !== undefined &&
                      `${commitCount} ${commitCount === 1 ? "commit" : "commits"} `}
                    into
                  </>
                ) : (
                  "Merging into"
                )}
              </span>
              <span className="pr-branches">
                <code className="pr-ref">{baseRef}</code>
                <span className="pr-ref-arrow" aria-label="from">
                  ←
                </span>
                <code className="pr-ref">{headRef}</code>
                {headRef && (
                  <button
                    type="button"
                    className="pr-icon-btn"
                    aria-label={`Copy branch name ${headRef}`}
                    title="Copy branch name"
                    onClick={() => void copyBranch()}
                  >
                    <CopyGlyph />
                  </button>
                )}
              </span>
              {detail?.created_at && (
                <span className="pr-meta-dim">
                  opened{" "}
                  <time dateTime={detail.created_at}>
                    {timeAgo(detail.created_at)}
                  </time>
                </span>
              )}
              <DiffStat
                additions={detail?.additions ?? pr.additions}
                deletions={detail?.deletions ?? pr.deletions}
              />
            </div>
          </header>

          {refreshError && (
            <div className="page-notice" role="status">
              Could not refresh: {refreshError}.{" "}
              {data ? "Showing the last loaded version. " : ""}Automatic refresh
              will retry.
            </div>
          )}
          {pendingHead && (
            <div className="page-notice" role="status">
              <span>
                New commits are available. Review them before submitting a
                review, line comment, or merge.
              </span>
              <button
                className="btn"
                disabled={busy || refreshing}
                onClick={() => {
                  setSection("files");
                  void load();
                }}
              >
                Review new commits
              </button>
            </div>
          )}
          {!client && (
            <div className="page-notice">
              Connect to the desktop host to load this PR and post to GitHub.
            </div>
          )}
          {error && (
            <div className="page-notice" role="alert">
              {error}
            </div>
          )}
          {notice && (
            <div className="page-notice pr-ok-notice" role="status">
              {notice}
            </div>
          )}

          <PrTabs
            label="Pull request sections"
            panelId="pr-content"
            value={section}
            onChange={setSection}
            className="pr-sections"
            tabs={[
              {
                id: "overview",
                label: "Overview",
                icon: <ConversationIcon />,
                count: data ? prCommentCount(data) : undefined,
              },
              {
                id: "commits",
                label: "Commits",
                icon: <CommitIcon />,
                count: commitCount,
              },
              {
                id: "checks",
                label: "Checks",
                icon: <ChecksIcon />,
                count: data ? checks.length : undefined,
                trailing:
                  data && summary.tone !== "none" ? (
                    <CheckGlyph tone={summary.tone} />
                  ) : undefined,
              },
              {
                id: "files",
                label: "Files changed",
                icon: <FilesIcon />,
                count: data
                  ? (detail?.changed_files ?? data.files.length)
                  : undefined,
              },
            ]}
          />

          {loading && !data && (
            <div
              className="pr-layout pr-loading"
              role="status"
              aria-label="Loading conversation, files, and checks"
            >
              <div className="pr-skeleton-block">
                <span className="pr-skeleton-card" />
                <span className="pr-skeleton-line wide" />
                <span className="pr-skeleton-line" />
                <span className="pr-skeleton-line wide" />
              </div>
              <div className="pr-skeleton-block">
                <span className="pr-skeleton-line" />
                <span className="pr-skeleton-line wide" />
                <span className="pr-skeleton-line" />
              </div>
            </div>
          )}
          {!loading && !data && client && !refreshError && (
            <div className="pr-blank">Nothing loaded yet.</div>
          )}

          {data && (
            <div
              className={section === "files" ? "pr-files-layout" : "pr-layout"}
            >
              <main
                id="pr-content"
                role="tabpanel"
                aria-labelledby={tabButtonId("pr-content", section)}
                className="pr-main"
              >
                {section === "overview" && (
                  <>
                    <MergeBox
                      data={data}
                      status={status}
                      summary={summary}
                      blocked={!!blocked}
                      busy={busy}
                      loading={loading}
                      strategy={strategy}
                      onStrategy={setStrategy}
                      confirm={confirm}
                      onConfirm={setConfirm}
                      onAct={(action) => void act(action)}
                      onChecks={() => setSection("checks")}
                    />
                    <article className="pr-event">
                      <Avatar
                        login={author.login}
                        url={author.avatarUrl}
                        size={36}
                      />
                      <div className="pr-box pr-comment author">
                        <div className="pr-box-heading">
                          <span>
                            <b>{author.login}</b> opened this pull request{" "}
                            {data.pr.created_at && (
                              <time dateTime={data.pr.created_at}>
                                {timeAgo(data.pr.created_at)}
                              </time>
                            )}
                          </span>
                          <span className="pr-badge">Author</span>
                          <button
                            className="btn pr-btn small"
                            disabled={busy || loading}
                            onClick={() => {
                              setEditing(true);
                              setEditTitle(data.pr.title);
                              setEditBody(data.pr.body ?? "");
                            }}
                          >
                            Edit
                          </button>
                        </div>
                        {editing ? (
                          <div className="pr-compose">
                            <label htmlFor="pr-title">Title</label>
                            <input
                              id="pr-title"
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              disabled={busy}
                            />
                            <label htmlFor="pr-description">Description</label>
                            <textarea
                              id="pr-description"
                              value={editBody}
                              onChange={(e) => setEditBody(e.target.value)}
                              disabled={busy}
                            />
                            <div className="pr-actions">
                              <button
                                className="btn"
                                disabled={busy}
                                onClick={() => setEditing(false)}
                              >
                                Cancel edit
                              </button>
                              <button
                                className="btn primary"
                                disabled={busy || loading || !editTitle.trim()}
                                onClick={() => void act("edit")}
                              >
                                Save changes
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="pr-prose">
                            <GithubMarkdown
                              repository={pr.repo}
                              revision={data.pr.head.sha}
                              sourceUrl={pr.url}
                            >
                              {data.pr.body || "No description provided."}
                            </GithubMarkdown>
                          </div>
                        )}
                      </div>
                    </article>
                    <Timeline data={data} repo={pr.repo} />
                    <section className="pr-event pr-compose-event">
                      <span className="pr-avatar-gap" aria-hidden="true" />
                      <div className="pr-box pr-compose">
                        <h3>Add a comment</h3>
                        <label htmlFor="pr-body">
                          Comment or review · Markdown supported by GitHub
                        </label>
                        <textarea
                          id="pr-body"
                          placeholder="Leave feedback, ask a question, or summarize your review…"
                          value={body}
                          onChange={(e) => setBody(e.target.value)}
                          disabled={busy}
                        />
                        <div className="pr-actions">
                          <button
                            className="btn"
                            disabled={busy || loading || !body.trim()}
                            onClick={() => void act("comment")}
                          >
                            Comment
                          </button>
                          {open && (
                            <>
                              <select
                                aria-label="Review decision"
                                value={review}
                                onChange={(e) =>
                                  setReview(e.target.value as typeof review)
                                }
                                disabled={busy}
                              >
                                <option value="COMMENT">
                                  Comment on review
                                </option>
                                <option value="APPROVE">Approve</option>
                                <option value="REQUEST_CHANGES">
                                  Request changes
                                </option>
                              </select>
                              <button
                                className="btn primary"
                                disabled={
                                  busy ||
                                  loading ||
                                  !!pendingHead ||
                                  (review !== "APPROVE" && !body.trim())
                                }
                                onClick={() => void act(review)}
                              >
                                {busy ? "Submitting…" : "Submit review"}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </section>
                  </>
                )}
                {section === "commits" && <Commits data={data} />}
                {section === "checks" && (
                  <Checks data={data} checks={checks} summary={summary} />
                )}
                {section === "files" && (
                  <>
                    <div className="pr-toolbar pr-files-toolbar">
                      <input
                        aria-label="Filter files"
                        placeholder="Filter changed files…"
                        value={fileSearch}
                        onChange={(e) => setFileSearch(e.target.value)}
                      />
                      <span className="pr-viewed">
                        <span
                          className="pr-viewed-bar"
                          aria-hidden="true"
                          style={{
                            ["--done" as string]: `${
                              data.files.length
                                ? (viewed.size / data.files.length) * 100
                                : 0
                            }%`,
                          }}
                        />
                        {viewed.size} / {data.files.length} viewed
                      </span>
                    </div>
                    {data.files.length === 0 && (
                      <div className="pr-box pr-blank">
                        No files changed in this pull request.
                      </div>
                    )}
                    {data.files
                      .filter((f) =>
                        f.filename
                          .toLowerCase()
                          .includes(fileSearch.toLowerCase()),
                      )
                      .map((file) => (
                        <DiffFile
                          key={file.filename}
                          file={file}
                          viewed={viewed.has(file.filename)}
                          onViewed={() =>
                            setViewed((old) => {
                              const next = new Set(old);
                              if (next.has(file.filename))
                                next.delete(file.filename);
                              else next.add(file.filename);
                              return next;
                            })
                          }
                          onLine={
                            open && !busy && !loading ? setLine : undefined
                          }
                        />
                      ))}
                    {data.files.length < data.pr.changed_files && (
                      <p className="pr-muted">
                        GitHub returned {data.files.length} of{" "}
                        {data.pr.changed_files} files. View the full change on
                        GitHub.
                      </p>
                    )}
                    {line && (
                      <section className="pr-box pr-compose pr-line-compose">
                        <h3>
                          Comment on {line.path}:{line.line} (
                          {line.side.toLowerCase()})
                        </h3>
                        <textarea
                          aria-label="Inline comment"
                          value={inlineBody}
                          onChange={(e) => setInlineBody(e.target.value)}
                          autoFocus
                          disabled={busy}
                        />
                        <div className="pr-actions">
                          <button
                            className="btn"
                            disabled={busy}
                            onClick={() => setLine(null)}
                          >
                            Cancel
                          </button>
                          <button
                            className="btn primary"
                            disabled={
                              busy ||
                              loading ||
                              !!pendingHead ||
                              !inlineBody.trim()
                            }
                            onClick={() => void act("inline")}
                          >
                            Post line comment
                          </button>
                        </div>
                      </section>
                    )}
                  </>
                )}
              </main>
              {section === "files" ? (
                <FileTree
                  files={data.files}
                  viewed={viewed}
                  filter={fileSearch}
                />
              ) : (
                <Sidebar
                  data={data}
                  pr={pr}
                  checks={checks}
                  summary={summary}
                  open={!!open}
                  busy={busy}
                  loading={loading}
                  reviewers={reviewers}
                  onReviewers={setReviewers}
                  onRequest={() => void act("reviewers")}
                  onChecks={() => setSection("checks")}
                  onOpenThread={onOpenThread}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The status banner at the top of Overview: what state the PR is in and,
 * while it is open, whether it can merge — checks, mergeability — with the
 * controls to do it. GitHub puts this box at the foot of the conversation;
 * here it leads, because it is the answer most visits come for.
 */
function MergeBox({
  data,
  status,
  summary,
  blocked,
  busy,
  loading,
  strategy,
  onStrategy,
  confirm,
  onConfirm,
  onAct,
  onChecks,
}: {
  data: PrWorkspace;
  status: PrStatus;
  summary: CheckSummary;
  blocked: boolean;
  busy: boolean;
  loading: boolean;
  strategy: "squash" | "merge" | "rebase";
  onStrategy: (value: "squash" | "merge" | "rebase") => void;
  confirm: "merge" | "close" | null;
  onConfirm: (value: "merge" | "close" | null) => void;
  onAct: (action: PrAction["action"]) => void;
  onChecks: () => void;
}) {
  const pr = data.pr;
  if (status === "merged") {
    return (
      <section className="pr-event pr-mergebox-event">
        <span className="pr-state-tile merged" aria-hidden="true">
          <PrStateIcon status="merged" />
        </span>
        <div className="pr-box pr-mergebox">
          <div className="pr-merge-row lead">
            <div>
              <h3>Merged</h3>
              <p>
                {pr.merged_by && <b>{pr.merged_by.login}</b>} merged
                {pr.merge_commit_sha && (
                  <>
                    {" "}
                    commit <code>{pr.merge_commit_sha.slice(0, 7)}</code>
                  </>
                )}{" "}
                into <code className="pr-ref">{pr.base.ref}</code>{" "}
                {pr.merged_at && (
                  <time dateTime={pr.merged_at}>{timeAgo(pr.merged_at)}</time>
                )}
                .
              </p>
            </div>
          </div>
        </div>
      </section>
    );
  }
  if (status === "closed") {
    return (
      <section className="pr-event pr-mergebox-event">
        <span className="pr-state-tile closed" aria-hidden="true">
          <PrStateIcon status="closed" />
        </span>
        <div className="pr-box pr-mergebox">
          <div className="pr-merge-row lead">
            <div>
              <h3>Closed with unmerged commits</h3>
              <p>This pull request was closed without merging.</p>
            </div>
            <button
              className="btn pr-btn"
              disabled={busy || loading}
              onClick={() => onAct("reopen")}
            >
              Reopen pull request
            </button>
          </div>
        </div>
      </section>
    );
  }
  const conflict = pr.mergeable === false || pr.mergeable_state === "dirty";
  const mergeLine =
    pr.draft || status === "draft"
      ? {
          tone: "skipped" as const,
          title: "This pull request is still a work in progress",
          text: "Draft pull requests cannot be merged. Mark it ready when it is.",
        }
      : conflict
        ? {
            tone: "failing" as const,
            title: "This branch has conflicts that must be resolved",
            text: "Resolve them on GitHub or in a session, then refresh.",
          }
        : pr.mergeable_state === "behind"
          ? {
              tone: "pending" as const,
              title: "This branch is out-of-date with the base branch",
              text: "Update the branch before merging.",
            }
          : pr.mergeable_state === "blocked"
            ? {
                tone: "failing" as const,
                title: "Merging is blocked",
                text: "Branch protection needs approvals or passing checks first.",
              }
            : pr.mergeable === null || pr.mergeable_state === "unknown"
              ? {
                  tone: "pending" as const,
                  title: "Checking mergeability…",
                  text: "GitHub is still working out whether this can merge.",
                }
              : {
                  tone: "passing" as const,
                  title: "No conflicts with the base branch",
                  text: "Merging can be performed automatically.",
                };
  return (
    <section className="pr-event pr-mergebox-event">
      <span
        className={`pr-state-tile ${blocked ? "draft" : "open"}`}
        aria-hidden="true"
      >
        <PrStateIcon status={status} />
      </span>
      <div className="pr-box pr-mergebox">
        <button type="button" className="pr-merge-row" onClick={onChecks}>
          <CheckGlyph tone={summary.tone} />
          <div>
            <h3>{summary.headline}</h3>
            <p>{summary.detail}</p>
          </div>
          <ChevronGlyph className="pr-merge-chev" />
        </button>
        <div className="pr-merge-row">
          <CheckGlyph tone={mergeLine.tone} />
          <div>
            <h3>{mergeLine.title}</h3>
            <p>{mergeLine.text}</p>
          </div>
        </div>
        <div className="pr-merge-actions">
          <Select
            id="merge-method"
            aria-label="Merge method"
            value={strategy}
            options={MERGE_METHODS}
            onChange={(value) => onStrategy(value as typeof strategy)}
            disabled={busy}
          />
          <button
            className="btn primary pr-merge-btn"
            disabled={blocked || busy || loading}
            onClick={() => onConfirm("merge")}
          >
            Merge pull request…
          </button>
          <span className="pr-merge-spacer" />
          <button
            className="btn pr-btn"
            disabled={busy || loading}
            onClick={() => onAct(pr.draft ? "ready" : "draft")}
          >
            {pr.draft ? "Ready for review" : "Convert to draft"}
          </button>
          <button
            className="btn pr-btn danger"
            disabled={busy || loading}
            onClick={() => onConfirm("close")}
          >
            Close pull request…
          </button>
        </div>
        {confirm && (
          <div
            className="pr-confirm"
            role="group"
            aria-label="Confirm PR action"
          >
            <p>
              {confirm === "merge"
                ? `Merge ${pr.head.ref} into ${pr.base.ref} using ${strategy}?`
                : "Close this pull request without merging?"}
            </p>
            <div className="pr-actions">
              <button
                className="btn"
                disabled={busy}
                onClick={() => onConfirm(null)}
              >
                Cancel
              </button>
              <button
                className="btn primary"
                disabled={busy || loading || (confirm === "merge" && blocked)}
                onClick={() => onAct(confirm)}
              >
                {busy ? "Working…" : `Confirm ${confirm}`}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

const REVIEW_EVENT: Record<string, { tone: string; text: string }> = {
  APPROVED: { tone: "ok", text: "approved these changes" },
  CHANGES_REQUESTED: { tone: "bad", text: "requested changes" },
  COMMENTED: { tone: "dim", text: "reviewed" },
  DISMISSED: { tone: "dim", text: "had a review dismissed" },
};

function Timeline({ data, repo }: { data: PrWorkspace; repo: string }) {
  const author = data.pr.user;
  const items = [
    ...data.comments.map((item) => ({ kind: "comment" as const, item })),
    ...data.reviews.map((item) => ({ kind: "review" as const, item })),
    ...data.inline.map((item) => ({ kind: "inline" as const, item })),
  ].sort((a, b) =>
    (a.item.created_at ?? a.item.submitted_at ?? "").localeCompare(
      b.item.created_at ?? b.item.submitted_at ?? "",
    ),
  );
  if (items.length === 0) {
    return (
      <div className="pr-event pr-quiet-event">
        <span className="pr-event-dot" aria-hidden="true">
          <CommentIcon />
        </span>
        <p className="pr-muted">No comments yet.</p>
      </div>
    );
  }
  return (
    <>
      {items.map(({ kind, item }) => {
        const when = item.created_at ?? item.submitted_at ?? "";
        if (kind === "review") {
          const who = accountOf(item.user);
          const event = REVIEW_EVENT[item.state ?? ""] ?? {
            tone: "dim",
            text: (item.state ?? "reviewed").replace(/_/g, " ").toLowerCase(),
          };
          return (
            <div
              key={`${item.html_url}-${item.id}`}
              className="pr-review-block"
            >
              <div className="pr-event pr-quiet-event">
                <span
                  className={`pr-event-dot ${event.tone}`}
                  aria-hidden="true"
                >
                  {event.tone === "ok" ? (
                    <CheckGlyph tone="passing" />
                  ) : event.tone === "bad" ? (
                    <CheckGlyph tone="failing" />
                  ) : (
                    <CommentIcon />
                  )}
                </span>
                <p>
                  <Avatar login={who.login} url={who.avatarUrl} size={20} />
                  <b>{who.login}</b> {event.text}{" "}
                  <a href={item.html_url} target="_blank" rel="noreferrer">
                    <time dateTime={when}>{timeAgo(when)}</time>
                  </a>
                </p>
              </div>
              {item.body?.trim() && (
                <CommentCard
                  item={item}
                  repo={repo}
                  revision={data.pr.head.sha}
                  isAuthor={sameAccount(item.user, author)}
                  label="Review"
                />
              )}
            </div>
          );
        }
        return (
          <CommentCard
            key={`${item.html_url}-${item.id}`}
            item={item}
            repo={repo}
            revision={data.pr.head.sha}
            isAuthor={sameAccount(item.user, author)}
            label={kind === "inline" ? "Code comment" : "Comment"}
          />
        );
      })}
    </>
  );
}

function CommentCard({
  item,
  repo,
  revision,
  isAuthor,
  label,
}: {
  item: PrComment;
  repo: string;
  revision: string;
  isAuthor: boolean;
  label: string;
}) {
  const when = item.created_at ?? item.submitted_at ?? "";
  const who = accountOf(item.user);
  return (
    <article className="pr-event">
      <Avatar login={who.login} url={who.avatarUrl} size={36} />
      <div
        className={isAuthor ? "pr-box pr-comment author" : "pr-box pr-comment"}
      >
        <div className="pr-box-heading">
          <span>
            <b>{who.login}</b>{" "}
            {label === "Code comment" ? "commented on a line" : "commented"}{" "}
            <a href={item.html_url} target="_blank" rel="noreferrer">
              <time dateTime={when}>
                {timeAgo(when) || new Date(when).toLocaleDateString()}
              </time>
            </a>
          </span>
          {isAuthor && <span className="pr-badge">Author</span>}
          <span className="pr-box-kind">{label}</span>
        </div>
        {item.path && (
          <code className="pr-file-label">
            {item.path}
            {item.line ? `:${item.line}` : " · outdated"}
          </code>
        )}
        <div className="pr-prose">
          <GithubMarkdown
            repository={repo}
            revision={revision}
            sourceUrl={item.html_url}
          >
            {item.body || "Review submitted without a comment."}
          </GithubMarkdown>
        </div>
      </div>
    </article>
  );
}

function Commits({ data }: { data: PrWorkspace }) {
  if (data.commits.length === 0)
    return <div className="pr-box pr-blank">No commits.</div>;
  return (
    <div className="pr-commits">
      {groupCommits(data.commits).map((group) => (
        <section key={group.day} className="pr-commit-group">
          <h2 className="pr-commit-day">
            <CommitIcon />
            Commits on {group.day}
          </h2>
          <ul className="pr-box pr-commit-list">
            {group.commits.map((commit) => {
              const [title, ...rest] = commit.commit.message.split("\n");
              const login = commit.author?.login;
              const when = commit.commit.author.date;
              return (
                <li className="pr-commit" key={commit.sha}>
                  <div className="pr-commit-main">
                    <a
                      className="pr-commit-title"
                      href={commit.html_url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {title}
                    </a>
                    {rest.join("").trim() && (
                      <span className="pr-commit-more" title={rest.join("\n")}>
                        …
                      </span>
                    )}
                    <p className="pr-muted">
                      {login && (
                        <Avatar
                          login={login}
                          url={commit.author?.avatar_url}
                          size={16}
                        />
                      )}
                      <b>{login ?? commit.commit.author.name}</b> committed{" "}
                      {when && <time dateTime={when}>{timeAgo(when)}</time>}
                    </p>
                  </div>
                  <a
                    className="pr-sha"
                    href={commit.html_url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Commit ${commit.sha.slice(0, 7)} on GitHub`}
                  >
                    <code>{commit.sha.slice(0, 7)}</code>
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Checks({
  data,
  checks,
  summary,
}: {
  data: PrWorkspace;
  checks: readonly PrCheckItem[];
  summary: CheckSummary;
}) {
  return (
    <section className="pr-box pr-checks">
      <div className="pr-checks-head">
        <CheckGlyph tone={summary.tone} />
        <div>
          <h3>{summary.headline}</h3>
          <p>{summary.detail}</p>
        </div>
      </div>
      {data.checksError && (
        <p className="pr-prose pr-warn">
          Some checks could not be loaded: {data.checksError}
        </p>
      )}
      {checks.length > 0 && (
        <ul className="pr-check-list">
          {checks.map((check) => (
            <li className="pr-check" key={check.key}>
              <CheckGlyph tone={check.tone} label={check.word} />
              <div className="pr-check-name">
                <b>{check.name}</b>
                <span>
                  {[check.detail, check.word].filter(Boolean).join(" · ")}
                </span>
              </div>
              <span className="pr-check-time">
                {formatDuration(check.durationMs)}
              </span>
              {check.url && (
                <a
                  href={check.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Details for ${check.name}`}
                >
                  Details
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
      {((data.checks?.total_count ?? 0) >
        (data.checks?.check_runs.length ?? 0) ||
        (data.statuses?.total_count ?? 0) >
          (data.statuses?.statuses.length ?? 0)) && (
        <p className="pr-prose pr-muted">
          Showing the first 100 checks/statuses. View additional results on
          GitHub.
        </p>
      )}
    </section>
  );
}

const REVIEWER_WORD: Record<Reviewer["state"], string> = {
  approved: "Approved",
  changes_requested: "Requested changes",
  commented: "Left comments",
  pending: "Awaiting review",
  dismissed: "Review dismissed",
};

function ReviewerState({ state }: { state: Reviewer["state"] }) {
  const tone =
    state === "approved"
      ? "passing"
      : state === "changes_requested"
        ? "failing"
        : state === "pending"
          ? "pending"
          : "skipped";
  if (state === "commented") {
    return (
      <span
        className="pr-reviewer-state"
        role="img"
        aria-label={REVIEWER_WORD[state]}
        title={REVIEWER_WORD[state]}
      >
        <CommentIcon />
      </span>
    );
  }
  return <CheckGlyph tone={tone} label={REVIEWER_WORD[state]} />;
}

function SideSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="pr-side">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function Sidebar({
  data,
  pr,
  checks,
  summary,
  open,
  busy,
  loading,
  reviewers,
  onReviewers,
  onRequest,
  onChecks,
  onOpenThread,
}: {
  data: PrWorkspace;
  pr: PullRequest;
  checks: readonly PrCheckItem[];
  summary: CheckSummary;
  open: boolean;
  busy: boolean;
  loading: boolean;
  reviewers: string;
  onReviewers: (value: string) => void;
  onRequest: () => void;
  onChecks: () => void;
  onOpenThread: (id: string) => void;
}) {
  const people = prReviewers(data);
  const participants = prParticipants(data);
  const sessionId = openableThread(pr);
  const assignees = data.pr.assignees ?? [];
  const commits = data.pr.commits ?? data.commits.length;
  const comments = prCommentCount(data);
  const share = (n: number) =>
    summary.total ? `${(n / summary.total) * 100}%` : "0%";
  return (
    <aside className="pr-aside" aria-label="Pull request details">
      <SideSection title="Activity">
        <ul className="pr-side-stats">
          <li>
            <CommitIcon />
            Commits <b>{commits}</b>
          </li>
          <li>
            <CommentIcon />
            Comments <b>{comments}</b>
          </li>
          <li>
            <FilesIcon />
            Files changed <b>{data.pr.changed_files}</b>
          </li>
          {data.pr.updated_at && (
            <li className="pr-side-dim">
              Updated{" "}
              <time dateTime={data.pr.updated_at}>
                {timeAgo(data.pr.updated_at)}
              </time>
            </li>
          )}
        </ul>
      </SideSection>
      <SideSection title="Reviewers">
        {people.length ? (
          <ul className="pr-people">
            {people.map((person) => (
              <li key={person.key}>
                <Avatar login={person.login} url={person.avatarUrl} size={20} />
                <span>{person.login}</span>
                <ReviewerState state={person.state} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="pr-side-empty">No reviewers yet</p>
        )}
        {(data.pr.requested_teams ?? []).map((team) => (
          <p className="pr-side-dim" key={team.name}>
            Team: {team.name}
          </p>
        ))}
        {open && (
          <div className="pr-request">
            <input
              aria-label="Request reviewers"
              placeholder="Add by username"
              value={reviewers}
              onChange={(e) => onReviewers(e.target.value)}
              disabled={busy}
            />
            <button
              className="btn pr-btn small"
              disabled={busy || loading || !reviewers.trim()}
              onClick={onRequest}
            >
              Request review
            </button>
          </div>
        )}
      </SideSection>
      <SideSection title="Assignees">
        {assignees.length ? (
          <ul className="pr-people">
            {assignees.map((user) => (
              <li key={user.login}>
                <Avatar login={user.login} url={user.avatar_url} size={20} />
                <span>{user.login}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="pr-side-empty">No one assigned</p>
        )}
      </SideSection>
      <SideSection title="Labels">
        {data.pr.labels.length ? (
          <div className="pr-label-row">
            {data.pr.labels.map((label) => (
              <LabelPill
                key={label.name}
                name={label.name}
                color={label.color}
              />
            ))}
          </div>
        ) : (
          <p className="pr-side-empty">None yet</p>
        )}
      </SideSection>
      <SideSection title="Checks">
        <button type="button" className="pr-side-checks" onClick={onChecks}>
          <CheckGlyph tone={summary.tone} />
          <span>
            <b>{summary.headline}</b>{" "}
            {(summary.total > 0 || summary.partial) && (
              <small>{summary.detail}</small>
            )}
          </span>
        </button>
        {/* Proportions of a partial answer would be a lie — one green status
            out of an unknown number fills the whole bar — so it is not drawn. */}
        {checks.length > 0 && !summary.partial && (
          <span className="pr-check-bar" aria-hidden="true">
            <span
              className="passing"
              style={{ width: share(summary.passing) }}
            />
            <span
              className="failing"
              style={{ width: share(summary.failing) }}
            />
            <span
              className="pending"
              style={{ width: share(summary.pending) }}
            />
            <span
              className="skipped"
              style={{ width: share(summary.skipped) }}
            />
          </span>
        )}
      </SideSection>
      {sessionId && (
        <SideSection title="Linked session">
          <button
            type="button"
            className="pr-side-session"
            onClick={() => onOpenThread(sessionId)}
          >
            <SessionIcon />
            <span>
              <b>{pr.threadTitle ?? "Coding session"}</b>{" "}
              <small>Open coding session →</small>
            </span>
          </button>
        </SideSection>
      )}
      <SideSection
        title={`${participants.length} ${participants.length === 1 ? "participant" : "participants"}`}
      >
        <div className="pr-avatar-row">
          {participants.map((person) => (
            <Avatar
              key={person.login}
              login={person.login}
              url={person.avatarUrl}
              size={26}
              label
            />
          ))}
        </div>
      </SideSection>
    </aside>
  );
}

function FileTree({
  files,
  viewed,
  filter,
}: {
  files: readonly PrFile[];
  viewed: ReadonlySet<string>;
  filter: string;
}) {
  const shown = files.filter((file) =>
    file.filename.toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <nav className="pr-tree" aria-label="Changed files">
      <h2>
        <FilesIcon />
        {files.length} {files.length === 1 ? "file" : "files"}
      </h2>
      {groupFiles(shown).map((group) => (
        <div className="pr-tree-group" key={group.dir || "/"}>
          {group.dir && <div className="pr-tree-dir">{group.dir}/</div>}
          <ul>
            {group.files.map((file) => (
              <li key={file.filename}>
                <a
                  href={`#${fileAnchor(file.filename)}`}
                  className={viewed.has(file.filename) ? "viewed" : undefined}
                  onClick={(event) => {
                    event.preventDefault();
                    document
                      .getElementById(fileAnchor(file.filename))
                      ?.scrollIntoView({ block: "start", behavior: "smooth" });
                  }}
                >
                  <span className={`pr-file-dot ${file.status}`} />
                  <span className="pr-tree-name">
                    {file.filename.split("/").pop()}
                  </span>
                  <span className="pr-tree-stat">
                    <span className="a">+{file.additions}</span>
                    <span className="d">−{file.deletions}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function diffLines(patch: string) {
  let left = 0,
    right = 0;
  return patch
    .replace(/\n$/, "")
    .split("\n")
    .map((text) => {
      const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
      if (hunk) {
        left = Number(hunk[1]);
        right = Number(hunk[2]);
        return { text, kind: "hunk", left: null, right: null };
      }
      if (text.startsWith("\\"))
        return { text, kind: "hunk", left: null, right: null };
      if (text.startsWith("+"))
        return { text, kind: "add", left: null, right: right++ };
      if (text.startsWith("-"))
        return { text, kind: "remove", left: left++, right: null };
      return { text, kind: "context", left: left++, right: right++ };
    });
}

const FILE_STATUS: Record<string, string> = {
  added: "A",
  removed: "D",
  modified: "M",
  renamed: "R",
  copied: "C",
  changed: "M",
};

function DiffFile({
  file,
  viewed,
  onViewed,
  onLine,
}: {
  file: PrFile;
  viewed: boolean;
  onViewed: () => void;
  onLine?: (line: LineTarget) => void;
}) {
  const cut = file.filename.lastIndexOf("/");
  // Viewing a file folds it, as on GitHub; un-viewing unfolds it again.
  const [expanded, setExpanded] = useState(!viewed);
  useEffect(() => setExpanded(!viewed), [viewed]);
  const bodyId = `${fileAnchor(file.filename)}-diff`;
  return (
    <section
      className={expanded ? "pr-box pr-diff open" : "pr-box pr-diff"}
      id={fileAnchor(file.filename)}
      aria-label={file.filename}
    >
      <div className="pr-diff-head">
        <button
          type="button"
          className="pr-diff-toggle"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => setExpanded((was) => !was)}
        >
          <ChevronGlyph className="pr-diff-chev" />
          <span
            className={`pr-file-status ${file.status}`}
            title={file.status}
            aria-label={file.status}
            role="img"
          >
            {FILE_STATUS[file.status] ?? "M"}
          </span>
          <code>
            {cut >= 0 && (
              <span className="pr-file-dir">
                {file.filename.slice(0, cut + 1)}
              </span>
            )}
            {file.filename.slice(cut + 1)}
          </code>
          <DiffStat additions={file.additions} deletions={file.deletions} />
        </button>
        <label>
          <input type="checkbox" checked={viewed} onChange={onViewed} /> Viewed
        </label>
      </div>
      {expanded && (
        <div id={bodyId}>
          {file.previous_filename && (
            <p className="pr-file-label">
              Renamed from {file.previous_filename}
            </p>
          )}
          {file.patch ? (
            <div className="pr-diff-scroll">
              {diffLines(file.patch).map((line, i) => (
                <div className={`pr-diff-line ${line.kind}`} key={i}>
                  <span>{line.left}</span>
                  <span>{line.right}</span>
                  <button
                    disabled={!onLine || line.kind === "hunk"}
                    aria-label={`Comment on ${file.filename} line ${line.right ?? line.left}`}
                    onClick={() =>
                      onLine?.({
                        path: file.filename,
                        line: (line.right ?? line.left)!,
                        side: line.right === null ? "LEFT" : "RIGHT",
                      })
                    }
                  >
                    +
                  </button>
                  <code>{line.text}</code>
                </div>
              ))}
            </div>
          ) : (
            <p className="pr-prose">
              Binary file or diff unavailable.{" "}
              <a href={file.blob_url} target="_blank" rel="noreferrer">
                View file on GitHub ↗
              </a>
            </p>
          )}
        </div>
      )}
    </section>
  );
}
