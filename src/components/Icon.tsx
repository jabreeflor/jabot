//! The prototype's icon set, verbatim paths — plus the glyphs that used to be
//! typed as characters (＋, ✓, ✗, ●, 🖥, 🎙, …) and now render as SVG so they
//! look the same on every platform instead of falling back to whatever the
//! system's symbol or emoji font does.
//!
//! They are drawn, not imported, because a sprite dependency would be more
//! machinery than SVG. Every icon is decorative — the control around it
//! carries the accessible name — so all of them are hidden from the
//! accessibility tree.

import type { ReactNode } from "react";

type IconProps = { className?: string };

type FolderIconProps = IconProps & {
  /** Expanded folders draw an open one. Default closed, for callers with no state. */
  open?: boolean;
};

function Stroke({
  className,
  width = 2.4,
  dataOpen,
  children,
}: IconProps & {
  width?: number;
  /** State an icon draws rather than announces — styled, and asserted in tests. */
  dataOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-open={dataOpen === undefined ? undefined : String(dataOpen)}
    >
      {children}
    </svg>
  );
}

export function SearchIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={2.5}>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </Stroke>
  );
}

export function BellIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <path d="M18 8a6 6 0 1 0-12 0c0 6-2.5 7.5-2.5 7.5h17S18 14 18 8Z" />
      <path d="M10.2 19.5a2 2 0 0 0 3.6 0" />
    </Stroke>
  );
}

/** Three-column kanban board glyph for the in-app Board view (JAB-015). */
export function BoardIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M9 4v16" />
      <path d="M15 4v16" />
    </Stroke>
  );
}

export function PullRequestIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <circle cx="6" cy="6" r="2.6" />
      <circle cx="6" cy="18" r="2.6" />
      <circle cx="18" cy="18" r="2.6" />
      <path d="M6 8.6v6.8" />
      <path d="M13.5 6H16a2 2 0 0 1 2 2v7.4" />
      <path d="M15.5 3.5 13 6l2.5 2.5" />
    </Stroke>
  );
}

/** The merged variant curves back into the base branch instead of arrowing in. */
export function PullRequestMergedIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <circle cx="6" cy="6" r="2.6" />
      <circle cx="6" cy="18" r="2.6" />
      <circle cx="18" cy="18" r="2.6" />
      <path d="M6 8.6v6.8" />
      <path d="M6 9a9 9 0 0 0 9 9" />
    </Stroke>
  );
}

/** A branch splitting off a trunk. Used on the chat header's location chip,
    where the branch name is the thing being labelled (#23). */
export function BranchIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <circle cx="6" cy="5" r="2.4" />
      <circle cx="6" cy="19" r="2.4" />
      <circle cx="18" cy="9" r="2.4" />
      <path d="M6 7.4v9.2" />
      <path d="M18 11.4c0 3.2-2.6 5.2-6 5.6" />
    </Stroke>
  );
}

/**
 * Show or hide the left rail. A window split the way the shell is split: a
 * narrow column on the left, the main pane on the right. The control that
 * wears it already says "Hide sidebar" / "Show sidebar", so the glyph is
 * decorative — same contract as every other icon here.
 */
export function SidebarIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M9 4v16" />
    </Stroke>
  );
}

/** App preferences in the profile footer. */
export function GearIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <path d="m9.5 3-.5 2a7.5 7.5 0 0 0-1.5.9l-2-.6L3 9.6l1.5 1.4a7.5 7.5 0 0 0 0 2L3 14.4l2.5 4.3 2-.6A7.5 7.5 0 0 0 9 19l.5 2h5l.5-2a7.5 7.5 0 0 0 1.5-.9l2 .6 2.5-4.3-1.5-1.4a7.5 7.5 0 0 0 0-2L21 9.6l-2.5-4.3-2 .6A7.5 7.5 0 0 0 15 5l-.5-2Z" />
      <circle cx="12" cy="12" r="3" />
    </Stroke>
  );
}

/**
 * Settings — sliders, not a gear.
 *
 * A gear is the convention and it does not survive 14px: the teeth close up
 * and it reads as a sun. Three tracks with a knob each stay legible at the
 * size the folder row actually draws them, which is the only size that
 * matters here.
 */
export function SlidersIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <path d="M4 7h11M18.5 7H20M4 12h3.5M11 12h9M4 17h8.5M16 17h4" />
      <circle cx="16.75" cy="7" r="1.75" />
      <circle cx="9.25" cy="12" r="1.75" />
      <circle cx="14.25" cy="17" r="1.75" />
    </Stroke>
  );
}

export function InboxIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <path d="M22 12h-5.5l-1.5 2.5h-6L7.5 12H2" />
      <path d="M5.4 5.6 2 12v5a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5l-3.4-6.4A2 2 0 0 0 16.8 4.5H7.2a2 2 0 0 0-1.8 1.1Z" />
    </Stroke>
  );
}

