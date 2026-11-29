//! The app shell: sidebar, one main view, and the overlays that float over both.
//! New Chat is a main view — an empty conversation — not a card over the chat.
//!
//! Two data sources meet here and they are deliberately separate. The *real*
//! host connection (#8) supplies who and where the host is, the registered
//! folders and the threads inside them (#16), the crew, its templates, the
//! tool chips and the harness cards (#17), and the Inbox — the cards, the
//! badge and what its buttons do (#22). What is left on `mock-host` is the
//! bot conversations and Chief's notices, which #24 owns.
//!
//! Where the two meet, the host wins *once it has answered*. A `null` folder
//! list is "the host has not said yet". Where there is no host to ask — a
//! preview build in a plain browser, a unit test — the shell keeps its
//! fixtures rather than blanking the sidebar. Inside the app it paints empty
//! instead: a fixture crew that flashes up and is then replaced by the real
//! one reads as data the user never entered (`hostedByApp`). An empty list is
//! an answer, and an empty sidebar is the right picture of a fresh install.
//!
//! Navigation, overlay state, and the leave animation live here because they are
//! the only state that spans the sidebar and the main pane.

import { invoke } from "@tauri-apps/api/core";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";

import {
  connectHost,
  HOST_DISCONNECTED,
  HOST_RECONNECTED,
  onNotificationActivated,
  type FolderRegisterParams,
  type HelloResult,
  type HostClient,
  HostRpcError,
} from "./host";
import { AddFolderModal } from "./components/AddFolderModal";
import { FolderSettingsModal } from "./components/FolderSettingsModal";
import { GithubSignInModal } from "./components/GithubSignInModal";
import { BotEditorModal } from "./components/BotEditorModal";
import { ScheduleEditorModal } from "./components/ScheduleEditorModal";
import { NewChatView } from "./components/NewChatView";
import { hostErrorText } from "./views/errors";
import { SettingsView } from "./views/SettingsView";
import {
  Sidebar,
  loadSidebarOpen,
  saveSidebarOpen,
} from "./components/Sidebar";
import { ThreadContextMenu } from "./components/ThreadContextMenu";
import { BotContextMenu } from "./components/BotContextMenu";
import type { MenuPosition } from "./components/ContextMenu";
import {
  ConfirmDeleteDialog,
  RenameThreadModal,
} from "./components/ThreadDialogs";
import { ReplacePinnedBotModal } from "./components/ReplacePinnedBotModal";
import {
  BOT_COLORS,
  type Bot,
  type BotColor,
  type BotDraft,
  type BotTemplate,
  FoldPolicy,
  HarnessCard,
  HostTarget,
  NewChatDraft,
  PullRequest,
  Selection,
  ThreadSummary,
} from "./components/types";
import { Onboarding } from "./onboarding/Onboarding";
import {
  loadOnboarding,
  saveOnboarding,
  type OnboardingProfile,
} from "./onboarding/state";
import { useCrew, useHarnessCatalog } from "./views/crew";
import {
  useBoard,
  useBoardLinkedThreads,
  type BoardLinkedThreads,
  type BoardState,
} from "./views/board";
import { usePullRequests, type PullRequests } from "./views/pulls";
import { useGithubAuth, type GithubAuth } from "./views/github";
import {
  useSchedules,
  type ScheduleDraft,
  type Schedules,
} from "./views/schedules";
import {
  allThreads,
  threadRowFromState,
  useFolders,
  useHostThread,
} from "./views/folders";
import { useThreadActions } from "./views/fold";
import { useInbox, type HostInbox } from "./views/inbox";
import { useDevices, type Devices } from "./views/devices";
import { useSettings, type Settings } from "./views/settings";
import { useHostTargets, type HostTargets } from "./views/targets";
import { CrossIcon } from "./components/Icon";
import { UpdateBanner } from "./components/UpdateBanner";
import { ChatView, LiveChatView } from "./views/ChatView";
import { asBotColor, blankBotDraft, isUnformedBot } from "./views/shape-bot";
import { BoardView } from "./views/BoardView";
import { InboxView } from "./views/InboxView";
import {
  buildNotificationFeed,
  collectUnreadTargetIds,
  summarizeNotificationFeed,
} from "./views/notifications";
import { PullRequestsView } from "./views/PullRequestsView";
import { SchedulesView } from "./views/SchedulesView";
import { LiveThreadView, ThreadView } from "./views/ThreadView";
import {
  BOT_TEMPLATES,
  HARNESSES,
  TOOL_CATALOG,
  hostedByApp,
  initialMockState,
  mockHostReducer,
  nextBotId,
  nextThreadId,
  noticeThreadId,
  openPrCount,
  sidebarArchivedThreads,
  sidebarBots,
  sidebarFolders,
  sidebarUnfolderedThreads,
  type MockState,
} from "./views/mock-host";
import "./App.css";

/** Matches the row's exit transition, so the state change lands after it. */
const LEAVE_MS = 380;

type EditorState =
  { open: false } | { open: true; botId: string | null; draftId?: string };
/** Editing only: a *new* schedule is written as a prompt inside the Schedules
    screen (#25), so the modal never opens without a record behind it. */
type ScheduleEditorState = { open: false } | { open: true; scheduleId: string };
/** `opener` is the sidebar row the menu was raised from: carried through the
    menu and into whatever dialog it opens, so focus returns to the row and
    not to `<body>` when that dialog closes (JAB-001). */
type MenuState =
  | {
      kind: "thread";
      thread: ThreadSummary;
      position: MenuPosition;
      opener: HTMLElement | null;
    }
  | {
      kind: "bot";
      bot: Bot;
      position: MenuPosition;
      opener: HTMLElement | null;
    }
  | null;
/** A thread the rename card or the delete confirmation is open on. */
type ThreadTarget = {
  threadId: string;
  title: string;
  opener: HTMLElement | null;
} | null;
/** One opening of the Rename card. `token` is unique per opening, so a save's
    late answer can tell whether the card it was sent from is still the one
    on screen (JAB-003). */
type RenameTarget =
  (NonNullable<ThreadTarget> & { token: number; pending: boolean }) | null;
type HostSession = ReturnType<typeof useHost>;

/**
 * The first-run gate. On a launch with no stored profile the takeover renders
 * instead of the shell — none of the shell's hooks run during setup. The host
 * handshake is hoisted *above* the gate on purpose: the host may have to spawn
 * on a real first launch, so the connection opens while the user is reading
 * pane 1, its status shows under the card, and the same live session is handed
 * to the shell when setup ends — nobody finishes a setup flow and *then*
 * watches "Connecting to host…".
 */
function App() {
  const host = useHost();
  // The first harness a user ever picks came from `mock-host.ts` — the
  // compiled-in defaults — so a fresh install never saw a tier-2 preset or the
  // user's own tier-3 JSON on the one screen that asks them to choose, and
  // could pick an engine the host would refuse at thread start. The connection
  // is already hoisted above this gate, so the catalog is one call away.
  //
  // Falls back to the fixtures exactly as `AppShell` does: `null` means the
  // host has not answered, and a setup screen that waited on it would be a
  // blank window.
  const liveHarnesses = useHarnessCatalog(host.client);
  const [profile, setProfile] = useState<OnboardingProfile | null>(
    loadOnboarding,
  );
  // The record a re-run is editing. The gate reads this state and never the
  // store, so storage is not wiped while the takeover is open: `onFinish`
  // overwrites it, quitting mid-re-run keeps it, and the seeded draft means
  // Escape or Skip re-persists the name that was already there rather than
  // "You".
  const [editing, setEditing] = useState<OnboardingProfile | null>(null);

  // Above the onboarding gate: an update can land while setup is open, and
  // the banner is fixed-position chrome that belongs to neither screen.
  return (
    <>
      {profile ? (
        <AppShell
          profile={profile}
          host={host}
          onRunSetup={() => {
            setEditing(profile);
            setProfile(null);
          }}
        />
      ) : (
        <Onboarding
          client={host.client}
          harnesses={liveHarnesses ?? HARNESSES}
          profile={editing ?? undefined}
          hostLine={hostLine(host.hello, host.hostError, host.connecting)}
          hostOffline={host.hostError !== null}
          onFinish={(next) => {
            saveOnboarding(next);
            setProfile(next);
            setEditing(null);
          }}
        />
      )}
      <UpdateBanner />
    </>
  );
}

