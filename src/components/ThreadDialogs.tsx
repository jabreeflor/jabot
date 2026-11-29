//! The two thread-menu items that need a second word from the user (JAB-003,
//! JAB-005).
//!
//! **Rename** is a small focused card rather than an inline field in the
//! sidebar row: the row is a button, the title in it is ellipsed at a few
//! dozen characters, and the thing being edited deserves to be seen whole.
//! The field opens holding the current title, selected, so typing replaces
//! it and an arrow key edits it. Enter saves; Escape, Cancel, or a click
//! outside leaves the old name exactly as it was. An empty title is refused
//! here, before the host refuses it, and the card stays open holding what was
//! typed so a host refusal is something to fix rather than lose.
//!
//! **Delete** asks, and names the thread in the question, because the menu
//! that opened it is gone by the time anyone reads this and a mis-aimed
//! right-click has to be visible *before* the irreversible part. Focus starts
//! on Cancel, so a reflexive Enter is the safe answer.

import { useId, useState, type FormEvent } from "react";

import { Modal } from "./Modal";

/** Mirrors `THREAD_TITLE_MAX` in the host's `store/overlay.rs`. */
export const THREAD_TITLE_MAX = 200;

export function RenameThreadModal({
  title,
  error,
  pending = false,
  returnFocus,
  onSave,
  onCancel,
}: {
  title: string;
  /** What the host said, when it refused the last save. */
  error?: string | null;
  /** A save is in flight. Save holds still so a second Enter or click
      cannot send the same rename twice (JAB-003). */
  pending?: boolean;
  /** The sidebar row the Rename item was picked for. Focus goes back to it
      on Escape, Cancel, or Save (JAB-001) — the input focuses and selects
      itself on mount, so the modal cannot learn the opener on its own. */
  returnFocus?: HTMLElement | null;
  /** Resolves when saved; the card closes from the caller. */
  onSave: (title: string) => void;
  onCancel: () => void;
}) {
  const inputId = useId();
  const hintId = useId();
  const [value, setValue] = useState(title);
  const [touched, setTouched] = useState(false);
  const trimmed = value.trim();
  const invalid =
    trimmed.length === 0
      ? "A thread needs a name."
      : trimmed.length > THREAD_TITLE_MAX
        ? `Keep it under ${THREAD_TITLE_MAX} characters.`
        : null;
  const shown = touched ? (invalid ?? error ?? null) : (error ?? null);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setTouched(true);
    if (invalid) return;
    if (trimmed === title.trim()) {
      // Nothing changed: closing is the whole of the answer.
      onCancel();
      return;
    }
    onSave(trimmed);
  }

  return (
    <Modal
      title="Rename thread"
      onClose={onCancel}
      className="rename-modal"
      returnFocus={returnFocus}
    >
      <form onSubmit={submit} noValidate>
        <label className="mlab" htmlFor={inputId}>
          Name
        </label>
        <input
          id={inputId}
          type="text"
          className="mfield"
          value={value}
          maxLength={THREAD_TITLE_MAX + 50}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={shown ? true : undefined}
          aria-describedby={shown ? hintId : undefined}
          ref={(node) => {
            // Select once, on first mount, so typing replaces the old name.
            if (node && !node.dataset.selected) {
              node.dataset.selected = "1";
              node.select();
            }
          }}
          onChange={(event) => {
            setValue(event.target.value);
            setTouched(true);
          }}
        />
        {shown && (
          <p className="modal-error rename-error" id={hintId} role="alert">
            {shown}
          </p>
        )}
        <div className="macts">
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn primary"
            disabled={Boolean(invalid) || pending}
            aria-busy={pending || undefined}
          >
            {pending ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ConfirmDeleteDialog({
  title,
  busy = false,
  error,
  returnFocus,
  onConfirm,
  onCancel,
}: {
  title: string;
  /** The delete is in flight: both buttons hold still. */
  busy?: boolean;
  error?: string | null;
  /** The sidebar row the Delete item was picked for (JAB-001). */
  returnFocus?: HTMLElement | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const bodyId = useId();
  return (
    <Modal
      title="Delete thread?"
      role="alertdialog"
      describedBy={bodyId}
      className="confirm-modal"
      initialFocus="[data-confirm-cancel]"
      returnFocus={returnFocus}
      onClose={busy ? () => undefined : onCancel}
    >
      <p className="confirm-body" id={bodyId}>
        <strong className="confirm-target">“{title}”</strong> will be removed
        from the sidebar, its session stopped and its worktree released. Other
        threads are not touched. This cannot be undone.
      </p>
      {error && (
        <p className="modal-error" role="alert">
          {error}
        </p>
      )}
      <div className="macts">
        <button
          type="button"
          className="btn"
          data-confirm-cancel
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="btn destructive"
          disabled={busy}
          onClick={onConfirm}
        >
          {busy ? "Deleting…" : "Delete thread"}
        </button>
      </div>
    </Modal>
  );
}
