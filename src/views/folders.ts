//! Registered folders, live from the host (#16).
//!
//! `folder/list` already returns each folder with the threads under it, so this
//! is a rename from wire shape to prop shape and nothing more — no assembling
//! a join in the renderer, no second source of truth for what a folder is.
//!
//! `folders` stays `null` until the host has answered. That is not the same as
//! "no folders": a preview build, a unit test, or a host that has not started
//! yet all have no answer, and the shell keeps rendering its own fixtures until
//! one arrives. An empty array *is* an answer — a fresh install with nothing
//! registered — and the sidebar says so.

import { useCallback, useEffect, useRef, useState } from "react";

import {
  INBOX_RESURFACE,
  THREAD_CHANGED,
  type FolderListResult,
  type FolderRegisterParams,
  type FolderThreadView,
  type FolderUpdateParams,
  type FolderView,
  type HostClient,
  type ThreadChangedParams,
  type ThreadOverlayState,
  type ThreadStateResult,
} from "../host";
import type {
  FolderWithThreads,
  ThreadState,
  ThreadSummary,
} from "../components/types";

export function folderRows(result: FolderListResult): FolderWithThreads[] {
  return result.folders.map(folderRow);
}

export function folderRow(folder: FolderView): FolderWithThreads {
  return {
    id: folder.folderId,
    name: folder.name,
    path: folder.path,
    cwd: folder.cwd,
    isGit: folder.isGit,
    repo: folder.origin?.repo,
    setupCommand: folder.setupCommand,
    filesToCopy: folder.filesToCopy,
    threads: folder.threads.map(threadRow),
  };
}

export function normalizeHarnesses(
  primary: string,
  listed?: readonly string[],
): string[] {
  const result: string[] = [];
  for (const id of listed ?? []) {
    const trimmed = id.trim();
    if (trimmed && !result.includes(trimmed)) result.push(trimmed);
  }
  const main = primary.trim();
  if (main && !result.includes(main)) result.unshift(main);
  return result;
}

export function normalizeBotIds(
  botId: string | null | undefined,
  listed?: readonly string[],
): string[] {
  const result: string[] = [];
  if (botId?.trim()) result.push(botId.trim());
  for (const id of listed ?? []) {
    const trimmed = id.trim();
    if (trimmed && !result.includes(trimmed)) result.push(trimmed);
  }
  return result;
}

export function threadRow(thread: FolderThreadView): ThreadSummary {
  const botId = thread.botId ?? null;
  return {
    id: thread.threadId,
    folderId: thread.folderId ?? null,
    botId,
    botIds: normalizeBotIds(botId, thread.botIds),
    harnessId: thread.harnessId,
    harnesses: normalizeHarnesses(thread.harnessId, thread.harnesses),
    title: thread.title,
    state: threadOverlayState(thread.state),
    foldPolicy: thread.foldPolicy,
    runState: thread.runState ?? null,
    preview: thread.preview,
  };
}

/** Every thread the sidebar is currently showing, flat — what the main pane
    looks a selected thread up in. */
export function allThreads(
  folders: readonly FolderWithThreads[],
  extra: readonly ThreadSummary[] = [],
): ThreadSummary[] {
  const seen = new Set<string>();
  const combined: ThreadSummary[] = [];
  for (const thread of [
    ...folders.flatMap((folder) => folder.threads),
    ...extra,
  ]) {
    if (seen.has(thread.id)) continue;
    seen.add(thread.id);
    combined.push(thread);
  }
  return combined;
}

export type DropScope = "active" | "archived" | "all";

export interface DropThreadOptions {
  /**
   * Monotonic lifecycle epoch captured before issuing the RPC that motivates
   * this drop. If an authoritative host notification (or local upsert) for the
   * dropped scope arrived after `ifNotSupersededSince`, that scope is skipped
   * so stale RPC responses cannot suppress newer host state.
   */
  ifNotSupersededSince?: number;
}