function AppShell({
  profile,
  host: hostSession,
  onRunSetup,
}: {
  profile: OnboardingProfile;
  host: HostSession;
  /** Re-enter setup from Crew or Settings. Storage is not wiped first. */
  onRunSetup: () => void;
}) {
  const [state, dispatch] = useReducer(mockHostReducer, null, initialMockState);
  const [selection, setSelection] = useState<Selection>({
    view: "bot",
    botId: "chief",
  });
  const [newChatError, setNewChatError] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorState>({ open: false });
  const [editorError, setEditorError] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState>(null);
  const [renaming, setRenamingState] = useState<RenameTarget>(null);
  // The rename card on screen right now, readable from a save's completion
  // handler without closing over a stale render. Written only through
  // `setRenaming`, so it and the state never disagree.
  const renamingRef = useRef<RenameTarget>(null);
  const renameTokens = useRef(0);
  const setRenaming = useCallback((next: RenameTarget) => {
    renamingRef.current = next;
    setRenamingState(next);
  }, []);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ThreadTarget>(null);
  const [replacing, setReplacing] = useState<string | null>(null);
  const [replaceOpener, setReplaceOpener] = useState<HTMLElement | null>(null);
  const [replaceBusy, setReplaceBusy] = useState(false);
  const [replaceError, setReplaceError] = useState<string | null>(null);
  const [menuError, setMenuError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<readonly string[]>([]);
  const [lastCreatedThread, setLastCreatedThread] =
    useState<ThreadSummary | null>(null);
  const [addFolder, setAddFolder] = useState(false);
  const [folderSettings, setFolderSettings] = useState<string | null>(null);
  const [signIn, setSignIn] = useState(false);
  const [scheduleEditor, setScheduleEditor] = useState<ScheduleEditorState>({
    open: false,
  });
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(loadSidebarOpen);
  const [previewReadIds, setPreviewReadIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [boardLinksEpoch, setBoardLinksEpoch] = useState(0);
  const bumpBoardLinks = useCallback(
    () => setBoardLinksEpoch((n) => n + 1),
    [],
  );
  const { client, hello, hostError, connecting, reconnectEpoch } = hostSession;
  // Whether the fixtures may stand in for a host answer that has not arrived.
  // Only where no host exists to ask — see `hostedByApp`. Read once: the
  // webview does not change underneath a running renderer.
  const [fixtures] = useState(() => !hostedByApp());
  const registered = useFolders(client);
  const crew = useCrew(client);
  // The Inbox (#22). Reloads the sidebar too: reopening a card's thread puts
  // its row back, and archiving one takes it away. Handed the crew so a card
  // on a bot's thread wears that bot's face rather than the code mark — the
  // roster is the only place a bot id becomes a name and a colour. Declared
  // after `useCrew` for that reason, and passed `crew.bots` rather than the
  // fixture fallback below: a host card's bot id would never match a fixture's.
  const inbox = useInbox(client, registered.reload, crew.bots);
  const board = useBoard(client, fixtures);
  const schedules = useSchedules(client);
  const settings = useSettings(client);
  // Machines a session could run on (JAB-023). One answer serves Settings'
  // opt-in list and New Chat's picker; it is asked again on the way into
  // either, which the host answers from a 15s snapshot.
  const hostTargets = useHostTargets(client);
  const devices = useDevices(client);
  // Whether GitHub can be asked as anybody (#16). The PR board is the only
  // surface that needs it, and it needs it twice: to decide whether to ask for
  // the user's own pull requests at all, and to know what to offer if not.
  const github = useGithubAuth(client);
  // The PR board (#28). Two calls behind one hook: an instant store read on
  // mount, and a poll that keeps it warm without ever being able to empty it.
  // A third once signed in — the user's own open PRs, folded into the same
  // list.
  const pulls = usePullRequests(client, github.signedIn);
  // The host wins once it has answered, per source. A crew of `null` is "not
  // asked yet": in a preview build or a unit test the fixtures stand in, and
  // inside the app the pane stays empty until the answer lands — a real answer
  // always has Chief in it. The catalogs below are compiled-in constants that
  // mirror the host's seed, not user data, so they stand in everywhere.
  const bots = crew.bots ?? (fixtures ? sidebarBots(state) : []);
  const templates = crew.templates ?? BOT_TEMPLATES;
  const toolChips = crew.tools ?? TOOL_CATALOG;
  const harnesses = crew.harnesses ?? HARNESSES;
  const enabledHarnesses = harnesses.filter(
    (harness) => !settings.settings?.disabledHarnessIds?.includes(harness.id),
  );
  // Registered folders replace the fixtures the moment the host answers; the
  // threads inside them are real rows, so the main pane has to be able to find
  // one that the mock reducer has never heard of.
  const folders = registered.folders ?? (fixtures ? sidebarFolders(state) : []);
  const unfolderedThreads =
    registered.folders !== null
      ? registered.unfolderedThreads
      : fixtures
        ? sidebarUnfolderedThreads(state)
        : [];
  const archivedThreads =
    registered.folders !== null
      ? registered.archivedThreads
      : fixtures
        ? sidebarArchivedThreads(state)
        : [];
  // The PR board's rows, and the badge counted off them. `null` is "not asked
  // yet", so before this the badge was always the fixture's count, even with a
  // host answering — the sidebar said "4 open" over a board that said none.
  const pullRequests = useMemo(
    () => pulls.pullRequests ?? (fixtures ? state.pullRequests : []),
    [pulls.pullRequests, fixtures, state.pullRequests],
  );
  const openPrs = pulls.pullRequests
    ? pulls.pullRequests.filter((pr) => pr.status === "open").length
    : fixtures
      ? openPrCount(state)
      : 0;
  // The row the settings card is open on, resolved against the live list so a
  // reload after a save re-seeds the form from what the host now holds.
  const settingsFolder =
    folderSettings === null
      ? null
      : (folders.find((f) => f.id === folderSettings) ?? null);
  const hostThreads = useMemo(
    () =>
      registered.folders
        ? allThreads(registered.folders, [
            ...registered.unfolderedThreads,
            ...registered.archivedThreads,
          ])
        : [],
    [
      registered.folders,
      registered.unfolderedThreads,
      registered.archivedThreads,
    ],
  );
  // Tailscale peers come and go; ask again on the way into either surface
  // that shows them, rather than polling while neither is on screen.
  const reloadTargets = hostTargets.reload;
  const showsTargets =
    selection.view === "new-chat" || selection.view === "settings";
  useEffect(() => {
    if (showsTargets) reloadTargets();
  }, [showsTargets, reloadTargets]);
  // A thread the host owns that no folder lists — a bot's standing thread,
  // whose `folder_id` is null. `folder/list` walks folder rows, so those are
  // invisible to `hostThreads`, and the shell used to treat them as fixtures:
  // the main pane said "That thread is gone", and fold or archive went to the
  // mock reducer while the real permissions, runs and process sat untouched.
  const selectedThreadId =
    selection.view === "thread" ? selection.threadId : null;
  const resolved = useHostThread(
    client,
    selectedThreadId,
    selectedThreadId !== null &&
      hostThreads.some((t) => t.id === selectedThreadId),
  );
  /** Is this the host's thread, whether or not a folder claims it? */
  const isHostThread = useCallback(
    (threadId: string) =>
      hostThreads.some((t) => t.id === threadId) || resolved?.id === threadId,
    [hostThreads, resolved],
  );

  // Fold, Archive and Delete are host calls for a host row (#26).
  // `registered.reload` runs whether the host took them or not: the leave
  // animation has already pulled the row off screen, so a refusal has to put it
  // back rather than leave the sidebar showing a thread that is still active
  // and no longer drawn.
  const {
    fold,
    archive,
    reopen,
    remove,
    error: foldError,
    clearError: clearFoldError,
  } = useThreadActions(client, registered.reload);

  const timers = useRef<number[]>([]);
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((id) => window.clearTimeout(id));
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((open) => {
      const next = !open;
      saveSidebarOpen(next);
      return next;
    });
  }, []);

  // ⌘B / Ctrl+B is the same chord the rest of the desktop uses for this
  // split. A modal already owns the keyboard (Escape, Tab trap), so the
  // chord is silent while one is up — hiding the rail under a dialog is
  // not a gesture anyone can see the result of.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) {
        return;
      }
      if (event.key !== "b" && event.key !== "B") return;
      if (document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      toggleSidebar();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [toggleSidebar]);

  // Clicking a native notification opens the thread it named (#27). The Tauri
  // layer has already brought the window back by the time this arrives, so the
  // only thing left is to point the main pane at the right row — after asking
  // the host for it, because the thread the banner is about was very likely
  // folded out of the sidebar until a moment ago. A thread that really is gone
  // falls through to the existing "check the Inbox" pane, which is the honest
  // answer rather than an error.
  const reloadFolders = registered.reload;
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void onNotificationActivated(({ threadId }) => {
      reloadFolders();
      setSelection({ view: "thread", threadId });
    }).then((off) => {
      if (cancelled) off();
      else unlisten = off;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [reloadFolders]);

  /** Run the data change once the exit transition has finished. */
  function afterLeaving(then: () => void) {
    timers.current.push(window.setTimeout(then, LEAVE_MS));
  }

  /**
   * Let the row animate out before the data change removes it.
   *
   * The row stays in `leaving` — hidden — until the host has answered, not
   * just until the call has been sent. Releasing it on send was the stale
   * sidebar: the row slid out, then slid back in for the length of the round
   * trip, and only vanished again when `folder/list` came back (JAB-005).
   */
  function leaveThread(threadId: string, then: () => Promise<unknown> | void) {
    setLeaving((ids) => [...ids, threadId]);
    setMenu(null);
    afterLeaving(() => {
      void Promise.resolve(then()).finally(() =>
        setLeaving((ids) => ids.filter((id) => id !== threadId)),
      );
    });
  }

  /**
   * Fold a thread: hide the row, keep the work.
   *
   * A row the host owns folds on the host, because the fold *is* a row on disk
   * and the policy the permission broker reads while the user is away (#26).
   * Only the fixtures fall back to the reducer. `policy` is left out for
   * "Disappear until done" on purpose — that gesture keeps whatever policy the
   * thread already had (`state-machine.md`), and both paths honour it.
   */
  function foldThread(threadId: string, policy?: FoldPolicy) {
    const onHost = client !== null && isHostThread(threadId);
    leaveThread(threadId, () => {
      if (!onHost) {
        dispatch({ type: "foldThread", threadId, policy });
        return;
      }
      const sinceEpoch = registered.lifecycleEpoch();
      return fold({ threadId, policy }).then((folded) => {
        // The row is out of the sidebar; do not leave the main pane pointed at
        // a thread the user just sent away. A refused fold keeps them there.
        if (!folded) return;
        // Folding work that has already finished can resurface synchronously,
        // either returning a non-folded state directly or emitting
        // `inbox/resurface` before this RPC resolves. Honor newer host state.
        if (folded.state === "active" || folded.state === "resurfaced") {
          registered.upsertThread(threadRowFromState(folded));
          bumpBoardLinks();
          return;
        }
        const dropped = registered.dropThread(threadId, "active", {
          ifNotSupersededSince: sinceEpoch,
        });
        if (dropped && folded.state === "archived") {
          registered.upsertThread(threadRowFromState(folded));
        }
        bumpBoardLinks();
        if (!dropped) return;
        setSelection((current) =>
          current.view === "thread" && current.threadId === threadId
            ? { view: "inbox" }
            : current,
        );
      });
    });
  }

  /**
   * Archive a thread: close it out for good.
   *
   * A row the host owns is archived on the host, because the archive is what
   * withdraws the outstanding permissions, drains the queued prompts, closes
   * the run and releases the worktree (#26). Only the fixtures fall back to the
   * reducer — a `dispatch` here for a real thread would animate the row away
   * and leave every one of those still running.
   */
  function archiveThread(threadId: string) {
    const onHost = client !== null && isHostThread(threadId);
    leaveThread(threadId, () => {
      if (!onHost) {
        dispatch({ type: "archiveThread", threadId });
        return;
      }
      const sinceEpoch = registered.lifecycleEpoch();
      return archive(threadId).then((archived) => {
        if (!archived) return;
        if (archived.state === "active" || archived.state === "resurfaced") {
          registered.upsertThread(threadRowFromState(archived));
          inbox.reload();
          bumpBoardLinks();
          return;
        }
        const dropped = registered.dropThread(threadId, "active", {
          ifNotSupersededSince: sinceEpoch,
        });
        if (dropped && archived.state === "archived") {
          registered.upsertThread(threadRowFromState(archived));
        }
        inbox.reload();
        bumpBoardLinks();
        if (!dropped) return;
        setSelection((current) =>
          current.view === "thread" && current.threadId === threadId
            ? { view: "inbox" }
            : current,
        );
      });
    });
  }

  /** Restore an archived thread back to active (JAB-018). */
  function unarchiveThread(threadId: string) {
    const onHost = client !== null && isHostThread(threadId);
    setMenu(null);
    if (!onHost) {
      const existing = state.threads.find((t) => t.id === threadId);
      const ids = unreadByThread.get(threadId) ?? [];
      dispatch({ type: "reopenThread", threadId });
      if (ids.length > 0) {
        setPreviewReadIds((prev) => new Set([...prev, ...ids]));
      }
      if (existing) {
        setLastCreatedThread({ ...existing, state: "active" });
      }
      setSelection({ view: "thread", threadId });
      return;
    }
    const sinceEpoch = registered.lifecycleEpoch();
    void reopen(threadId).then((restored) => {
      if (!restored) return;
      const summary = threadRowFromState(restored);
      if (restored.state === "archived") {
        registered.upsertThread(summary);
        bumpBoardLinks();
        return;
      }
      const dropped = registered.dropThread(threadId, "archived", {
        ifNotSupersededSince: sinceEpoch,
      });
      if (!dropped) {
        bumpBoardLinks();
        return;
      }
      registered.upsertThread(summary);
      // Reconcile the notification snapshot before evaluating conflicting
      // filters so an unarchived thread whose host inbox cards were cleared
      // never retains a stale unread dot or gets hidden by an active Unread
      // filter (JAB-018).
      if (restored.unread === 0) {
        inbox.noteThreadRead(threadId);
      } else {
        inbox.reload();
      }
      setLastCreatedThread(summary);
      bumpBoardLinks();
      setSelection({ view: "thread", threadId });
    });
  }

  /** Delete a thread. Same split as archive, and the same reason. */
  function deleteThread(threadId: string) {
    const onHost = client !== null && isHostThread(threadId);
    leaveThread(threadId, () => {
      if (!onHost) {
        dispatch({ type: "deleteThread", threadId });
        return;
      }
      const sinceEpoch = registered.lifecycleEpoch();
      return remove(threadId).then((deleted) => {
        if (!deleted) return;
        // Only this row goes; its siblings are not re-read into a flicker.
        const dropped = registered.dropThread(threadId, "all", {
          ifNotSupersededSince: sinceEpoch,
        });
        inbox.reload();
        bumpBoardLinks();
        if (!dropped) return;
        setSelection((current) =>
          current.view === "thread" && current.threadId === threadId
            ? { view: "inbox" }
            : current,
        );
      });
    });
  }

  // ---- Row context menus (JAB-001..008) --------------------------------

  /**
   * Mark one thread read without opening it (JAB-002).
   *
   * One host call clears the thread's `inbox_events` *and* the synthesized
   * bell rows that belong to it, so the sidebar dot and the bell count drop
   * together and stay dropped after a reload.
   */
  function markThreadRead(threadId: string) {
    setMenu(null);
    const ids = unreadByThread.get(threadId) ?? [];
    if (client && isHostThread(threadId)) {
      void inbox.markThreadRead(threadId, ids).then((ok) => {
        if (!ok) {
          setMenuError("Could not mark that thread as read. Try again.");
          return;
        }
        // A bot-owned thread also carries its bot's dot.
        crew.reload();
      });
      return;
    }
    setPreviewReadIds((prev) => new Set([...prev, ...ids]));
  }

  function openRename(thread: ThreadSummary, opener: HTMLElement | null) {
    setMenu(null);
    setRenameError(null);
    renameTokens.current += 1;
    setRenaming({
      threadId: thread.id,
      title: thread.title,
      opener,
      token: renameTokens.current,
      pending: false,
    });
  }

  function closeRename() {
    setRenaming(null);
    setRenameError(null);
  }

  /**
   * Persist a new title (JAB-003). The card stays open on a refusal.
   *
   * Bound to the opening it was sent from: a slow answer for thread A that
   * lands after A's card was cancelled and B's opened must neither close B's
   * card nor put A's error in it. A second Save while one is in flight is
   * ignored (the button is disabled too).
   */
  function saveRename(title: string) {
    const target = renamingRef.current;
    if (!target || target.pending) return;
    const { threadId, token } = target;
    const stillOpen = () => renamingRef.current?.token === token;
    if (client && isHostThread(threadId)) {
      setRenameError(null);
      setRenaming({ ...target, pending: true });
      registered
        .rename(threadId, title)
        .then(() => {
          // The title changed whether or not anyone is still looking.
          // Notification rows quote the thread's title.
          inbox.reload();
          bumpBoardLinks();
          if (stillOpen()) closeRename();
        })
        .catch((err) => {
          const current = renamingRef.current;
          if (current?.token !== token) return;
          setRenaming({ ...current, pending: false });
          setRenameError(formatError(err));
        });
      return;
    }
    dispatch({ type: "renameThread", threadId, title });
    closeRename();
  }

  /** Delete asks first, naming the thread (JAB-005). */
  function askDelete(thread: ThreadSummary, opener: HTMLElement | null) {
    setMenu(null);
    setConfirmDelete({ threadId: thread.id, title: thread.title, opener });
  }

  function confirmDeleteThread() {
    if (!confirmDelete) return;
    const { threadId } = confirmDelete;
    setConfirmDelete(null);
    deleteThread(threadId);
  }

  function isPinnedBot(bot: Bot): boolean {
    return bot.pinnedOrder !== undefined && bot.pinnedOrder !== null;
  }

  /** Pin or unpin, persisted with its slot order (JAB-006). */
  function toggleBotPin(bot: Bot) {
    setMenu(null);
    const pinned = !isPinnedBot(bot);
    if (client && crew.bots) {
      crew.pin(bot.id, pinned).catch((err) => setMenuError(formatError(err)));
      return;
    }
    dispatch({ type: "pinBot", botId: bot.id, pinned });
  }

  /** Every unread card on every thread this bot owns, one call (JAB-007). */
  function markBotRead(bot: Bot) {
    setMenu(null);
    const ids = unreadByBot.get(bot.id) ?? [];
    if (client && crew.bots) {
      crew
        .markRead(bot.id, ids)
        .then(() => inbox.noteRead(ids))
        .catch((err) => setMenuError(formatError(err)));
      return;
    }
    dispatch({ type: "markBotRead", botId: bot.id });
    setPreviewReadIds((prev) => new Set([...prev, ...ids]));
  }

  function openReplace(bot: Bot, opener: HTMLElement | null) {
    setMenu(null);
    setReplaceError(null);
    setReplaceOpener(opener);
    setReplacing(bot.id);
  }

  /** Swap who sits in the pinned slot — and nothing else (JAB-008). */
  function replacePinned(withBotId: string) {
    if (!replacing) return;
    const botId = replacing;
    if (client && crew.bots) {
      setReplaceBusy(true);
      setReplaceError(null);
      crew
        .replacePin(botId, withBotId)
        .then(() => setReplacing(null))
        .catch((err) => setReplaceError(formatError(err)))
        .finally(() => setReplaceBusy(false));
      return;
    }
    dispatch({ type: "replacePinnedBot", botId, withBotId });
    setReplacing(null);
  }

  /**
   * Open the thread an Inbox card is about.
   *
   * Opening it is a state change, not a navigation: `thread/reopen` clears the
   * thread's badge, puts an archived thread's worktree back, and moves the row
   * out of Still Sleeping and into the sidebar (#22). The hook decides whether
   * this thread is somewhere `reopen` is legal from; the pane points at it
   * either way, because a card the user clicked has to open something.
   */
  function openInboxThread(threadId: string) {
    setSelection({ view: "thread", threadId });
    void inbox.open(threadId);
  }

  /**
   * Answering a notice card fades it out; this is what finally takes it out of
   * the transcript. `resolved` alone would leave an invisible card holding its
   * full height and still being read out.
   *
   * Chief's "Disappear until done" is the same fold as the sidebar's, aimed at
   * whatever thread the card names — so a card about a *host* thread has to
   * reach the host. The reducer's own fold only ever finds the fixtures, which
   * is why this runs beside it rather than inside it.
   */
  function answerNotice(
    conversationId: string,
    itemId: string,
    actionId: string,
  ) {
    const threadId = noticeThreadId(state, conversationId, itemId);
    if (actionId === "fold" && threadId && client && isHostThread(threadId)) {
      void fold({ threadId });
    }
    dispatch({ type: "answerNotice", conversationId, itemId, actionId });
    afterLeaving(() =>
      dispatch({ type: "removeNotice", conversationId, itemId }),
    );
  }

  async function startThread(draft: NewChatDraft) {
    const folder = (client ? (registered.folders ?? []) : folders).find(
      (f) => f.id === draft.folderId,
    );
    if (draft.folderId && !folder) {
      setNewChatError("This folder is not available. Choose a folder again.");
      return;
    }
    // A registered folder is the host's, and so is the thread started in it:
    // `thread/open` is what stamps the row with its cwd and its repo (#16).
    if (client) {
      setNewChatError(null);
      let scratchCwd: string | undefined;
      if (!folder) {
        try {
          scratchCwd = await resolveScratchCwd(client);
        } catch (err) {
          setNewChatError(formatError(err));
          return;
        }
      }
      await client
        .openThread({
          title: draft.task,
          cwd: folder ? (folder.cwd ?? folder.path) : (scratchCwd ?? ""),
          harnessId: draft.harnessId,
          folderId: folder?.id,
          model: draft.model ?? undefined,
          // This session only (JAB-026). Absent inherits the Settings default.
          effort: draft.effort,
          permissionMode: draft.permissionMode,
          // No `useCheckout` or `baseRef`: the window stopped offering them (#92),
          // so every folder thread gets a fresh worktree from the host's own
          // default base ref. A worktree the host cannot make still comes back
          // as WORKTREE_FAILED, which the catch below puts on the window.
        })
        .then(async (thread) => {
          const summary = threadRowFromState(thread);
          registered.upsertThread(summary);
          setLastCreatedThread(summary);
          registered.reload();
          setSelection({ view: "thread", threadId: thread.threadId });
          // The composer *is* the first message. An empty send still opens a
          // blank session (the old card's "Start session"); anything typed is
          // handed to `session/prompt` so the user does not have to type it
          // twice — once to name the thread and again to talk to it.
          if (
            draft.task !== "Untitled session" &&
            typeof client.prompt === "function"
          ) {
            await client.prompt({
              threadId: thread.threadId,
              content: draft.task,
            });
          }
        })
        // The window stays holding the draft: a refused spawn is something
        // to fix and retry, not a reason to lose what the user typed.
        .catch((err) => setNewChatError(formatError(err)));
      return;
    }
    const threadId = nextThreadId(state);
    dispatch({ type: "startThread", draft });
    setLastCreatedThread({
      id: threadId,
      folderId: draft.folderId,
      botId: "code",
      botIds: ["code"],
      harnessId: draft.harnessId,
      harnesses: [draft.harnessId],
      title: draft.task,
      state: "active",
      foldPolicy: "default",
      runState: "queued",
    });
    setSelection({ view: "thread", threadId });
  }

  /** The editor *is* the record (#17), so a save is a host call and the modal
      stays open until the host has taken it. */
  function saveBot(draft: BotDraft, openChat = false) {
    if (!editor.open) return;
    if (editor.draftId && crew.bots) {
      const pending = (crew.drafts ?? []).find(
        (row) => row.draftId === editor.draftId,
      );
      if (!pending) {
        setEditorError("This proposal is no longer available.");
        return;
      }
      setEditorError(null);
      crew
        .saveDraft(pending.draftId, pending.revision, draft)
        .then((result) => {
          closeEditor();
          if (openChat) {
            setSelection({ view: "bot", botId: result.bot.botId });
          }
        })
        .catch((err) => setEditorError(formatError(err)));
      return;
    }
    if (crew.bots) {
      setEditorError(null);
      crew
        .save(editor.botId, draft)
        .then(() => closeEditor())
        .catch((err) => setEditorError(formatError(err)));
      return;
    }
    dispatch({ type: "saveBot", botId: editor.botId, draft });
    closeEditor();
  }

  function dismissProposedBot() {
    if (!editor.open || !editor.draftId) return;
    const pending = (crew.drafts ?? []).find(
      (row) => row.draftId === editor.draftId,
    );
    if (!pending) {
      closeEditor();
      return;
    }
    setEditorError(null);
    crew
      .dismissDraft(pending.draftId, pending.revision)
      .then(() => closeEditor())
      .catch((err) => setEditorError(formatError(err)));
  }

  /** Remove from the grid or from inside the editor. Chief is refused by the
      host; the UI hides the button, and this is what happens if it ever does
      not. */
  function removeBot(botId: string, fromEditor: boolean) {
    if (crew.bots) {
      setEditorError(null);
      crew
        .remove(botId)
        .then(() => {
          if (fromEditor) closeEditor();
        })
        .catch((err) => {
          if (fromEditor) setEditorError(formatError(err));
        });
      return;
    }
    dispatch({ type: "removeBot", botId });
    if (fromEditor) closeEditor();
  }

  /** Start the provider grant, and say so in the modal if the host refuses.
      The flow returns as soon as it is *running*; what comes back after that
      arrives on the poll `useCrew` arms while anything is `connecting`. */
  function connectTool(toolId: string) {
    setEditorError(null);
    crew.connectTool(toolId).catch((err) => setEditorError(formatError(err)));
  }

  function disconnectTool(toolId: string) {
    setEditorError(null);
    crew
      .disconnectTool(toolId)
      .catch((err) => setEditorError(formatError(err)));
  }

  function closeEditor() {
    setEditor({ open: false });
    setEditorError(null);
  }

  /** Primary create: a blank bot and its standing chat, not the editor form. */
  function startChatCreate() {
    setCreateError(null);
    const existing = bots.find((bot) => isUnformedBot(bot) && !bot.isChief);
    if (existing) {
      setSelection({ view: "bot", botId: existing.id });
      return;
    }
    const draft = blankBotDraft(bots, enabledHarnesses);
    if (!draft.harnessId) {
      setCreateError("Enable a harness in Settings to add a bot.");
      return;
    }
    if (crew.bots) {
      crew
        .save(null, draft)
        .then((bot) => setSelection({ view: "bot", botId: bot.id }))
        .catch((err) => {
          setCreateError(formatError(err));
        });
      return;
    }
    const botId = nextBotId(state);
    dispatch({ type: "saveBot", botId: null, draft });
    setSelection({ view: "bot", botId });
  }

  function shapeBot(botId: string, draft: BotDraft): void | Promise<void> {
    if (crew.bots) return crew.save(botId, draft).then(() => undefined);
    dispatch({ type: "saveBot", botId, draft });
  }

  function acceptDraft(draftId: string) {
    const pending = (crew.drafts ?? []).find((row) => row.draftId === draftId);
    if (!pending) return;
    setCreateError(null);
    crew
      .saveDraft(pending.draftId, pending.revision, {
        name: pending.name,
        color: asBotColor(pending.color),
        instructions: pending.instructions,
        tools: pending.tools,
        harnessId: pending.harnessId,
        templateId: pending.templateId ?? null,
      })
      .catch((err) => {
        setCreateError(formatError(err));
        throw err;
      })
      .then((result) => {
        if (result) setSelection({ view: "bot", botId: result.bot.botId });
      })
      .catch(() => {
        // Reason already on createError; stay on this chat.
      });
  }

  const reviewDraft = useCallback((draftId: string) => {
    setEditor({ open: true, botId: null, draftId });
  }, []);

  /** Like the bot editor, the schedule editor *is* the record: the modal stays
      open until the host has taken it, because a refused cron is something to
      correct rather than something to lose. */
  function saveSchedule(draft: ScheduleDraft) {
    if (!scheduleEditor.open) return;
    setScheduleError(null);
    schedules
      .save(scheduleEditor.scheduleId, draft)
      .then(() => closeScheduleEditor())
      .catch((err) => setScheduleError(formatError(err)));
  }

  function removeSchedule(scheduleId: string) {
    setScheduleError(null);
    schedules
      .remove(scheduleId)
      .then(() => closeScheduleEditor())
      .catch((err) => setScheduleError(formatError(err)));
  }

  function closeScheduleEditor() {
    setScheduleEditor({ open: false });
    setScheduleError(null);
  }

  const host: HostTarget = {
    hostId: hello?.hostId ?? "local",
    name: hello?.hostName ?? "This Mac",
    reachable: hello !== null && hostError === null,
  };

  const reloadInbox = inbox.reload;
  const reloadBoard = board.reload;
  const reloadSchedules = schedules.reload;
  const reloadCrew = crew.reload;
  const reloadGithub = github.reload;
  const reloadPulls = pulls.reload;
  const reloadDevices = devices.reload;
  useEffect(() => {
    if (reconnectEpoch === 0) return;
    reloadFolders();
    reloadInbox();
    reloadBoard();
    reloadSchedules();
    reloadCrew();
    reloadGithub();
    reloadPulls();
    reloadDevices();
    bumpBoardLinks();
  }, [
    reconnectEpoch,
    reloadFolders,
    reloadInbox,
    reloadBoard,
    reloadSchedules,
    reloadCrew,
    reloadGithub,
    reloadPulls,
    reloadDevices,
    bumpBoardLinks,
  ]);
  const editingDraft =
    editor.open && editor.draftId
      ? ((crew.drafts ?? []).find((row) => row.draftId === editor.draftId) ??
        null)
      : null;
  const editingBot: Bot | null = editingDraft
    ? {
        id: editingDraft.draftId,
        name: editingDraft.name,
        color: (BOT_COLORS as readonly string[]).includes(editingDraft.color)
          ? (editingDraft.color as BotColor)
          : "b-green",
        instructions: editingDraft.instructions,
        tools: editingDraft.tools,
        harnessId: editingDraft.harnessId,
        isChief: false,
        templateId: editingDraft.templateId ?? null,
      }
    : editor.open && editor.botId
      ? (bots.find((bot) => bot.id === editor.botId) ?? null)
      : null;
  const editingSchedule = scheduleEditor.open
    ? ((schedules.schedules ?? []).find(
        (row) => row.scheduleId === scheduleEditor.scheduleId,
      ) ?? null)
    : null;

  const inboxCards = useMemo(
    () => inbox.cards ?? (fixtures ? state.inbox : []),
    [inbox.cards, fixtures, state.inbox],
  );
  // The host's read set once there is a host; local marks only stand in for
  // rows the host does not own (a preview build's fixtures), so both apply.
  const effectiveReadIds = useMemo(
    () =>
      client
        ? previewReadIds.size > 0
          ? new Set([...inbox.readIds, ...previewReadIds])
          : inbox.readIds
        : previewReadIds,
    [client, inbox.readIds, previewReadIds],
  );
  const notificationFeed = useMemo(
    () =>
      buildNotificationFeed({
        cards: inboxCards,
        schedules: schedules.schedules ?? [],
        pullRequests,
        readIds: effectiveReadIds,
      }),
    [inboxCards, schedules.schedules, pullRequests, effectiveReadIds],
  );
  const feedSummary = useMemo(
    () => summarizeNotificationFeed(notificationFeed),
    [notificationFeed],
  );
  // Which thread, and which bot, each unread bell row belongs to — the dots
  // and the counts the row menus act on (JAB-002, JAB-007). Drawn from the
  // same feed as the bell, so a row's dot and the bell can never disagree.
  // The feed is complete for unread rows: `inbox/list` returns every unread
  // card however old, not just the newest page. Ownership comes from the
  // host's complete thread → bot map first, so an ask on a folderless
  // standing thread still counts toward (and is cleared with) its bot.
  const threadBots = useMemo(() => {
    const owners = new Map<string, string>();
    for (const thread of hostThreads.length > 0
      ? hostThreads
      : fixtures
        ? state.threads
        : []) {
      if (thread.botId) owners.set(thread.id, thread.botId);
    }
    for (const card of inboxCards) {
      if (card.botId) owners.set(card.threadId, card.botId);
    }
    for (const [threadId, botId] of inbox.threadBots) {
      owners.set(threadId, botId);
    }
    return owners;
  }, [hostThreads, fixtures, state.threads, inboxCards, inbox.threadBots]);
  // Which thread each loaded card (and each event it collapsed) is on, so a
  // grouped row's ids are split by their real owner before any mark-read
  // call names them (JAB-002). The host checks again; this keeps the
  // optimistic redraw from clearing another thread's card meanwhile.
  const cardThreads = useMemo(() => {
    const owners = new Map<string, string>();
    for (const card of inboxCards) {
      owners.set(card.id, card.threadId);
      for (const id of card.backingEventIds ?? []) {
        owners.set(id, card.threadId);
      }
    }
    return owners;
  }, [inboxCards]);
  const readCardIds = useMemo(
    () =>
      new Set(inboxCards.filter((card) => card.readAt).map((card) => card.id)),
    [inboxCards],
  );
  const unreadByThread = useMemo(
    () =>
      unreadIdsByThread(
        notificationFeed,
        (id) => cardThreads.get(id),
        (id) => readCardIds.has(id) || effectiveReadIds.has(id),
      ),
    [notificationFeed, cardThreads, readCardIds, effectiveReadIds],
  );
  const unreadByBot = useMemo(() => {
    const byBot = new Map<string, string[]>();
    for (const [threadId, ids] of unreadByThread) {
      const botId = threadBots.get(threadId);
      if (!botId) continue;
      // A grouped row's synthesized id can ride with two of one bot's threads.
      byBot.set(botId, [...new Set([...(byBot.get(botId) ?? []), ...ids])]);
    }
    return byBot;
  }, [unreadByThread, threadBots]);
  const unreadThreadIds = useMemo(
    () => new Set(unreadByThread.keys()),
    [unreadByThread],
  );
  // Threads, not rows: two unread rows on one thread are one thread in
  // "Mark all bot threads as read (N)".
  const unreadCountByBot = useMemo(
    () => unreadThreadCounts(unreadThreadIds, (id) => threadBots.get(id)),
    [unreadThreadIds, threadBots],
  );
  const unreadBotIds = useMemo(
    () => new Set(unreadCountByBot.keys()),
    [unreadCountByBot],
  );
  const linkableThreads = useMemo(
    () =>
      hostThreads.length > 0 ? hostThreads : fixtures ? state.threads : [],
    [hostThreads, fixtures, state.threads],
  );
  const boardLinks = useBoardLinkedThreads(
    client,
    board.cards,
    linkableThreads,
    boardLinksEpoch,
  );
  const boardUnavailableMessage = connecting
    ? "Connecting to host storage. Cards cannot be created or edited until SQLite is ready."
    : hostError
      ? `Host unavailable (${hostError}). Cards cannot be saved until the host reconnects.`
      : "Waiting for host storage before accepting board changes.";

  const markNotificationRead = useCallback(
    async (
      notificationId: string,
      targetIds?: readonly string[],
    ): Promise<boolean> => {
      const ids =
        targetIds && targetIds.length > 0 ? targetIds : [notificationId];
      if (client) {
        return inbox.markRead(ids);
      }
      setPreviewReadIds((prev) => {
        const next = new Set(prev);
        next.add(notificationId);
        for (const id of ids) next.add(id);
        return next;
      });
      return true;
    },
    [client, inbox],
  );

  const markAllNotificationsRead = useCallback(
    async (targetIds?: readonly string[]): Promise<boolean> => {
      const ids =
        targetIds && targetIds.length > 0
          ? targetIds
          : collectUnreadTargetIds(notificationFeed);
      if (client) {
        return inbox.markAllRead(ids);
      }
      setPreviewReadIds((prev) => {
        const next = new Set(prev);
        for (const item of notificationFeed) {
          if (!item.sleeping) next.add(item.id);
        }
        for (const id of ids) next.add(id);
        return next;
      });
      return true;
    },
    [client, inbox, notificationFeed],
  );

  const replacingBot = replacing
    ? (bots.find((bot) => bot.id === replacing) ?? null)
    : null;
  const openBoardCount = (board.cards ?? []).filter(
    (card) => card.status !== "done",
  ).length;
  const shellError = foldError ?? createError ?? menuError;

  return (
    <div className="app-shell">
      <div className="titlebar-drag" data-tauri-drag-region />

      <Sidebar
        bots={bots}
        folders={folders}
        unfolderedThreads={unfolderedThreads}
        archivedThreads={archivedThreads}
        harnesses={harnesses}
        lastCreatedThread={lastCreatedThread}
        foldersEmpty={
          registered.folders?.length === 0 &&
          registered.unfolderedThreads.length === 0
        }
        // Only for folders the host actually has. A fixture folder has nothing
        // `folder/update` could be pointed at.
        onFolderSettings={
          client && registered.folders ? setFolderSettings : undefined
        }
        selection={selection}
        open={sidebarOpen}
        onToggle={toggleSidebar}
        // Derived from the exact same unified notification feed that
        // Notification Center displays (JAB-012) so badge and list never drift.
        inboxCount={feedSummary.unreadTotal}
        actionRequiredCount={feedSummary.actionRequiredTotal}
        boardCount={openBoardCount}
        openPrCount={openPrs}
        userName={profile.userName}
        hostLine={hostLine(hello, hostError, connecting)}
        hostOffline={hostError !== null}
        onReconnect={() => {
          void hostSession.reconnect();
        }}
        leavingThreadIds={leaving}
        onSelectBot={(botId) => setSelection({ view: "bot", botId })}
        onSelectThread={(threadId) =>
          setSelection({ view: "thread", threadId })
        }
        onAddBot={startChatCreate}
        onOpenBoard={() => setSelection({ view: "board" })}
        onOpenInbox={() => setSelection({ view: "inbox" })}
        onOpenPullRequests={() => setSelection({ view: "prs" })}
        onOpenSchedules={() => setSelection({ view: "schedules" })}
        onOpenSettings={
          client ? () => setSelection({ view: "settings" }) : undefined
        }
        onNewChat={(folderId) => {
          setNewChatError(null);
          setSelection({ view: "new-chat", folderId });
        }}
        onThreadMenu={(thread, position, opener) =>
          setMenu({ kind: "thread", thread, position, opener: opener ?? null })
        }
        onBotMenu={(bot, position, opener) =>
          setMenu({ kind: "bot", bot, position, opener: opener ?? null })
        }
        unreadThreadIds={unreadThreadIds}
        unreadBotIds={unreadBotIds}
        menuThreadId={menu?.kind === "thread" ? menu.thread.id : null}
        menuBotId={menu?.kind === "bot" ? menu.bot.id : null}
      />

      {shellError && (
        <div className="app-error" role="alert">
          <span>{shellError}</span>
          <button
            type="button"
            onClick={() => {
              clearFoldError();
              setCreateError(null);
              setMenuError(null);
            }}
            aria-label="Dismiss"
          >
            <CrossIcon />
          </button>
        </div>
      )}

      <main className="main">
        {selection.view === "new-chat" ? (
          <NewChatView
            key={selection.folderId ?? "scratch"}
            harnesses={enabledHarnesses}
            folders={registered.folders ?? (fixtures ? state.folders : [])}
            defaultFolderId={selection.folderId}
            defaultHarnessId={profile.harnessId ?? undefined}
            harnessDefaults={settings.settings?.harnessDefaults}
            playfulGreetings={settings.settings?.playfulGreetings ?? true}
            // Hold Start until the chips can show the real defaults and the
            // real capabilities. A failed read settles it too: effort and
            // permission go on the wire explicitly, so the host never fills
            // them in behind the chip, and the window should not hang. The
            // catalog's readiness is `harness/list`'s own — not `crew.error`,
            // which a `tools/list` failure sets while the catalog is pending.
            settingsReady={
              !client ||
              ((settings.settings !== null || settings.error !== null) &&
                crew.harnessesSettled)
            }
            host={host}
            hostTargets={hostTargets.targets}
            onConfirmHost={async (targetId) => {
              const confirmed = settings.settings?.confirmedHosts ?? [];
              await settings.save({
                confirmedHosts: [
                  ...confirmed.filter((id) => id !== targetId),
                  targetId,
                ],
              });
              hostTargets.reload();
            }}
            workspaceActions={
              client
                ? {
                    pickFolder: async () => {
                      const path = await invoke<string | null>(
                        "pick_workspace",
                      );
                      if (!path) return null;
                      const existing = folders.find(
                        (folder) => folder.path === path || folder.cwd === path,
                      );
                      return (
                        existing?.id ??
                        (await registered.register({ path })).folderId
                      );
                    },
                  }
                : undefined
            }
            error={newChatError}
            onStart={startThread}
          />
        ) : (
          <MainView
            client={client}
            state={state}
            fixtures={fixtures}
            inbox={inbox}
            notificationReadIds={effectiveReadIds}
            onMarkNotificationRead={markNotificationRead}
            onMarkAllNotificationsRead={markAllNotificationsRead}
            board={board}
            boardLinks={boardLinks}
            boardUnavailableMessage={boardUnavailableMessage}
            onReconnect={
              hostError
                ? () => {
                    void hostSession.reconnect();
                  }
                : undefined
            }
            schedules={schedules}
            settings={settings}
            hostTargets={hostTargets}
            devices={devices}
            pulls={pulls}
            pullRequests={pullRequests}
            github={github}
            onSignIn={() => setSignIn(true)}
            onEditSchedule={(scheduleId) =>
              setScheduleEditor({ open: true, scheduleId })
            }
            bots={bots}
            templates={templates}
            harnesses={harnesses}
            harnessCatalogLoaded={!client || crew.harnesses !== null}
            onRefreshHarnesses={client ? crew.refreshHarnesses : undefined}
            hostThreads={hostThreads}
            resolvedThread={resolved}
            selection={selection}
            host={host}
            onSelect={setSelection}
            onFoldThread={foldThread}
            onUnarchiveThread={unarchiveThread}
            onOpenHostThread={(threadId) => {
              registered.reload();
              setSelection({ view: "thread", threadId });
              if (client && typeof client.threadState === "function") {
                void client
                  .threadState({ threadId })
                  .then((threadState) => {
                    const summary = threadRowFromState(threadState);
                    registered.upsertThread(summary);
                    setLastCreatedThread(summary);
                  })
                  .catch(() => {
                    // Best-effort optimistic insert; reload() above syncs.
                  });
              }
            }}
            onSend={(conversationId, text) =>
              dispatch({ type: "sendMessage", conversationId, text })
            }
            onNotice={answerNotice}
            onOpenInboxThread={openInboxThread}
            onInboxAction={(cardId, actionId) => {
              // A host card's buttons reach the host: Archive is `thread/archive`
              // and an `ask:` button is `permission/reply`. The reducer only ever
              // knew how to hide a fixture.
              if (inbox.cards) {
                void inbox.act(cardId, actionId);
                return;
              }
              if (actionId === "archive") {
                dispatch({ type: "dismissInboxCard", cardId });
              }
            }}
            onEditBot={(botId) => setEditor({ open: true, botId })}
            onShapeBot={shapeBot}
            onAcceptDraft={acceptDraft}
            drafts={crew.drafts ?? []}
            onReviewDraft={reviewDraft}
            onRunSetup={onRunSetup}
          />
        )}
      </main>

      {addFolder && (
        <AddFolderModal
          onRegister={(params: FolderRegisterParams) =>
            registered.register(params)
          }
          onCancel={() => setAddFolder(false)}
        />
      )}

      {settingsFolder && (
        <FolderSettingsModal
          folder={settingsFolder}
          onSave={registered.update}
          onCancel={() => setFolderSettings(null)}
        />
      )}

      {signIn && (
        <GithubSignInModal
          host={github.status?.host ?? "github.com"}
          // Absent status means the host has not answered yet; assume `gh` is
          // there rather than showing an install line we have no evidence for.
          installed={github.status?.installed !== false}
          installHint={github.status?.remedy}
          onSignIn={async (token) => {
            await github.signIn(token);
            // The board's own poll is up to a minute away, and somebody who
            // just signed in is looking at it now.
            pulls.reload();
          }}
          onCancel={() => setSignIn(false)}
          onOpenUrl={(url) => window.open(url, "_blank", "noopener,noreferrer")}
        />
      )}

      {editor.open && (
        <BotEditorModal
          key={editor.draftId ?? editor.botId ?? "new"}
          bot={editingBot}
          templates={templates}
          tools={toolChips}
          harnesses={enabledHarnesses}
          error={editorError}
          proposal={
            editingDraft
              ? {
                  sourceName: editingDraft.sourceBotName ?? "a crew member",
                  stale: editingDraft.status === "stale",
                  staleReason: editingDraft.staleReason,
                  nameWarning: editingDraft.nameWarning,
                }
              : null
          }
          onSave={(draft) => saveBot(draft, false)}
          onSaveAndOpen={
            editingDraft ? (draft) => saveBot(draft, true) : undefined
          }
          onRemove={(botId) => removeBot(botId, true)}
          onCancel={closeEditor}
          onDismiss={editingDraft ? dismissProposedBot : undefined}
          // Only with a host. A preview build has nothing to sign into, and a
          // Connect button there would offer a flow that cannot start.
          onConnectTool={client ? connectTool : undefined}
          onDisconnectTool={client ? disconnectTool : undefined}
          onOpenUrl={(url) => window.open(url, "_blank", "noopener,noreferrer")}
        />
      )}

      {scheduleEditor.open && editingSchedule && (
        <ScheduleEditorModal
          schedule={{
            scheduleId: editingSchedule.scheduleId,
            botId: editingSchedule.botId,
            name: editingSchedule.name,
            cron: editingSchedule.cron,
            prompt: editingSchedule.prompt,
            catchUp: editingSchedule.catchUp,
          }}
          bots={bots}
          error={scheduleError}
          onSave={saveSchedule}
          onRemove={removeSchedule}
          onCancel={closeScheduleEditor}
        />
      )}

      {menu?.kind === "thread" && (
        <ThreadContextMenu
          threadTitle={menu.thread.title}
          threadState={menu.thread.state}
          unread={unreadThreadIds.has(menu.thread.id)}
          position={menu.position}
          returnFocus={menu.opener}
          onClose={() => setMenu(null)}
          onMarkRead={() => markThreadRead(menu.thread.id)}
          onRename={() => openRename(menu.thread, menu.opener)}
          onFold={(policy) => foldThread(menu.thread.id, policy)}
          onArchive={() => archiveThread(menu.thread.id)}
          onUnarchive={() => unarchiveThread(menu.thread.id)}
          onDelete={() => askDelete(menu.thread, menu.opener)}
        />
      )}

      {menu?.kind === "bot" && (
        <BotContextMenu
          // The live row, so a pin that just landed reads as Unpin.
          bot={bots.find((bot) => bot.id === menu.bot.id) ?? menu.bot}
          unreadCount={Math.max(
            unreadCountByBot.get(menu.bot.id) ?? 0,
            bots.find((bot) => bot.id === menu.bot.id)?.unreadCount ?? 0,
          )}
          canReplace={bots.some(
            (bot) => !bot.isChief && bot.id !== menu.bot.id,
          )}
          position={menu.position}
          returnFocus={menu.opener}
          onClose={() => setMenu(null)}
          onTogglePin={() => toggleBotPin(menu.bot)}
          onMarkRead={() => markBotRead(menu.bot)}
          onReplace={() => openReplace(menu.bot, menu.opener)}
          onEdit={() => {
            setMenu(null);
            setEditor({ open: true, botId: menu.bot.id });
          }}
        />
      )}

      {renaming && (
        <RenameThreadModal
          // A fresh card per opening: B's card never inherits A's typing.
          key={renaming.token}
          title={renaming.title}
          error={renameError}
          pending={renaming.pending}
          returnFocus={renaming.opener}
          onSave={saveRename}
          onCancel={closeRename}
        />
      )}

      {confirmDelete && (
        <ConfirmDeleteDialog
          title={confirmDelete.title}
          returnFocus={confirmDelete.opener}
          onConfirm={confirmDeleteThread}
          onCancel={() => setConfirmDelete(null)}
        />
      )}

      {replacingBot && (
        <ReplacePinnedBotModal
          bot={replacingBot}
          returnFocus={replaceOpener}
          bots={bots}
          busy={replaceBusy}
          error={replaceError}
          onReplace={replacePinned}
          onCancel={() => {
            setReplacing(null);
            setReplaceError(null);
          }}
        />
      )}
    </div>
  );
}