/** Schedules. A clock, because the thing a schedule is about is a time. */
/**
 * A paired device: a phone, because that is what every device other than this
 * Mac actually is (#19, #29).
 *
 * A laptop glyph would have been the neutral choice and the wrong one — the
 * nav row it labels is about the things that are *not* this machine, and a
 * second laptop beside "Settings" reads as another copy of the app.
 */
export function DeviceIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <rect x="7" y="3" width="10" height="18" rx="2.5" />
      <path d="M10.8 18.2h2.4" />
    </Stroke>
  );
}

export function ClockIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5.2l3.2 2" />
    </Stroke>
  );
}

/**
 * The folder in the code section, drawn in two parts so that it can open.
 *
 * A folder row already carries a chevron, so a folder glyph that never changed
 * was the row saying "collapsed" once and drawing a box the second time. The
 * shell and the front panel are separate paths instead: closed, the panel's
 * sides sit exactly on the shell's and the pair renders as the one outline it
 * always was; open, the panel shears out and settles, and the glyph is the
 * thing the row is about rather than a label for it.
 *
 * The motion lives in `sidebar.css` (`.folder-glyph`) because it is the same
 * transition the chevron beside it runs, and reduced motion has to be able to
 * take both away and still leave two honest states.
 */
export function FolderIcon({ className, open = false }: FolderIconProps) {
  return (
    <Stroke
      className={className ? `folder-glyph ${className}` : "folder-glyph"}
      width={1.8}
      dataOpen={open}
    >
      <path
        className="folder-shell"
        d="M3.2 9.8V7.2a2 2 0 0 1 2-2h3.8a2 2 0 0 1 1.5.7l1.9 2.3h6.4a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5.2a2 2 0 0 1-2-2Z"
      />
      <path
        className="folder-front"
        d="M3.2 9.8h17.6V17a2 2 0 0 1-2 2H5.2a2 2 0 0 1-2-2Z"
      />
    </Stroke>
  );
}

export function ChevronDownIcon({ className }: IconProps) {
  return (
    <Stroke className={className}>
      <path d="M6 9l6 6 6-6" />
    </Stroke>
  );
}

export function ChevronRightIcon({ className }: IconProps) {
  return (
    <Stroke className={className}>
      <path d="M9 6l6 6-6 6" />
    </Stroke>
  );
}

/** Inspect changes: two stacked revisions. */
export function DiffIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <path d="M8 5h10v14H8Z" />
      <path d="M6 7H4v14h10v-2" />
    </Stroke>
  );
}

/** Commit or push: an arrow leaving the tree. */
export function UploadIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <path d="M12 16V5" />
      <path d="M7 9.5 12 4.5 17 9.5" />
      <path d="M5 19h14" />
    </Stroke>
  );
}

/** Compare branch: two tips meeting. */
export function CompareIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <circle cx="6" cy="6" r="2.2" />
      <circle cx="18" cy="18" r="2.2" />
      <path d="M6 8.2v5.2A3.6 3.6 0 0 0 9.6 17H16" />
      <path d="M18 15.8V10.6A3.6 3.6 0 0 0 14.4 7H8" />
    </Stroke>
  );
}

export function FileIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <path d="M7 3.5h7l5 5V20a1.5 1.5 0 0 1-1.5 1.5h-10.5A1.5 1.5 0 0 1 5.5 20V5A1.5 1.5 0 0 1 7 3.5Z" />
      <path d="M14 3.5V9h5" />
    </Stroke>
  );
}

/** A prompt caret: what a code session is, as opposed to a bot with a face. */
export function CodeSessionIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.9}>
      <path d="M4 17l6-5-6-5" />
      <path d="M12 19h8" />
    </Stroke>
  );
}

export function ArchiveIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <rect x="2" y="4" width="20" height="5" rx="1" />
      <path d="M4 9v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9" />
      <path d="M10 13h4" />
    </Stroke>
  );
}

export function TrashIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <path d="M3 6h18" />
      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </Stroke>
  );
}

/** The host affordance in the chat header: this Mac, drawn as a monitor. */
export function MonitorIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={2}>
      <rect x="2.5" y="4" width="19" height="13" rx="2" />
      <path d="M8.5 21h7" />
      <path d="M12 17v4" />
    </Stroke>
  );
}

/** The composer's decorative mic. */
export function MicIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={2}>
      <rect x="9" y="2.5" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
      <path d="M12 18v3.5" />
    </Stroke>
  );
}

/** Stop, in the mic's place while a turn is running. */
export function StopIcon({ className }: IconProps) {
  return (
    <Stroke className={className}>
      <rect
        x="7"
        y="7"
        width="10"
        height="10"
        rx="1.5"
        fill="currentColor"
        stroke="none"
      />
    </Stroke>
  );
}

