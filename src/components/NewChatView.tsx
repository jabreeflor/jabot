//! New Chat: the empty window that spawns a code thread.
//!
//! This is a main-pane chat surface, not a card. The shape is the one a new
//! conversation actually has — a short greeting, a large composer, and one
//! calm control bar beneath it — because picking an engine and a folder used
//! to be a modal that sat *on top of* the chat you were about to have, and
//! sending the first message was a second step on a different screen.
//!
//! The bar under the composer (JAB-025/026) reads left to right as "who and
//! how": harness, model, effort, permission mode — then, on the right,
//! "where": folder and machine. Effort and permission draw only when the
//! harness supports them. Each starts from that harness's Settings default
//! (JAB-021); a change here is this session's and goes straight into
//! `thread/open`, never back into Settings.
//!
//! What the chips show is what the session gets. Effort and permission go on
//! the wire explicitly for every harness that offers them — `"default"` and
//! `""` included — so a Settings default saved by another client after this
//! window opened can never start a session in a mode the chip did not show.
//! For the same reason nothing starts until `settings/get` has answered: a
//! chip drawn before the defaults land would be showing a guess.
//!
//! Harness is still picked *per thread*, not per bot — Code owns many folder
//! threads and any one of them may run a different engine than Code's default
//! (#6). The folder is the repo the thread will work in; "No folder" is a
//! scratch session with no worktree.
//!
//! A folder thread always gets its own worktree. The Advanced disclosure that
//! offered the checkout opt-out and a base branch (#23, #92) is gone: a fresh
//! worktree per thread is what stops two threads in one repo standing on each
//! other's uncommitted work. `thread/open` still accepts `useCheckout` and
//! `baseRef` — the Rust host honours both and `tests/e2e/worktree.test.ts`
//! drives them — but nothing this window sends sets either, so the base ref
//! is the host's default and the tree is always fresh.

import { useState, type FormEvent, type KeyboardEvent } from "react";

import type { HarnessDefault, HostTarget as DiscoveredTarget } from "../host";
import { Greeting } from "./Greeting";
import { HarnessMark } from "./HarnessIcon";
import { HostConfirm, HostTargetPicker, LOCAL_TARGET } from "./HostPicker";
import { ArrowUpIcon, FolderIcon, MicIcon, PlusIcon } from "./Icon";
import { ModelChip } from "./ModelChip";
import { Select, type SelectOption } from "./Select";
import { EffortChip, PermissionChip } from "./SessionChips";
import {
  YOLO,
  defaultControls,
  hasEffort,
  hasPermissionChoice,
  retiredModel,
  type SessionControls,
} from "./sessionControls";
import { WorkspacePicker, type WorkspaceActions } from "./WorkspacePicker";
import type { Folder, HarnessCard, HostTarget, NewChatDraft } from "./types";

const UNTITLED = "Untitled session";

const FALLBACK_HOST: HostTarget = {
  hostId: "local",
  name: "This Mac",
  reachable: true,
};