/**
 * Both conversation views are keyed by the conversation they show. Without the
 * key, switching bot or thread is a props change rather than a remount, and the
 * composer's unsent draft follows you across — a half-typed instruction landing
 * in whichever session you opened next.
 */
function MainView({
  client,
  state,
  fixtures,
  inbox,
  notificationReadIds,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  board,
  boardLinks,
  boardUnavailableMessage,
  onReconnect,
  schedules,
  settings,
  hostTargets,
  devices,
  pulls,
  pullRequests,
  github,
  onSignIn,
  onEditSchedule,
  bots,
  templates,
  harnesses,
  harnessCatalogLoaded,
  onRefreshHarnesses,
  hostThreads,
  resolvedThread,
  selection,
  host,
  onSelect,
  onFoldThread,
  onUnarchiveThread,
  onOpenHostThread,
  onSend,
  onNotice,
  onOpenInboxThread,
  onInboxAction,
  onEditBot,
  onShapeBot,
  onAcceptDraft,
  onReviewDraft,
  drafts = [],
  onRunSetup,
}: {
  /** Present once the host has answered. A thread the host owns is rendered
      live — hydrated from `thread/transcript` and streamed from there (#14). */
  client: HostClient | null;
  state: MockState;
  /** Whether `state`'s fixtures may stand in where the host has not answered
      yet. False inside the app, where the pane paints empty instead. */
  fixtures: boolean;
  /** The Inbox, host-owned from the first answer (#22). */
  inbox: HostInbox;
  /** Unified persisted read notification IDs (JAB-012). */
  notificationReadIds: ReadonlySet<string>;
  onMarkNotificationRead: (
    notificationId: string,
    targetIds?: readonly string[],
  ) => Promise<boolean>;
  onMarkAllNotificationsRead: (
    targetIds?: readonly string[],
  ) => Promise<boolean>;
  /** In-app Kanban Board (JAB-015). */
  board: BoardState;
  /** Board linked sessions resolved across active, folded, archived & deleted states. */
  boardLinks: BoardLinkedThreads;
  boardUnavailableMessage: string | null;
  onReconnect?: () => void;
  /** Recurring jobs, host-owned from the first answer (#25). */
  schedules: Schedules;
  /** App-wide preferences (#26) and paired devices (#19, #29). */
  settings: Settings;
  /** Remote machines for Settings' opt-in list (JAB-023). */
  hostTargets: HostTargets;
  devices: Devices;
  /** The PR board, host-owned from the first answer (#28). */
  pulls: PullRequests;
  /** The board's rows: the host's once it has answered, else the fixtures
      where those are allowed, else none. */
  pullRequests: readonly PullRequest[];
  /** Whether GitHub can be asked as anybody, and as whom (#16). */
  github: GithubAuth;
  /** Open the GitHub sign-in dialog. */
  onSignIn: () => void;
  onEditSchedule: (scheduleId: string) => void;
  /** The crew, host-owned once `crew/list` has answered (#17). */
  bots: readonly Bot[];
  templates: readonly BotTemplate[];
  harnesses: readonly HarnessCard[];
  /** Whether `harnesses` is the host's catalog rather than the stand-in. */
  harnessCatalogLoaded: boolean;
  /** Re-read the catalog; absent without a host. */
  onRefreshHarnesses?: () => Promise<readonly HarnessCard[]>;
  /** Rows the host owns. Looked up before the fixtures, because a folder the
      host registered lists threads the mock reducer has never heard of. */
  hostThreads: readonly ThreadSummary[];
  /** The selected thread when the host owns it but no folder lists it — a
      bot's standing thread. Resolved one id at a time; see `useHostThread`. */
  resolvedThread: ThreadSummary | null;
  selection: Selection;
  host: HostTarget;
  onSelect: (selection: Selection) => void;
  /** Fold from the chat you are reading, not only from the sidebar row (#26). */
  onFoldThread: (threadId: string, policy?: FoldPolicy) => void;
  /** Restore an archived thread back to active (JAB-018). */
  onUnarchiveThread: (threadId: string) => void;
  /** Open a host-owned Code thread after a branch, and refresh the sidebar. */
  onOpenHostThread: (threadId: string) => void;
  onSend: (conversationId: string, text: string) => void;
  onNotice: (conversationId: string, itemId: string, actionId: string) => void;
  /** Open a card's thread — a reopen on the host, not just a navigation. */
  onOpenInboxThread: (threadId: string) => void;
  onInboxAction: (cardId: string, actionId: string) => void;
  onEditBot: (botId: string) => void;
  onShapeBot: (botId: string, draft: BotDraft) => void | Promise<void>;
  onAcceptDraft: (draftId: string) => void;
  drafts?: readonly import("./host").BotDraftView[];
  onReviewDraft?: (draftId: string) => void;
  /** Re-enter first-run setup without wiping the stored record. */
  onRunSetup: () => void;
}) {
  switch (selection.view) {
    case "new-chat":
      // Rendered by AppShell as the main pane so the composer can sit where
      // the conversation will. This branch is unreachable.
      return null;
    case "board": {
      return (
        <BoardView
          cards={board.cards ?? []}
          threads={boardLinks.threads}
          deletedThreadIds={boardLinks.deletedThreadIds}
          resolvingThreadIds={boardLinks.resolvingThreadIds}
          pullRequests={pullRequests}
          pullsLoading={!!client && pulls.pullRequests === null && !pulls.error}
          loading={board.loading && board.cards === null}
          unavailable={board.unavailable}
          unavailableMessage={boardUnavailableMessage}
          onReconnect={onReconnect}
          error={board.error}
          onCreate={board.create}
          onUpdate={board.update}
          onMove={board.move}
          onDelete={board.remove}
          onOpenThread={(threadId) => onSelect({ view: "thread", threadId })}
          onOpenPullRequests={(prId) =>
            onSelect(prId ? { view: "prs", prId } : { view: "prs" })
          }
        />
      );
    }
    case "inbox":
      return (
        <InboxView
          // The fixtures stand in only where there is no host to ask — `null`
          // is "not asked yet" (a preview build, a unit test), and an empty
          // array is the real answer of a morning with nothing waiting.
          cards={inbox.cards ?? (fixtures ? state.inbox : [])}
          schedules={schedules.schedules ?? []}
          pullRequests={pullRequests}
          readIds={notificationReadIds}
          error={inbox.error}
          loading={inbox.loading && inbox.cards === null}
          onOpenThread={onOpenInboxThread}
          onOpenSchedules={() => onSelect({ view: "schedules" })}
          onOpenPullRequests={(prId) =>
            onSelect(prId ? { view: "prs", prId } : { view: "prs" })
          }
          onRefreshSchedules={schedules.reload}
          onAction={onInboxAction}
          onMarkRead={onMarkNotificationRead}
          onMarkAllRead={onMarkAllNotificationsRead}
          notify={inbox.notify}
        />
      );
    case "settings":
      return (
        <SettingsView
          settings={settings.settings}
          harnesses={harnesses}
          harnessCatalogLoaded={harnessCatalogLoaded}
          onRefreshHarnesses={onRefreshHarnesses}
          error={settings.error}
          // The promise is handed to the pane rather than resolved here: it
          // keeps what was typed and shows the host's own refusal, which is
          // the sentence worth reading.
          onSave={settings.save}
          hostTargets={hostTargets}
          onRunSetup={onRunSetup}
          devices={devices.devices}
          devicesError={devices.error}
          onReloadDevices={devices.reload}
          // Handed down rather than resolved here so the row can show the
          // host's own refusal — "the local device cannot be revoked; it is
          // the host's own console" is the useful sentence.
          onRevokeDevice={devices.revoke}
        />
      );
    case "schedules":
      return (
        <SchedulesView
          schedules={schedules.schedules}
          bots={bots}
          error={schedules.error}
          onReload={schedules.reload}
          // The prompt keeps the draft and says why, so the promise is handed
          // straight to it rather than resolved into a shell-level error.
          onCreate={(draft) => schedules.save(null, draft)}
          onEdit={onEditSchedule}
          onToggle={(scheduleId, enabled) => {
            void schedules.setEnabled(scheduleId, enabled);
          }}
          onRunNow={(scheduleId) => {
            void schedules.runNow(scheduleId);
          }}
          onOpenThread={(threadId) => onSelect({ view: "thread", threadId })}
        />
      );
    case "prs":
      return (
        <PullRequestsView
          client={client}
          // Fixtures are only for previews without a host; a live host starts empty.
          pullRequests={pullRequests}
          initialPrId={selection.prId ?? null}
          onClearInitialPr={() => onSelect({ view: "prs" })}
          loading={!!client && pulls.pullRequests === null && !pulls.error}
          unavailable={pulls.unavailable}
          error={pulls.error}
          githubStatus={github.status}
          onSignIn={onSignIn}
          onRefresh={() => void pulls.refresh()}
          onOpenThread={(threadId) => onSelect({ view: "thread", threadId })}
          onAction={(prId, actionId) => {
            if (actionId !== "diff") return;
            const pr = pullRequests.find((row) => row.id === prId);
            // Keep the explicit GitHub link alongside the in-app workspace.
            if (pr) window.open(pr.url, "_blank", "noopener,noreferrer");
          }}
        />
      );
    case "thread": {
      const hostThread =
        hostThreads.find((t) => t.id === selection.threadId) ??
        (resolvedThread?.id === selection.threadId
          ? resolvedThread
          : undefined);
      // A real row gets the real transcript. The fixtures keep the mock
      // reducer, so the shell still renders before a host has answered.
      if (client && hostThread) {
        return (
          <LiveThreadView
            key={hostThread.id}
            client={client}
            thread={hostThread}
            harnesses={harnesses}
            host={host}
            onFold={(policy) => onFoldThread(hostThread.id, policy)}
            onUnarchive={() => onUnarchiveThread(hostThread.id)}
            onOpenPullRequest={() => onSelect({ view: "prs" })}
            onOpenThread={onOpenHostThread}
          />
        );
      }
      const thread =
        hostThread ??
        (fixtures
          ? state.threads.find((t) => t.id === selection.threadId)
          : undefined);
      // A deleted thread is not an error state — the Inbox is where work goes.
      if (!thread) {
        return (
          <div className="view">
            <div className="page-scroll">
              <div className="page page-empty">
                That thread is gone. Check the Inbox.
              </div>
            </div>
          </div>
        );
      }
      return (
        <ThreadView
          key={thread.id}
          thread={thread}
          harnesses={harnesses}
          host={host}
          items={state.transcripts[thread.id] ?? []}
          onSend={(text) => onSend(thread.id, text)}
          onAction={(itemId, actionId) => onNotice(thread.id, itemId, actionId)}
          onFold={(policy) => onFoldThread(thread.id, policy)}
          onUnarchive={() => onUnarchiveThread(thread.id)}
        />
      );
    }
    case "bot": {
      const bot = bots.find((b) => b.id === selection.botId);
      if (!bot) return <div className="view" />;
      const pendingDraft =
        drafts.find(
          (draft) =>
            draft.sourceBotId === bot.id &&
            (draft.status === "pending_review" || draft.status === "stale"),
        ) ?? null;
      const chatExtras = {
        bots,
        harnesses,
        templates,
        pendingDraft,
        onShape: (draft: BotDraft) => onShapeBot(bot.id, draft),
        onSelectBot: (botId: string) => onSelect({ view: "bot", botId }),
        onOpenSettings: () => onEditBot(bot.id),
        onAcceptDraft,
        onReviewDraft,
      };
      // A bot the host serves gets its real standing thread (#24). The
      // fixtures stay as the fallback for the same reason the thread case
      // keeps them — the shell renders before a host has answered — and the
      // method lookup is part of the test: a transport that predates
      // `crew/thread` has no thread to open, and a preview build drawing its
      // own fixtures is a better answer than an error where a chat should be.
      if (client && typeof client.botThread === "function") {
        return (
          <LiveChatView
            key={bot.id}
            client={client}
            bot={bot}
            host={host}
            {...chatExtras}
          />
        );
      }
      return (
        <ChatView
          key={bot.id}
          bot={bot}
          host={host}
          items={(fixtures && state.transcripts[bot.id]) || []}
          onSend={(text) => onSend(bot.id, text)}
          onAction={(itemId, actionId) => onNotice(bot.id, itemId, actionId)}
          {...chatExtras}
        />
      );
    }
  }
}