export function PlusIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={2}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </Stroke>
  );
}

/** A check: a passing CI check, a finished tool call. */
export function CheckIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={3}>
      <path d="M4.5 12.5l5 5.5 10-11.5" />
    </Stroke>
  );
}

/** An ✗: a failed check or tool call — and, smaller, the dismiss button. */
export function CrossIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={2.8}>
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </Stroke>
  );
}

/** A filled dot: a passing CI check, a finished tool call. */
export function DotIcon({ className }: IconProps) {
  return (
    <Stroke className={className}>
      <circle cx="12" cy="12" r="7" fill="currentColor" stroke="none" />
    </Stroke>
  );
}

/** A dotted ring: pending — the dot's outline until something is running. */
export function RingIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={2.2}>
      <circle cx="12" cy="12" r="6.5" strokeDasharray="2.6 3.1" />
    </Stroke>
  );
}

/** The eight-spoked spark on the "Long-running" pill. */
export function SparkIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={2.6}>
      <path d="M12 3.5v17" />
      <path d="M3.5 12h17" />
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </Stroke>
  );
}

/** The toolblock's line marker, in the terminal's ▸ shape. */
export function CaretRightIcon({ className }: IconProps) {
  return (
    <Stroke className={className}>
      <path d="M9 6.2l7.6 5.8L9 17.8Z" fill="currentColor" stroke="none" />
    </Stroke>
  );
}

/**
 * Overlapping squares: copy. The glyph is the two rectangles, not a
 * clipboard, so it stays legible at the 15px the message action row draws.
 */
export function CopyIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <rect x="9" y="9" width="10" height="10" rx="2" />
      <rect x="5" y="5" width="10" height="10" rx="2" />
    </Stroke>
  );
}

/** Send: the composer's submit, and the one on the schedule prompt (#25). */
export function ArrowUpIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={2.6}>
      <path d="M12 19.5V5" />
      <path d="M5.5 11.5L12 5l6.5 6.5" />
    </Stroke>
  );
}

/** Add a reaction — a quiet face, not a character, so every platform draws it. */
export function SmileIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={2.2}>
      <circle cx="12" cy="12" r="7.5" />
      <path d="M9 10.2v.4" />
      <path d="M15 10.2v.4" />
      <path d="M8.6 14c.8 1.4 2.1 2.1 3.4 2.1S14.6 15.4 15.4 14" />
    </Stroke>
  );
}

/** Back: out of the schedule prompt and into the list behind it. */
export function ArrowLeftIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={2.4}>
      <path d="M19 12H5" />
      <path d="M11.5 5.5L5 12l6.5 6.5" />
    </Stroke>
  );
}

/** Permission mode: a shield. YOLO wears it in amber. */
export function ShieldIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.9}>
      <path d="M12 2.8 4.5 5.6v5.6c0 4.7 3.1 8.6 7.5 10 4.4-1.4 7.5-5.3 7.5-10V5.6z" />
    </Stroke>
  );
}

/** Effort: a small gauge. */
export function GaugeIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.9}>
      <path d="M4 17a8 8 0 1 1 16 0" />
      <path d="m12 17 4-5" />
    </Stroke>
  );
}

/** Pin a bot under Chief (JAB-006): a push-pin, point down. */
export function PinIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <path d="M9 3.5h6" />
      <path d="M10 3.5v5.2L7 12.5v1.5h10v-1.5l-3-3.8V3.5" />
      <path d="M12 14v6.5" />
    </Stroke>
  );
}

/** Unpin: the same pin, struck through, so the two read as a pair. */
export function UnpinIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <path d="M9 3.5h6" />
      <path d="M10 3.5v5.2L7 12.5v1.5h10v-1.5l-3-3.8V3.5" />
      <path d="M12 14v6.5" />
      <path d="M4 4l16 16" />
    </Stroke>
  );
}

/** Rename: a pencil on a line. */
export function PencilIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3Z" />
      <path d="M14.5 7.5l3 3" />
    </Stroke>
  );
}

/** Mark as read: a ring with a check in it — the dot, answered. */
export function MarkReadIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8.5 12.2l2.4 2.4 4.6-4.9" />
    </Stroke>
  );
}

/** Replace with a different bot: two arrows trading places. */
export function SwapIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <path d="M4 8h14" />
      <path d="M14.5 4.5L18 8l-3.5 3.5" />
      <path d="M20 16H6" />
      <path d="M9.5 12.5L6 16l3.5 3.5" />
    </Stroke>
  );
}

/** Side-rail thread filters funnel (JAB-018). */
export function FilterIcon({ className }: IconProps) {
  return (
    <Stroke className={className} width={1.8}>
      <path d="M3.5 5h17l-6.5 7.6V19l-4-2v-4.4L3.5 5Z" />
    </Stroke>
  );
}