export interface RegisteredFolders {
  /** `null` until the host answers; `[]` means nothing is registered yet. */
  folders: FolderWithThreads[] | null;
  /** Active and resurfaced non-standing threads without a registered folder (JAB-017). */
  unfolderedThreads: ThreadSummary[];
  /** Archived non-standing threads, foldered or unfoldered (JAB-018). */
  archivedThreads: ThreadSummary[];
  /** Why the last load failed, for the row that would otherwise be blank. */
  error: string | null;
  reload: () => void;
  /** Resolves with the new folder, or throws the host's error — the modal
      needs the difference between "already registered" and "no such path". */
  register: (params: FolderRegisterParams) => Promise<FolderView>;
  /**
   * Edit a registered folder (#16).
   *
   * `folder/update` has been routed and handled since #16 — name, setup
   * command, files-to-copy, and a `refresh` that asks git again — and had no
   * caller anywhere in `src/`. So a setup command typed once at registration
   * could never be corrected, and a wrong one silently produces half-built
   * worktrees every time (#23).
   *
   * Throws the host's error like `register`, because the modal has to keep the
   * draft and say what happened rather than close on a failure.
   */
  update: (params: FolderUpdateParams) => Promise<FolderView>;
  /** `thread/rename` (JAB-003). Resolves with the title the host stored, or
      throws its refusal so the rename card can stay open and say why. */
  rename: (threadId: string, title: string) => Promise<string>;
  /** Current monotonic lifecycle epoch. Capture before starting a lifecycle
      RPC and pass as `ifNotSupersededSince` to `dropThread` so notifications
      delivered before the RPC response resolves are never clobbered. */
  lifecycleEpoch: () => number;
  /** Immediately place a newly created or reopened thread into the sidebar
      ahead of the next `folder/list` round trip (JAB-017). */
  upsertThread: (thread: ThreadSummary) => void;
  /** Take a thread off the sidebar now, ahead of the re-list — a deleted,
      archived or folded row must not reappear for the length of a round
      trip (JAB-005). Siblings are untouched. Returns `true` when at least one
      requested scope was dropped, or `false` if superseded by a newer event. */
  dropThread: (
    threadId: string,
    scope?: DropScope,
    options?: DropThreadOptions,
  ) => boolean;
}