/**
 * The live host handshake (#8). The renderer never touches ACP stdio; this is
 * the whole of its relationship with the host until the feature issues land.
 */
function useHost() {
  const [client, setClient] = useState<HostClient | null>(null);
  const [hello, setHello] = useState<HelloResult | null>(null);
  const [hostError, setHostError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(true);
  const [reconnectEpoch, setReconnectEpoch] = useState(0);
  const [connectAttempt, setConnectAttempt] = useState(0);
  const clientRef = useRef<HostClient | null>(null);

  const reconnect = useCallback(async () => {
    const active = clientRef.current;
    // If the very first handshake failed (no client installed yet), retry the
    // initial `connectHost()` flow instead of returning a no-op.
    if (!active) {
      setConnecting(true);
      setHostError(null);
      setConnectAttempt((n) => n + 1);
      return;
    }
    if (typeof active.hello !== "function") return;
    setConnecting(true);
    setHostError(null);
    try {
      const result = await active.hello();
      setHello(result);
      setHostError(null);
      setReconnectEpoch((n) => n + 1);
    } catch (err) {
      setHello(null);
      setHostError(formatError(err));
    } finally {
      setConnecting(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let disconnect: (() => void) | undefined;
    let stopNotify: (() => void) | undefined;

    connectHost()
      .then(({ client: next, hello: result }) => {
        if (cancelled) {
          next.disconnect();
          return;
        }
        clientRef.current = next;
        disconnect = () => {
          next.disconnect();
          clientRef.current = null;
        };
        if (typeof next.onNotification === "function") {
          stopNotify = next.onNotification((notification) => {
            if (notification.method === HOST_DISCONNECTED) {
              setHello(null);
              setHostError("Host disconnected");
              setConnecting(false);
              return;
            }
            if (notification.method === HOST_RECONNECTED) {
              void reconnect();
            }
          });
        }
        setHello(result);
        setHostError(null);
        // Kept so the feature slices can call the host directly. The identity
        // is stable for the life of the connection, which is what lets it be an
        // effect dependency without re-fetching on every render.
        setClient(next);
      })
      .catch((err) => {
        if (!cancelled) setHostError(formatError(err));
      })
      .finally(() => {
        if (!cancelled) setConnecting(false);
      });

    return () => {
      cancelled = true;
      stopNotify?.();
      disconnect?.();
      setClient(null);
    };
  }, [reconnect, connectAttempt]);

  return { client, hello, hostError, connecting, reconnect, reconnectEpoch };
}

function hostLine(
  hello: HelloResult | null,
  hostError: string | null,
  connecting: boolean,
): string {
  // A healthy local host does not need a permanent device/version subtitle.
  // Keep transient connection state visible so failures remain actionable.
  if (connecting) return "Connecting to host…";
  if (hello && !hostError) return "";
  return hostError ?? "Host unreachable";
}

function formatError(err: unknown): string {
  if (err instanceof HostRpcError) {
    // The install hint rides along on an unavailable harness, which is the one
    // refusal New Chat can hand back that the user can do something about.
    return `${hostErrorText(err)} (${err.code})`;
  }
  return String(err);
}

/**
 * Allocate a fresh scratch workspace directory for a folderless thread
 * (JAB-017). Prefers the Tauri desktop command and falls back to the host RPC
 * (`folder/scratch`) when running in browser / live-host mode without Tauri.
 */
async function resolveScratchCwd(client: HostClient): Promise<string> {
  try {
    return await invoke<string>("scratch_workspace");
  } catch (err) {
    if (typeof client.scratchWorkspace === "function") {
      return (await client.scratchWorkspace()).path;
    }
    throw err;
  }
}

export default App;

/**
 * Every id a thread's unread bell rows answer to — the row's own id and its
 * read targets — keyed by thread. What Mark as read sends so a synthesized
 * row (a live ask, a schedule fire) clears in the same call as the cards.
 *
 * A grouped row (one pull request, cards on two threads) carries ids from
 * more than one thread; each id goes to the thread `ownerOf` says it is on,
 * so marking one thread read never names another thread's card (JAB-002).
 * Ids already read are left out: a grouped row stays unread while *any*
 * owner still has a card waiting, but only that owner's row keeps its dot.
 *
 * Ids with no known owner (a grouped row's synthesized `pr:` id, a live ask)
 * ride with the threads that still own an unread card in the same row, and
 * the host decides whether they really are theirs. Only when the row has no
 * unread owned card at all do they fall back to the row's own thread — so a
 * read primary card never lends its thread a dot for a sibling's unread card.
 */
function unreadIdsByThread(
  feed: readonly {
    id: string;
    threadId?: string;
    read: boolean;
    sleeping: boolean;
    readTargetIds: readonly string[];
  }[],
  ownerOf: (id: string) => string | undefined = () => undefined,
  isRead: (id: string) => boolean = () => false,
): Map<string, string[]> {
  const byThread = new Map<string, string[]>();
  const add = (threadId: string, id: string) => {
    const ids = byThread.get(threadId) ?? [];
    if (!ids.includes(id)) ids.push(id);
    byThread.set(threadId, ids);
  };
  for (const item of feed) {
    if (item.read || item.sleeping || !item.threadId) continue;
    const unread = [item.id, ...item.readTargetIds].filter((id) => !isRead(id));
    const owners = new Set<string>();
    for (const id of unread) {
      const owner = ownerOf(id);
      if (owner) owners.add(owner);
    }
    const homes = owners.size > 0 ? [...owners] : [item.threadId];
    for (const id of unread) {
      const owner = ownerOf(id);
      if (owner) add(owner, id);
      else for (const home of homes) add(home, id);
    }
  }
  return byThread;
}

/** How many distinct unread threads each key owns; unowned threads are skipped. */
function unreadThreadCounts(
  threadIds: Iterable<string>,
  keyOf: (threadId: string) => string | undefined,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const threadId of threadIds) {
    const key = keyOf(threadId);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}
