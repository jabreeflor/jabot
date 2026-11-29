//! Overlay shell for the bot editor and other cards that sit on top of the app.
//!
//! The prototype toggled a class and left the keyboard behind. A modal here
//! actually behaves: Escape closes it, a click on the backdrop closes it, focus
//! moves inside on open, Tab is trapped so it cannot wander back into the
//! sidebar underneath, and closing puts focus back on the control that opened
//! it.

import { useEffect, useId, useRef, type ReactNode } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal({
  title,
  onClose,
  children,
  role = "dialog",
  describedBy,
  className,
  initialFocus,
  returnFocus,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** `alertdialog` for a confirmation that interrupts a destructive act. */
  role?: "dialog" | "alertdialog";
  /** Id of the element whose text says what the dialog is asking. */
  describedBy?: string;
  className?: string;
  /** Selector for the control to focus on open, when it should not be the
      first one — Cancel, say, on a dialog whose first button deletes. */
  initialFocus?: string;
  /** Where focus goes when the modal closes. Without it, the modal returns
      focus to whatever was focused when it mounted — which is the wrong
      answer when a field inside it focused itself first (a Rename input
      that selects its text does, in Chromium) or when the control that
      opened it was a menu item that is already gone. Pass the element the
      gesture began on (JAB-001). */
  returnFocus?: HTMLElement | null;
}) {
  const headingId = useId();
  const modalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const modal = modalRef.current;
    if (!modal) return;
    const previous =
      returnFocus !== undefined
        ? returnFocus
        : document.activeElement instanceof HTMLElement &&
            !modal.contains(document.activeElement)
          ? document.activeElement
          : null;
    (
      (initialFocus && modal.querySelector<HTMLElement>(initialFocus)) ||
      modal.querySelector<HTMLElement>(FOCUSABLE)
    )?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
    // Focus moves in once, on open; a changed selector later is not a reason
    // to yank it back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const dialogs = document.querySelectorAll(
        '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]',
      );
      if (dialogs[dialogs.length - 1] !== modalRef.current) return;
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;

      const modal = modalRef.current;
      if (!modal) return;
      const focusable = [...modal.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && (active === first || !modal.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  return (
    // mousedown, not click: releasing a text selection over the backdrop is not
    // a request to throw the form away.
    <div
      className="overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={className ? `modal ${className}` : "modal"}
        role={role}
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={describedBy}
        ref={modalRef}
      >
        <h2 id={headingId}>{title}</h2>
        {children}
      </div>
    </div>
  );
}

/** The small uppercase label above each field. */
export function FieldLabel({
  htmlFor,
  children,
}: {
  htmlFor?: string;
  children: ReactNode;
}) {
  return htmlFor ? (
    <label className="mlab" htmlFor={htmlFor}>
      {children}
    </label>
  ) : (
    <div className="mlab">{children}</div>
  );
}