export function useFolders(client: HostClient | null): RegisteredFolders {
  const [folders, setFolders] = useState<FolderWithThreads[] | null>(null);
  const [unfolderedThreads, setUnfolderedThreads] = useState<ThreadSummary[]>(
    [],
  );
  const [archivedThreads, setArchivedThreads] = useState<ThreadSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Bumped to re-run the load: the sidebar has to redraw after a registration
  // or a new thread, and both happen outside this hook.
  const [generation, setGeneration] = useState(0);
  // Rows taken off the sidebar ahead of the host's re-list (`dropThread`).
  // Tracked separately for active vs archived lists so archiving a thread
  // suppresses stale active copies without hiding it from the Archived list.
  const droppedActive = useRef(new Set<string>());
  const droppedArchived = useRef(new Set<string>());
  // Monotonic sequence number for authoritative lifecycle notifications and
  // upserts, recorded per thread and per bucket (active vs archived) so a
  // notification emitted BEFORE an RPC response resolves (e.g. Desktop IPC
  // delivering `reopened` or `inbox/resurface` before `thread/archive` or
  // `thread/fold` returns) supersedes the stale post-RPC `dropThread`.
  const lifecycleSeq = useRef(0);
  const activeEventEpoch = useRef(new Map<string, number>());
  const archivedEventEpoch = useRef(new Map<string, number>());

  const lifecycleEpoch = useCallback(() => lifecycleSeq.current, []);

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    // The whole call is guarded, including the method lookup: a transport that
    // predates this method should leave the shell on its fixtures rather than
    // take the render down.
    (async () => client.listFolders())()
      .then((result) => {
        if (cancelled) return;
        const nextFolders = folderRows(result);
        const nextUnfoldered = (result.unfolderedThreads ?? []).map(threadRow);
        const nextArchived = (result.archivedThreads ?? []).map(threadRow);
        const filteredActive = withoutDroppedActive(
          nextFolders,
          nextUnfoldered,
          droppedActive.current,
        );
        setFolders(filteredActive.folders);
        setUnfolderedThreads(filteredActive.unfoldered);
        setArchivedThreads(
          withoutDroppedThreads(nextArchived, droppedArchived.current),
        );
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [client, generation]);

  const reload = useCallback(() => setGeneration((n) => n + 1), []);

  // Keep open rails live when the host creates a thread (e.g., Chief spawning
  // a code session or another client opening one) or changes participating
  // harnesses/bots via handoffs (JAB-017, JAB-018, JAB-019).
  useEffect(() => {
    if (!client || typeof client.onNotification !== "function") return;
    try {
      return client.onNotification((notification) => {
        if (
          notification.method === THREAD_CHANGED ||
          notification.method === INBOX_RESURFACE
        ) {
          reconcileDroppedOnNotification(
            notification.method,
            notification.params,
            droppedActive.current,
            droppedArchived.current,
            activeEventEpoch.current,
            archivedEventEpoch.current,
            () => {
              lifecycleSeq.current += 1;
              return lifecycleSeq.current;
            },
          );
          reload();
        }
      });
    } catch {
      return;
    }
  }, [client, reload]);

  const register = useCallback(
    async (params: FolderRegisterParams) => {
      if (!client) throw new Error("No host connection.");
      const folder = await client.registerFolder(params);
      setFolders((rows) => [
        ...(rows ?? []).filter((row) => row.id !== folder.folderId),
        folderRow(folder),
      ]);
      reload();
      return folder;
    },
    [client, reload],
  );

  const update = useCallback(
    async (params: FolderUpdateParams) => {
      if (!client) throw new Error("No host connection.");
      const folder = await client.updateFolder(params);
      reload();
      return folder;
    },
    [client, reload],
  );

  const rename = useCallback(
    async (threadId: string, title: string) => {
      if (!client) throw new Error("No host connection.");
      const state = await client.renameThread({ threadId, title });
      // The row takes the host's spelling (trimmed) on the click, not on the
      // next re-list.
      setFolders((rows) => patchThread(rows, threadId, { title: state.title }));
      setUnfolderedThreads((rows) =>
        patchThreadList(rows, threadId, { title: state.title }),
      );
      setArchivedThreads((rows) =>
        patchThreadList(rows, threadId, { title: state.title }),
      );
      reload();
      return state.title;
    },
    [client, reload],
  );

  const upsertThread = useCallback((thread: ThreadSummary) => {
    if (thread.state === "archived") {
      droppedArchived.current.delete(thread.id);
      lifecycleSeq.current += 1;
      archivedEventEpoch.current.set(thread.id, lifecycleSeq.current);
      setArchivedThreads((rows) => [
        thread,
        ...rows.filter((row) => row.id !== thread.id),
      ]);
      return;
    }
    droppedActive.current.delete(thread.id);
    lifecycleSeq.current += 1;
    activeEventEpoch.current.set(thread.id, lifecycleSeq.current);
    setArchivedThreads((rows) => rows.filter((row) => row.id !== thread.id));
    if (thread.folderId) {
      setFolders((rows) => {
        if (!rows) return rows;
        const found = rows.some((folder) => folder.id === thread.folderId);
        if (!found) return rows;
        return rows.map((folder) =>
          folder.id === thread.folderId
            ? {
                ...folder,
                threads: [
                  thread,
                  ...folder.threads.filter((row) => row.id !== thread.id),
                ],
              }
            : folder,
        );
      });
      setUnfolderedThreads((rows) =>
        rows.filter((row) => row.id !== thread.id),
      );
      return;
    }
    setUnfolderedThreads((rows) => [
      thread,
      ...rows.filter((row) => row.id !== thread.id),
    ]);
  }, []);

  const dropThread = useCallback(
    (
      threadId: string,
      scope: DropScope = "all",
      options?: DropThreadOptions,
    ): boolean => {
      const since = options?.ifNotSupersededSince;
      let dropped = false;
      if (scope === "active" || scope === "all") {
        const latestActive = activeEventEpoch.current.get(threadId) ?? 0;
        if (since === undefined || latestActive <= since) {
          droppedActive.current.add(threadId);
          setFolders((rows) => removeThread(rows, threadId));
          setUnfolderedThreads((rows) =>
            rows.filter((row) => row.id !== threadId),
          );
          dropped = true;
        }
      }
      if (scope === "archived" || scope === "all") {
        const latestArchived = archivedEventEpoch.current.get(threadId) ?? 0;
        if (since === undefined || latestArchived <= since) {
          droppedArchived.current.add(threadId);
          setArchivedThreads((rows) =>
            rows.filter((row) => row.id !== threadId),
          );
          dropped = true;
        }
      }
      return dropped;
    },
    [],
  );

  return {
    folders,
    unfolderedThreads,
    archivedThreads,
    error,
    reload,
    register,
    update,
    rename,
    lifecycleEpoch,
    upsertThread,
    dropThread,
  };
}

/**
 * Reconcile optimistic drop guards with authoritative host lifecycle events.
 *
 * If a thread is locally dropped (e.g. archived or folded) and then reopened
 * or resurfaced by the host before an intermediate `folder/list` snapshot
 * omitting it was observed, the drop guard would otherwise suppress the fresh
 * active row returned by the subsequent reload. Recording the monotonic event
 * epoch per thread and bucket also guards the reverse ordering where Desktop
 * IPC delivers the notification *before* the fold/archive RPC resolves.
 */
function reconcileDroppedOnNotification(
  method: string,
  params: unknown,
  droppedActive: Set<string>,
  droppedArchived: Set<string>,
  activeEventEpoch: Map<string, number>,
  archivedEventEpoch: Map<string, number>,
  nextEpoch: () => number,
): void {
  if (method === INBOX_RESURFACE) {
    const threadId = (params as { threadId?: string } | undefined)?.threadId;
    if (threadId) {
      droppedActive.delete(threadId);
      activeEventEpoch.set(threadId, nextEpoch());
    }
    return;
  }
  if (method !== THREAD_CHANGED) return;
  const change = params as
    (ThreadChangedParams & { state?: string }) | undefined;
  const threadId = change?.threadId;
  if (!threadId) return;
  const kind = change.kind?.toLowerCase();
  const state = change.state?.toLowerCase();
  if (
    kind === "reopened" ||
    kind === "opened" ||
    kind === "resurfaced" ||
    kind === "unarchived" ||
    state === "active" ||
    state === "resurfaced" ||
    state === "waiting"
  ) {
    droppedActive.delete(threadId);
    activeEventEpoch.set(threadId, nextEpoch());
  } else if (kind === "archived" || state === "archived") {
    droppedArchived.delete(threadId);
    archivedEventEpoch.set(threadId, nextEpoch());
  }
}

/**
 * A fresh list with the dropped rows still held off it. An id the host has
 * stopped listing is released from `dropped` — the host has caught up.
 */
export function withoutDropped(
  rows: FolderWithThreads[],
  dropped: Set<string>,
): FolderWithThreads[] {
  return withoutDroppedActive(rows, [], dropped).folders;
}

function withoutDroppedActive(
  rows: FolderWithThreads[],
  unfoldered: ThreadSummary[],
  dropped: Set<string>,
): { folders: FolderWithThreads[]; unfoldered: ThreadSummary[] } {
  if (dropped.size === 0) return { folders: rows, unfoldered };
  const listed = new Set([
    ...rows.flatMap((f) => f.threads.map((t) => t.id)),
    ...unfoldered.map((t) => t.id),
  ]);
  for (const id of [...dropped]) {
    if (!listed.has(id)) dropped.delete(id);
  }
  if (dropped.size === 0) return { folders: rows, unfoldered };
  return {
    folders: rows.map((folder) => ({
      ...folder,
      threads: folder.threads.filter((thread) => !dropped.has(thread.id)),
    })),
    unfoldered: unfoldered.filter((thread) => !dropped.has(thread.id)),
  };
}

function withoutDroppedThreads(
  rows: ThreadSummary[],
  dropped: Set<string>,
): ThreadSummary[] {
  if (dropped.size === 0) return rows;
  const listed = new Set(rows.map((row) => row.id));
  for (const id of [...dropped]) {
    if (!listed.has(id)) dropped.delete(id);
  }
  if (dropped.size === 0) return rows;
  return rows.filter((row) => !dropped.has(row.id));
}

function patchThreadList(
  rows: ThreadSummary[],
  threadId: string,
  patch: Partial<ThreadSummary>,
): ThreadSummary[] {
  if (!rows.some((thread) => thread.id === threadId)) return rows;
  return rows.map((thread) =>
    thread.id === threadId ? { ...thread, ...patch } : thread,
  );
}

/** The same folder list with one thread's fields replaced. */
export function patchThread(
  rows: FolderWithThreads[] | null,
  threadId: string,
  patch: Partial<ThreadSummary>,
): FolderWithThreads[] | null {
  if (!rows) return rows;
  return rows.map((folder) =>
    folder.threads.some((thread) => thread.id === threadId)
      ? {
          ...folder,
          threads: folder.threads.map((thread) =>
            thread.id === threadId ? { ...thread, ...patch } : thread,
          ),
        }
      : folder,
  );
}

/** The same folder list without one thread, siblings untouched. */
export function removeThread(
  rows: FolderWithThreads[] | null,
  threadId: string,
): FolderWithThreads[] | null {
  if (!rows) return rows;
  return rows.map((folder) =>
    folder.threads.some((thread) => thread.id === threadId)
      ? {
          ...folder,
          threads: folder.threads.filter((thread) => thread.id !== threadId),
        }
      : folder,
  );
}

/** Preserve archived/folded/resurfaced from wire `ThreadOverlayState`. */
function threadOverlayState(state: ThreadOverlayState): ThreadState {
  if (state === "resurfaced" || state === "archived" || state === "folded") {
    return state;
  }
  return "active";
}

/**
 * A thread the folder list does not know about, resolved from the host.
 *
 * The shell decides "is this the host's thread?" by flattening `folder/list`,
 * and `folder_list` only walks folder rows — so a thread whose `folder_id` is
 * null is invisible to it. When that rule was written no such thread existed.
 * One does now: `open_standing_thread` gives every bot a standing thread with
 * no folder, and a folded one surfaces in the Inbox like any other.
 *
 * Clicking that card used to land on "That thread is gone. Check the Inbox.",
 * and folding or archiving it dispatched to the mock reducer instead of the
 * host — so the row moved on screen while the permissions, runs and process
 * behind it were untouched.
 *
 * Resolved one id at a time rather than by listing every bot's thread up
 * front: the id in hand is the one the user is looking at, and asking about it
 * costs one call the moment it is needed instead of a call per bot on every
 * load.
 *
 * `null` while it resolves and for anything the host does not know, which
 * leaves every existing fixture path exactly as it was.
 */
export function useHostThread(
  client: HostClient | null,
  threadId: string | null,
  known: boolean,
): ThreadSummary | null {
  const [thread, setThread] = useState<ThreadSummary | null>(null);
  const [refreshEpoch, setRefreshEpoch] = useState(0);

  useEffect(() => {
    if (!client || !threadId || known) return;
    if (typeof client.onNotification !== "function") return;
    try {
      return client.onNotification((notification) => {
        if (notification.method !== THREAD_CHANGED) return;
        const params = notification.params as ThreadChangedParams | undefined;
        if (params?.threadId === threadId) {
          setRefreshEpoch((n) => n + 1);
        }
      });
    } catch {
      return;
    }
  }, [client, threadId, known]);

  useEffect(() => {
    // Nothing to ask about, or the folder list already has it.
    if (!client || !threadId || known) {
      setThread(null);
      return;
    }
    if (typeof client.threadState !== "function") return;
    let cancelled = false;
    client
      .threadState({ threadId })
      .then((state) => {
        if (cancelled) return;
        if (state.state === "deleted" || Boolean(state.deletedAt)) {
          setThread(null);
          return;
        }
        setThread(threadRowFromState(state));
      })
      .catch(() => {
        // A thread the host does not have is a real answer, not a failure:
        // it is a fixture row, or one that has been deleted. Staying null
        // keeps the existing behaviour for both.
        if (!cancelled) setThread(null);
      });
    return () => {
      cancelled = true;
    };
  }, [client, threadId, known, refreshEpoch]);

  return thread;
}

/** `thread/state` in the shape the sidebar and the thread view already read. */
export function threadRowFromState(state: ThreadStateResult): ThreadSummary {
  const overlay: ThreadState =
    state.state === "folded" ||
    state.state === "resurfaced" ||
    state.state === "archived"
      ? state.state
      : "active";
  const botId = state.botId ?? null;
  const handoffBots = state.handoff?.fromBotId ? [state.handoff.fromBotId] : [];
  return {
    id: state.threadId,
    folderId: state.folderId ?? null,
    botId,
    botIds: normalizeBotIds(botId, handoffBots),
    harnessId: state.harnessId,
    harnesses: normalizeHarnesses(state.harnessId, state.harnesses),
    title: state.title,
    state: overlay,
    foldPolicy: state.foldPolicy,
    runState: state.latestRun?.state ?? null,
  };
}
