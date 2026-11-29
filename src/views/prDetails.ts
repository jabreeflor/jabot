import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { HostClient } from "../host";
import type {
  PrAuthor,
  PrFile,
  PrTarget,
  PrWorkspace,
} from "../host/prWorkspace";

export const PR_DETAIL_REFRESH_MS = 30_000;
/** Big enough that the rows the board reads ahead all stay enriched. */
export const PR_DETAIL_CACHE_MAX = 8;

/**
 * Detail reads are expensive GitHub requests, while navigating back to the PR
 * board destroys the workspace component. Keep the last good answer per host
 * client so reopening a PR can paint immediately and revalidate in the
 * background. The WeakMap gives the cache the same lifetime as the connection.
 */
const detailCache = new WeakMap<HostClient, Map<string, PrWorkspace>>();

function cacheKey({ repo, number, host }: PrTarget): string {
  return `${host}:${repo}#${number}`;
}

function cachedDetail(
  client: HostClient | null,
  target: PrTarget,
): PrWorkspace | null {
  if (!client) return null;
  const clientCache = detailCache.get(client);
  const key = cacheKey(target);
  const detail = clientCache?.get(key) ?? null;
  if (detail && clientCache) {
    clientCache.delete(key);
    clientCache.set(key, detail);
  }
  return detail;
}

function rememberDetail(
  client: HostClient,
  target: PrTarget,
  detail: PrWorkspace,
): void {
  let clientCache = detailCache.get(client);
  if (!clientCache) {
    clientCache = new Map();
    detailCache.set(client, clientCache);
  }
  const key = cacheKey(target);
  clientCache.delete(key);
  clientCache.set(key, detail);
  while (clientCache.size > PR_DETAIL_CACHE_MAX) {
    const oldest = clientCache.keys().next().value;
    if (oldest === undefined) break;
    clientCache.delete(oldest);
  }
  cacheVersion += 1;
  for (const listener of listeners) listener();
}

/*
 * The board reads labels, reviewers and comment counts out of this cache —
 * `pr/list` and `pr/mine` do not carry them, and a detail read per row would
 * be several GitHub calls each. So a row fills in once its PR has been read
 * ahead or hovered, and these let it notice.
 */
let cacheVersion = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Re-renders the caller whenever any detail lands in the cache. */
export function usePrDetailCacheVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => cacheVersion,
    () => cacheVersion,
  );
}

/** A cached detail, without counting as a use for the LRU. */
export function peekPrDetail(
  client: HostClient | null | undefined,
  target: PrTarget,
): PrWorkspace | null {
  if (!client) return null;
  return detailCache.get(client)?.get(cacheKey(target)) ?? null;
}

/**
 * Reads already on the wire, per client. A prefetch and the workspace that
 * opens a moment later share one request instead of asking GitHub twice.
 */
const inFlight = new WeakMap<HostClient, Map<string, Promise<PrWorkspace>>>();

/** Read a PR's detail, joining a request that is already running for it. */
function fetchDetail(
  client: HostClient,
  target: PrTarget,
): Promise<PrWorkspace> {
  let clientFlights = inFlight.get(client);
  if (!clientFlights) {
    clientFlights = new Map();
    inFlight.set(client, clientFlights);
  }
  const key = cacheKey(target);
  const running = clientFlights.get(key);
  if (running) return running;
  const flights = clientFlights;
  const request = Promise.resolve()
    .then(() => client.pullRequestDetail(target))
    .then((detail) => {
      rememberDetail(client, target, detail);
      return detail;
    })
    .finally(() => flights.delete(key));
  flights.set(key, request);
  return request;
}

/**
 * Warm the cache for a PR the user is about to open, the way github.com
 * prefetches a link on hover. Opening it then paints at once from the cache
 * and only revalidates. Does nothing for a PR already cached or on its way,
 * and never throws: a failed prefetch just means the open does the read.
 */
export function prefetchPrDetail(
  client: HostClient | null | undefined,
  target: PrTarget,
): void {
  if (!client) return;
  if (detailCache.get(client)?.has(cacheKey(target))) return;
  fetchDetail(client, target).catch(() => undefined);
}