export function NewChatView({
  harnesses,
  folders,
  defaultFolderId = null,
  defaultHarnessId,
  harnessDefaults,
  playfulGreetings = true,
  settingsReady = true,
  error = null,
  workspaceActions,
  host = FALLBACK_HOST,
  hostTargets = [],
  onConfirmHost,
  onStart,
}: {
  harnesses: readonly HarnessCard[];
  folders: readonly Folder[];
  defaultFolderId?: string | null;
  defaultHarnessId?: string;
  /** Settings › Harnesses defaults. Read live, so an answer that lands after
      the window opened still seeds every control nobody has touched. */
  harnessDefaults?: Record<string, HarnessDefault>;
  playfulGreetings?: boolean;
  /** `false` until `settings/get` and the harness catalog have answered.
      Starting is held until then so the chips show the real defaults. */
  settingsReady?: boolean;
  /** Why the last attempt did not start a session. The window stays holding
      the draft, because a refused spawn is something to fix and retry. */
  error?: string | null;
  workspaceActions?: WorkspaceActions;
  host?: HostTarget;
  /** `host/targets`: This Mac plus discovered peers. Only opted-in peers are
      offered here; Settings is where a machine is opted in. */
  hostTargets?: readonly DiscoveredTarget[];
  /** Store a machine in `confirmedHosts` before its first use. */
  onConfirmHost?: (targetId: string) => Promise<unknown>;
  onStart: (draft: NewChatDraft) => void | Promise<void>;
}) {
  const [chosenHarnessId, setHarnessId] = useState(
    defaultHarnessId ?? harnesses[0]?.id ?? "",
  );
  // This session's changes, per harness, so switching engines and back keeps
  // what was picked. Absent keys fall through to the Settings default.
  const [overrides, setOverrides] = useState<
    Record<string, Partial<SessionControls>>
  >({});
  const [folder, setFolder] = useState(defaultFolderId ?? "");
  const [targetId, setTargetId] = useState(LOCAL_TARGET);
  // The row the user picked, kept so a machine that drops out of the next
  // `host/targets` answer stays on the chip as unavailable instead of the
  // chip quietly falling back to This Mac.
  const [pickedRemote, setPickedRemote] = useState<DiscoveredTarget | null>(
    null,
  );
  const [confirming, setConfirming] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const harnessId = harnesses.some((harness) => harness.id === chosenHarnessId)
    ? chosenHarnessId
    : (harnesses[0]?.id ?? "");
  const selectedHarness = harnesses.find((harness) => harness.id === harnessId);
  const selectedFolder = folders.find((row) => row.id === folder);
  const saved = selectedHarness
    ? harnessDefaults?.[selectedHarness.id]
    : undefined;
  const picked = (selectedHarness && overrides[selectedHarness.id]) ?? {};
  const controls: SessionControls = selectedHarness
    ? { ...defaultControls(selectedHarness, saved), ...picked }
    : { model: "", effort: "", permissionMode: "default" };

  const selectedModel =
    selectedHarness?.models && !selectedHarness.models.includes(controls.model)
      ? ""
      : controls.model;
  const retired = selectedHarness ? retiredModel(selectedHarness, saved) : null;
  const showEffort = selectedHarness ? hasEffort(selectedHarness) : false;
  const showPermission = selectedHarness
    ? hasPermissionChoice(selectedHarness)
    : false;

  // Only an explicit pick of This Mac runs locally. Anything else — a live
  // peer, or one that has since vanished — holds the draft.
  const local = targetId === LOCAL_TARGET;
  const liveRemote = local
    ? undefined
    : hostTargets.find(
        (row) => row.id === targetId && !row.local && row.optedIn,
      );
  const missingRemote =
    !local && !liveRemote
      ? {
          ...(pickedRemote ?? {
            id: targetId,
            label: targetId,
            local: false,
            optedIn: true,
            confirmed: false,
            ips: [],
          }),
          online: false,
          optedIn: true,
        }
      : null;
  const remote = liveRemote ?? missingRemote;
  const pickerTargets = missingRemote
    ? [...hostTargets.filter((row) => row.id !== targetId), missingRemote]
    : hostTargets;
  const pendingConfirm =
    confirming && liveRemote?.id === confirming && !liveRemote.confirmed
      ? liveRemote
      : null;
  const canStart = Boolean(harnessId) && local && settingsReady;

  function pick(patch: Partial<SessionControls>) {
    if (!selectedHarness) return;
    const id = selectedHarness.id;
    setOverrides((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }

  function pickTarget(id: string) {
    setTargetId(id);
    const row = hostTargets.find((candidate) => candidate.id === id);
    setPickedRemote(row && !row.local ? row : null);
    setConfirming(row && !row.local && !row.confirmed ? id : null);
  }

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setWorkspaceError(null);
    try {
      await action();
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function start(task: string) {
    if (!canStart) return;
    const harness = selectedHarness;
    // Explicit on the wire, Default included: an omitted field inherits the
    // host's saved default, which may have changed since this chip was drawn.
    // `""` is "the harness's own effort for this session".
    const effort =
      harness && hasEffort(harness)
        ? harness.effortLevels?.includes(controls.effort)
          ? controls.effort
          : ""
        : undefined;
    const permissionMode =
      harness && hasPermissionChoice(harness)
        ? harness.permissionModes?.includes(controls.permissionMode)
          ? controls.permissionMode
          : "default"
        : undefined;
    void run(async () => {
      await onStart({
        harnessId,
        folderId: folder || null,
        task,
        ...(harness?.supportsModels &&
        (selectedModel || picked.model !== undefined)
          ? { model: selectedModel }
          : {}),
        ...(effort !== undefined ? { effort } : {}),
        ...(permissionMode !== undefined ? { permissionMode } : {}),
      });
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    start(text.trim() || UNTITLED);
  }

  function onComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    start(text.trim() || UNTITLED);
  }

  const workspaceOptions: SelectOption[] = [
    { value: "", label: "No folder", icon: <FolderIcon /> },
    ...folders.map((row) => ({
      value: row.id,
      label: row.name,
      icon: <FolderIcon />,
      detail: row.path,
    })),
  ];
  const harnessOptions: SelectOption[] = harnesses.map((harness) => ({
    value: harness.id,
    label: harness.label,
    icon: (
      <span className="mselect-mark" style={{ color: harness.accent }}>
        <HarnessMark harnessId={harness.id} />
      </span>
    ),
    detail:
      harness.available === false
        ? (harness.installHint ?? "Not installed")
        : harness.blurb,
  }));

  return (
    <div className="view newchat" role="region" aria-label="New chat">
      <div className="newchat-stage">
        <Greeting playful={playfulGreetings} accent={selectedHarness?.accent} />

        {!harnessId && (
          <p role="status">Enable a harness in Settings to start a chat.</p>
        )}
        <form className="newchat-box" onSubmit={submit}>
          <textarea
            value={text}
            placeholder="Plan, build, or describe a change"
            aria-label="Plan, build, or describe a change"
            disabled={busy}
            autoFocus
            rows={3}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onComposerKeyDown}
          />
          <div className="newchat-toolbar">
            <button
              type="button"
              className="round-btn"
              aria-label="Attach"
              disabled={busy}
            >
              <PlusIcon />
            </button>
            <span className="newchat-toolbar-grow" />
            <button
              type="submit"
              className="round-btn send-hero"
              aria-label={text.trim() ? "Send" : "Start session"}
              disabled={busy || !canStart}
            >
              {text.trim() ? <ArrowUpIcon /> : <MicIcon />}
            </button>
          </div>
        </form>

        <div
          className="newchat-controls"
          role="group"
          aria-label="Session settings"
        >
          <div className="newchat-controls-start">
            <Select
              variant="chip"
              aria-label={`Harness: ${selectedHarness?.label ?? "Harness"}`}
              value={harnessId}
              options={harnessOptions}
              onChange={setHarnessId}
              disabled={busy}
            />
            {selectedHarness?.supportsModels && (
              <ModelChip
                harness={selectedHarness}
                value={selectedModel}
                disabled={busy}
                onChange={(model) => pick({ model })}
              />
            )}
            {selectedHarness && showEffort && (
              <EffortChip
                harness={selectedHarness}
                value={controls.effort}
                disabled={busy}
                onChange={(effort) => pick({ effort })}
              />
            )}
            {selectedHarness && showPermission && (
              <PermissionChip
                harness={selectedHarness}
                value={controls.permissionMode}
                disabled={busy}
                onChange={(permissionMode) => pick({ permissionMode })}
              />
            )}
          </div>
          <div className="newchat-controls-end">
            <Select
              variant="chip"
              aria-label={`Workspace: ${selectedFolder?.name ?? "No folder"}`}
              value={folder}
              options={workspaceOptions}
              onChange={setFolder}
              disabled={busy}
            />
            <HostTargetPicker
              targets={pickerTargets}
              value={targetId}
              onChange={pickTarget}
              localName={host.name}
              localReachable={host.reachable}
              disabled={busy}
            />
          </div>
        </div>

        {pendingConfirm && onConfirmHost && (
          <HostConfirm
            target={pendingConfirm}
            localName={host.name}
            onConfirm={async () => {
              await onConfirmHost(pendingConfirm.id);
              setConfirming(null);
            }}
            onCancel={() => pickTarget(LOCAL_TARGET)}
          />
        )}
        {remote && !pendingConfirm && (
          <p className="workspace-hint newchat-remote" role="status">
            {missingRemote
              ? `${remote.label} is no longer available. Switch to ${host.name} to start.`
              : remote.online
                ? `${remote.label} is confirmed. Running sessions on another machine is not available yet — switch to ${host.name} to start.`
                : `${remote.label} is offline. Reconnect it to Tailscale, or switch to ${host.name} to start.`}
          </p>
        )}

        {controls.permissionMode === YOLO && showPermission && (
          <p className="workspace-hint newchat-yolo" role="status">
            YOLO: this session edits files and runs commands without asking.
          </p>
        )}
        {retired && (
          <p className="workspace-hint" role="status">
            Your saved default model {retired} is no longer offered. This
            session uses {selectedModel ? selectedModel : "the harness default"}{" "}
            — update it in Settings.
          </p>
        )}

        <WorkspacePicker
          onChange={setFolder}
          actions={workspaceActions}
          busy={busy}
          run={run}
        />

        {!settingsReady && harnessId && (
          <p className="workspace-hint" role="status">
            Loading your Settings defaults…
          </p>
        )}
        {busy && (
          <p className="workspace-hint" role="status">
            Preparing your workspace…
          </p>
        )}
        {selectedHarness?.available === false && (
          <p className="workspace-hint" role="status">
            {selectedHarness.installHint ?? "Not installed"}
          </p>
        )}
        {selectedHarness?.id === "opencode" &&
          selectedHarness.available !== false && (
            <p className="workspace-hint" role="status">
              Model follows the project `opencode.json` unless you pick one
              here.
              {selectedHarness.accountIsolation
                ? ` ${selectedHarness.accountIsolation}`
                : ""}
            </p>
          )}

        {(workspaceError || error) && (
          <p className="modal-error" role="alert">
            {workspaceError || error}
          </p>
        )}
      </div>
    </div>
  );
}