/** Where a board row's PR lives, as the detail read addresses it. */
export function prTarget(pr: {
  repo: string;
  number: number;
  url: string;
}): PrTarget {
  let host = "github.com";
  try {
    host = new URL(pr.url).hostname || host;
  } catch {
    // A row linked from a malformed URL still opens on github.com.
  }
  return { repo: pr.repo, number: pr.number, host };
}

export function prWorkspaceError(error: unknown): string {
  if (error && typeof error === "object" && "data" in error) {
    const data = error.data as { detail?: string } | undefined;
    if (data?.detail) return data.detail;
  }
  return error instanceof Error ? error.message : String(error);
}

/** Keep the visible PR live without replacing a commit the user is reviewing. */
export function usePrDetails(
  client: HostClient | null,
  { repo, number, host }: PrTarget,
  writing: { readonly current: boolean },
) {
  const target = useMemo(() => ({ repo, number, host }), [repo, number, host]);
  const [data, setData] = useState<PrWorkspace | null>(() =>
    cachedDetail(client, target),
  );
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [pendingHead, setPendingHead] = useState<string | null>(null);
  const runner = useRef<(() => Promise<void>) | null>(null);
  const refresh = useCallback(async () => {
    await runner.current?.();
  }, []);

  useEffect(() => {
    const cached = cachedDetail(client, target);
    setData(cached);
    setPendingHead(null);
    setRefreshError(null);
    setLoading(false);
    setRefreshing(false);
    if (!client) return;
    let active = true;
    let current = cached;
    let running: Promise<void> | null = null;

    async function read(background = false): Promise<void> {
      if (!active || (background && (document.hidden || writing.current)))
        return;
      // Focus, visibility and timer events share one request. An explicit reload
      // waits for that request, then reads again (also after a completed write).
      if (running) {
        if (background) return;
        await running;
        if (active) await read();
        return;
      }
      // Automatic revalidation is intentionally invisible: current data stays
      // interactive and the explicit Refresh control does not flash or disable
      // itself for timer, focus, or cache-warming reads.
      if (!background) {
        setLoading(true);
        setRefreshing(true);
      }
      running = (async () => {
        try {
          const next = background
            ? await Promise.resolve().then(() =>
                client!.pullRequestDetail(target),
              )
            : await fetchDetail(client!, target);
          if (!active || (background && writing.current)) return;
          setRefreshError(null);
          if (
            background &&
            current &&
            next.pr.head.sha !== current.pr.head.sha
          ) {
            // Never silently retarget an approval, merge confirmation, or line
            // comment to a different commit while the user is composing it.
            setPendingHead(next.pr.head.sha);
            return;
          }
          current = next;
          rememberDetail(client!, target, next);
          setData(next);
          setPendingHead(null);
        } catch (error) {
          if (active && !(background && writing.current)) {
            setRefreshError(prWorkspaceError(error));
          }
        } finally {
          running = null;
          if (active) {
            if (!background) {
              setLoading(false);
              setRefreshing(false);
            }
          }
        }
      })();
      await running;
    }

    const tick = () => {
      void read(true);
    };
    runner.current = () => read();
    void read(cached !== null);
    const timer = window.setInterval(tick, PR_DETAIL_REFRESH_MS);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      active = false;
      runner.current = null;
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [client, target, writing]);

  return { data, loading, refreshing, refreshError, pendingHead, refresh };
}

// ---------------------------------------------------------------------------
// Derivations the GitHub-style views draw from one detail answer. Pure, so the
// rules — which review wins, what counts as a failed check — are tested here
// and not through the DOM.

export type CheckTone = "passing" | "failing" | "pending" | "skipped";

export interface PrCheckItem {
  key: string;
  name: string;
  /** The app or description under the name: "GitHub Actions", "Build OK". */
  detail?: string;
  tone: CheckTone;
  /** GitHub's own word for it — success, timed_out, in_progress… */
  word: string;
  url: string | null;
  durationMs: number | null;
}

const ORDER: Record<CheckTone, number> = {
  failing: 0,
  pending: 1,
  passing: 2,
  skipped: 3,
};

function runTone(status: string, conclusion: string | null): CheckTone {
  if (status !== "completed") return "pending";
  switch (conclusion) {
    case "success":
      return "passing";
    case "neutral":
    case "skipped":
    case "stale":
      return "skipped";
    case null:
      return "pending";
    default:
      // failure, cancelled, timed_out, action_required, startup_failure
      return "failing";
  }
}

function statusTone(state: string): CheckTone {
  if (state === "success") return "passing";
  if (state === "pending") return "pending";
  return "failing";
}

function span(from?: string | null, to?: string | null): number | null {
  if (!from || !to) return null;
  const ms = Date.parse(to) - Date.parse(from);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

/** Check runs and commit statuses as one list, the worst first. */
export function prChecks(data: PrWorkspace): PrCheckItem[] {
  const runs = (data.checks?.check_runs ?? []).map((run): PrCheckItem => ({
    key: `run-${run.id}`,
    name: run.name,
    detail: run.app?.name,
    tone: runTone(run.status, run.conclusion),
    word: (run.conclusion ?? run.status).replace(/_/g, " "),
    url: run.html_url,
    durationMs: span(run.started_at, run.completed_at),
  }));
  const statuses = (data.statuses?.statuses ?? []).map(
    (status): PrCheckItem => ({
      key: `status-${status.id}`,
      name: status.context,
      detail: status.description ?? undefined,
      tone: statusTone(status.state),
      word: status.state,
      url: status.target_url,
      durationMs: null,
    }),
  );
  return [...runs, ...statuses].sort(
    (a, b) => ORDER[a.tone] - ORDER[b.tone] || a.name.localeCompare(b.name),
  );
}

export interface CheckSummary {
  passing: number;
  failing: number;
  pending: number;
  skipped: number;
  total: number;
  /** The one word for the rollup; `none` when nothing reported. */
  tone: CheckTone | "none";
  headline: string;
  detail: string;
  /**
   * Some of the head commit's checks are missing from the answer — one of the
   * two endpoints failed, or GitHub had more than one page of them. A partial
   * rollup can still say "failed" (a failure seen is a failure), but it never
   * says "passed": the checks it could not see may be the red ones.
   */
  partial: boolean;
  /** Why the rollup is partial, in a sentence; absent when it is complete. */
  partialReason?: string;
}

/** What `summarizeChecks` needs to know about the checks it was not shown. */
export interface CheckCompleteness {
  /** An endpoint failed outright; its checks are unknown. */
  error?: string | null;
  /** GitHub reported more checks than it returned. */
  truncated?: boolean;
}

/**
 * Whether a detail answer holds every check on its head commit.
 *
 * `checksError` is set when the check-runs or the combined-status read failed,
 * and that side is then `null` — so a lone green status can be all that is
 * left. `total_count` above the rows returned is GitHub saying there is
 * another page the host did not read.
 */
export function prCheckCompleteness(data: PrWorkspace): CheckCompleteness {
  const truncated =
    (data.checks?.total_count ?? 0) > (data.checks?.check_runs.length ?? 0) ||
    (data.statuses?.total_count ?? 0) > (data.statuses?.statuses.length ?? 0);
  return { error: data.checksError || null, truncated };
}

/** `prChecks` and `summarizeChecks` together, completeness included. */
export function prCheckRollup(data: PrWorkspace): {
  checks: PrCheckItem[];
  summary: CheckSummary;
} {
  const checks = prChecks(data);
  return {
    checks,
    summary: summarizeChecks(checks, prCheckCompleteness(data)),
  };
}

export function summarizeChecks(
  checks: readonly PrCheckItem[],
  completeness: CheckCompleteness = {},
): CheckSummary {
  const count = (tone: CheckTone) =>
    checks.filter((check) => check.tone === tone).length;
  const passing = count("passing");
  const failing = count("failing");
  const pending = count("pending");
  const skipped = count("skipped");
  const total = checks.length;
  const parts = [
    failing && `${failing} failing`,
    pending && `${pending} in progress`,
    passing && `${passing} successful`,
    skipped && `${skipped} skipped`,
  ].filter(Boolean);
  const counted = parts.join(", ");
  const partialReason = completeness.error
    ? "Some checks could not be loaded."
    : completeness.truncated
      ? "GitHub returned only the first page of checks."
      : undefined;
  const partial = partialReason !== undefined;
  const detail = partial
    ? [counted, partialReason].filter(Boolean).join(". ")
    : counted;
  const base = { passing, failing, pending, skipped, total, partial };
  const reason = partial ? { partialReason } : {};
  if (failing) {
    return {
      ...base,
      ...reason,
      tone: "failing",
      headline: failing === 1 ? "1 check failed" : `${failing} checks failed`,
      detail,
    };
  }
  if (partial) {
    // Nothing red among what came back, and part of it did not come back:
    // amber, never green, and never "No checks reported" either.
    return {
      ...base,
      ...reason,
      tone: "pending",
      headline: completeness.error
        ? "Checks could not be fully loaded"
        : "Not all checks are shown",
      detail: total === 0 ? (partialReason ?? "") : detail,
    };
  }
  if (total === 0) {
    return {
      ...base,
      tone: "none",
      headline: "No checks reported",
      detail: "Nothing ran against the head commit.",
    };
  }
  if (pending) {
    return {
      ...base,
      tone: "pending",
      headline: "Some checks haven’t completed yet",
      detail,
    };
  }
  return {
    ...base,
    tone: passing ? "passing" : "skipped",
    headline: passing ? "All checks have passed" : "All checks were skipped",
    detail,
  };
}

/** Login GitHub draws in place of a deleted account. */
export const GHOST_LOGIN = "ghost";

/** An author as something drawable — a deleted account becomes "ghost". */
export function accountOf(user: PrAuthor): {
  login: string;
  avatarUrl?: string;
  ghost: boolean;
} {
  if (!user || typeof user.login !== "string" || user.login === "")
    return { login: GHOST_LOGIN, ghost: true };
  return { login: user.login, avatarUrl: user.avatar_url, ghost: false };
}

/**
 * Whether two authors are the same live account. Two deleted accounts are not
 * known to be the same person, so a ghost never matches anybody.
 */
export function sameAccount(a: PrAuthor, b: PrAuthor): boolean {
  return !!a?.login && !!b?.login && a.login === b.login;
}

export type ReviewerState =
  "approved" | "changes_requested" | "commented" | "pending" | "dismissed";

export interface Reviewer {
  /** Unique per line: the login, or a per-review key for a deleted account. */
  key: string;
  login: string;
  avatarUrl?: string;
  state: ReviewerState;
}

/**
 * One line per reviewer, the way GitHub's sidebar folds a review history.
 *
 * A verdict outlives a later plain comment — approving and then saying
 * "nit: typo" is still an approval — but a newer verdict replaces an older one.
 * A reviewer who has been re-requested is waiting on again, whatever they said
 * before: that is what the re-request means.
 */
export function prReviewers(data: PrWorkspace): Reviewer[] {
  const out = new Map<string, Reviewer>();
  const ordered = [...data.reviews].sort((a, b) =>
    (a.submitted_at ?? "").localeCompare(b.submitted_at ?? ""),
  );
  for (const review of ordered) {
    // A deleted account's review still happened, but nobody can be asked
    // again or matched against later verdicts: it gets a line of its own.
    if (sameAccount(review.user, data.pr.user)) continue;
    const who = accountOf(review.user);
    const key = who.ghost ? `${GHOST_LOGIN}#${review.id}` : who.login;
    const state = reviewWord(review.state);
    const previous = out.get(key);
    if (state === "commented" && previous && previous.state !== "commented")
      continue;
    out.set(key, { key, login: who.login, avatarUrl: who.avatarUrl, state });
  }
  for (const user of data.pr.requested_reviewers ?? []) {
    if (!user?.login) continue;
    out.set(user.login, {
      key: user.login,
      login: user.login,
      avatarUrl: user.avatar_url,
      state: "pending",
    });
  }
  return [...out.values()];
}

function reviewWord(state?: string): ReviewerState {
  switch (state) {
    case "APPROVED":
      return "approved";
    case "CHANGES_REQUESTED":
      return "changes_requested";
    case "DISMISSED":
      return "dismissed";
    case "PENDING":
      return "pending";
    default:
      return "commented";
  }
}

/** Everybody who has touched the PR, author first, each once. */
export function prParticipants(data: PrWorkspace): PrUserLite[] {
  const seen = new Map<string, PrUserLite>();
  const add = (user: PrAuthor) => {
    const who = accountOf(user);
    if (seen.has(who.login)) return;
    seen.set(who.login, { login: who.login, avatarUrl: who.avatarUrl });
  };
  add(data.pr.user);
  for (const item of [...data.comments, ...data.reviews, ...data.inline]) {
    add(item.user);
  }
  for (const user of data.pr.assignees ?? []) add(user);
  return [...seen.values()];
}

export interface PrUserLite {
  login: string;
  avatarUrl?: string;
}

/** Comments a person wrote: issue comments, review bodies, line comments. */
export function prCommentCount(data: PrWorkspace): number {
  return (
    data.comments.length +
    data.inline.length +
    data.reviews.filter((review) => review.body?.trim()).length
  );
}

/** "45s", "3m 12s", "1h 4m" — a check's wall time. */
export function formatDuration(ms: number | null): string {
  if (ms === null) return "";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    const rest = seconds % 60;
    return rest ? `${minutes}m ${rest}s` : `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

/** GitHub's relative phrasing: "just now", "5 minutes ago", "last week". */
export function timeAgo(iso: string | null | undefined, now = new Date()) {
  if (!iso) return "";
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const seconds = Math.max(0, Math.round((now.getTime() - then) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60)
    return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 14) return "last week";
  if (days < 30) return `${Math.round(days / 7)} weeks ago`;
  const months = Math.round(days / 30);
  if (months <= 1) return "last month";
  if (months < 12) return `${months} months ago`;
  const years = Math.round(days / 365);
  return years <= 1 ? "last year" : `${years} years ago`;
}

/**
 * GitHub's five diffstat squares. Each is green, red or empty in proportion
 * to the change, and a change with any additions keeps at least one green.
 */
export function diffBlocks(
  additions: number,
  deletions: number,
  count = 5,
): ("add" | "del" | "none")[] {
  const total = additions + deletions;
  if (total === 0) return Array<"none">(count).fill("none");
  // GitHub scales small changes down rather than painting all five boxes.
  const filled = total < count ? total : count;
  let add = Math.round((additions / total) * filled);
  if (additions > 0 && add === 0) add = 1;
  if (deletions > 0 && add === filled) add = filled - 1;
  const del = filled - add;
  return [
    ...Array<"add">(add).fill("add"),
    ...Array<"del">(del).fill("del"),
    ...Array<"none">(count - filled).fill("none"),
  ];
}

export interface FileGroup {
  dir: string;
  files: PrFile[];
}

/** Changed files folded by directory, the shape of GitHub's file tree. */
export function groupFiles(files: readonly PrFile[]): FileGroup[] {
  const groups = new Map<string, PrFile[]>();
  for (const file of files) {
    const cut = file.filename.lastIndexOf("/");
    const dir = cut < 0 ? "" : file.filename.slice(0, cut);
    groups.set(dir, [...(groups.get(dir) ?? []), file]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dir, grouped]) => ({ dir, files: grouped }));
}

/**
 * The DOM id a file's diff is drawn under, so the tree can jump to it.
 *
 * Injective, so two paths never share an id: letters, digits and `_` stay as
 * they are and every other character — `-` included — becomes `-<hex>-`, its
 * code point between dashes. `src/a-b.ts` and `src/a/b.ts` therefore anchor
 * as `…a-2d-b…` and `…a-2f-b…`, where replacing punctuation with a dash made
 * both `pr-file-src-a-b-ts`. A dash always opens an escape and the next dash
 * closes it, so the encoding can be read back unambiguously.
 */
export function fileAnchor(filename: string): string {
  let out = "";
  for (const char of filename) {
    out += /^[A-Za-z0-9_]$/.test(char)
      ? char
      : `-${char.codePointAt(0)!.toString(16)}-`;
  }
  return `pr-file-${out}`;
}

export interface CommitGroup<T> {
  day: string;
  commits: T[];
}

/** Commits under "Commits on Nov 27, 2026" headings, in push order. */
export function groupCommits<
  T extends { commit: { author: { date?: string } } },
>(commits: readonly T[]): CommitGroup<T>[] {
  const out: CommitGroup<T>[] = [];
  for (const commit of commits) {
    const date = commit.commit.author.date;
    const day = date
      ? new Date(date).toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : "Undated";
    const last = out[out.length - 1];
    if (last && last.day === day) last.commits.push(commit);
    else out.push({ day, commits: [commit] });
  }
  return out;
}

/** A GitHub avatar for a login, at the pixel size asked for. */
export function avatarFor(login: string, size = 40, url?: string): string {
  if (url) return `${url}${url.includes("?") ? "&" : "?"}s=${size}`;
  return `https://github.com/${encodeURIComponent(login)}.png?size=${size}`;
}
