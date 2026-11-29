//! The small GitHub-shaped pieces the PR home and the PR page share: state
//! icons and pills, the count-badge tab row, diffstat squares, avatars and
//! label pills.
//!
//! Kept apart from both views because both draw them, and a state colour that
//! drifts between the list row and the page header reads as two different
//! answers to "is this merged?".

import {
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { tabButtonId } from "../components/Tabs";
import type { PrStatus } from "../components/types";
import { avatarFor, diffBlocks, type CheckTone } from "./prDetails";

type IconProps = { className?: string };

function Glyph({
  className,
  children,
  width = 1.8,
}: IconProps & { children: ReactNode; width?: number }) {
  return (
    <svg
      className={className ? `pr-glyph ${className}` : "pr-glyph"}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function PrOpenIcon({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <circle cx="6" cy="6" r="2.4" />
      <circle cx="6" cy="18" r="2.4" />
      <circle cx="18" cy="18" r="2.4" />
      <path d="M6 8.4v7.2" />
      <path d="M13 6h3a2 2 0 0 1 2 2v7.6" />
      <path d="M15.2 3.8 13 6l2.2 2.2" />
    </Glyph>
  );
}

export function PrMergedIcon({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <circle cx="6" cy="6" r="2.4" />
      <circle cx="6" cy="18" r="2.4" />
      <circle cx="18" cy="13" r="2.4" />
      <path d="M6 8.4v7.2" />
      <path d="M6 8.5c0 2.6 2.4 4.5 5 4.5h4.6" />
    </Glyph>
  );
}

export function PrDraftIcon({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <circle cx="6" cy="6" r="2.4" />
      <circle cx="6" cy="18" r="2.4" />
      <circle cx="18" cy="18" r="2.4" />
      <path d="M6 8.4v7.2" />
      <path d="M18 5v1.2M18 9.4v1.2M18 13v1.2" />
    </Glyph>
  );
}

export function PrClosedIcon({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <circle cx="6" cy="6" r="2.4" />
      <circle cx="6" cy="18" r="2.4" />
      <circle cx="18" cy="18" r="2.4" />
      <path d="M6 8.4v7.2" />
      <path d="M15.6 4.4l4.8 4.8M20.4 4.4l-4.8 4.8" />
    </Glyph>
  );
}

export function PrStateIcon({
  status,
  className,
}: {
  status: PrStatus;
  className?: string;
}) {
  switch (status) {
    case "merged":
      return <PrMergedIcon className={className} />;
    case "draft":
      return <PrDraftIcon className={className} />;
    case "closed":
      return <PrClosedIcon className={className} />;
    default:
      return <PrOpenIcon className={className} />;
  }
}

export const STATE_LABEL: Record<PrStatus, string> = {
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
};

/** GitHub's solid state pill: the first thing the eye lands on. */
export function StatePill({ status }: { status: PrStatus }) {
  return (
    <span className={`pr-state-pill ${status}`}>
      <PrStateIcon status={status} />
      {STATE_LABEL[status]}
    </span>
  );
}

export function CommentIcon({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4 4v-4h-.5A1.5 1.5 0 0 1 4 14.5Z" />
    </Glyph>
  );
}

export function CommitIcon({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <circle cx="12" cy="12" r="3.4" />
      <path d="M3 12h5.6M15.4 12H21" />
    </Glyph>
  );
}

export function ChecksIcon({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="3" />
      <path d="m8 12.4 2.7 2.6L16 9.4" />
    </Glyph>
  );
}

export function FilesIcon({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M14 3.5H7A1.5 1.5 0 0 0 5.5 5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V8Z" />
      <path d="M14 3.5V8h4.5" />
      <path d="M12 11v5M9.5 13.5h5" />
    </Glyph>
  );
}

export function ConversationIcon({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M3.5 5A1.5 1.5 0 0 1 5 3.5h9A1.5 1.5 0 0 1 15.5 5v6a1.5 1.5 0 0 1-1.5 1.5H8.5L5 15.5v-3A1.5 1.5 0 0 1 3.5 11Z" />
      <path d="M18.5 9H19a1.5 1.5 0 0 1 1.5 1.5v5A1.5 1.5 0 0 1 19 17v3l-3-3h-4a1.5 1.5 0 0 1-1.5-1.5" />
    </Glyph>
  );
}

export function ExternalIcon({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M14 4h6v6" />
      <path d="M20 4l-9 9" />
      <path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10" />
    </Glyph>
  );
}

export function RefreshIcon({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" />
      <path d="M4 3.5V8h4.5" />
      <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" />
      <path d="M20 20.5V16h-4.5" />
    </Glyph>
  );
}

export function SessionIcon({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="m7.5 10 2.5 2-2.5 2M12.5 14.5h4" />
    </Glyph>
  );
}

export function BranchGlyph({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <circle cx="6.5" cy="5.5" r="2.2" />
      <circle cx="6.5" cy="18.5" r="2.2" />
      <circle cx="17.5" cy="7.5" r="2.2" />
      <path d="M6.5 7.7v8.6" />
      <path d="M17.5 9.7c0 4-4.6 3.6-8.6 6.4" />
    </Glyph>
  );
}

export function CopyGlyph({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M15 9V5.5A1.5 1.5 0 0 0 13.5 4h-8A1.5 1.5 0 0 0 4 5.5v8A1.5 1.5 0 0 0 5.5 15H9" />
    </Glyph>
  );
}

export function SearchGlyph({ className }: IconProps) {
  return (
    <Glyph className={className}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.3-4.3" />
    </Glyph>
  );
}

export function BackGlyph({ className }: IconProps) {
  return (
    <Glyph className={className} width={2}>
      <path d="M19 12H5" />
      <path d="M11 5.5 4.5 12l6.5 6.5" />
    </Glyph>
  );
}

export function ChevronGlyph({ className }: IconProps) {
  return (
    <Glyph className={className} width={2}>
      <path d="m9 6 6 6-6 6" />
    </Glyph>
  );
}

/**
 * One check's state, in GitHub's shapes: a tick, a cross, a hollow pending
 * ring, a slashed circle for skipped. Labelled, because the colour alone is
 * not an answer for everyone.
 */
export function CheckGlyph({
  tone,
  label,
}: {
  tone: CheckTone | "none";
  label?: string;
}) {
  const body =
    tone === "passing" ? (
      <path d="m6 12.5 4 4L18 8" />
    ) : tone === "failing" ? (
      <path d="M7 7l10 10M17 7 7 17" />
    ) : tone === "pending" ? (
      <circle cx="12" cy="12" r="5" fill="currentColor" stroke="none" />
    ) : tone === "skipped" ? (
      <>
        <circle cx="12" cy="12" r="7.5" />
        <path d="m7 17 10-10" />
      </>
    ) : (
      <circle cx="12" cy="12" r="7" strokeDasharray="2.4 3" />
    );
  return (
    <span
      className={`pr-check-glyph ${tone}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      title={label}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={tone === "passing" || tone === "failing" ? 2.6 : 2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        {body}
      </svg>
    </span>
  );
}

/** `+12 −3` and GitHub's five proportional squares. */
export function DiffStat({
  additions,
  deletions,
  blocks = true,
}: {
  additions: number;
  deletions: number;
  blocks?: boolean;
}) {
  return (
    <span
      className="pr-diffstat"
      title={`${additions} additions, ${deletions} deletions`}
    >
      <span className="a">+{additions.toLocaleString()}</span>
      <span className="d">−{deletions.toLocaleString()}</span>
      {blocks && (
        <span className="pr-diffstat-blocks" aria-hidden="true">
          {diffBlocks(additions, deletions).map((kind, i) => (
            <span key={i} className={kind} />
          ))}
        </span>
      )}
    </span>
  );
}

/** A deterministic hue per login, for the initials a missing avatar falls back to. */
function hue(login: string): number {
  let hash = 0;
  for (const ch of login) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hash % 360;
}

/**
 * A GitHub avatar, round. Falls back to the login's initial on a tinted disc
 * when the image cannot load — offline, an enterprise host, a deleted account.
 */
export function Avatar({
  login,
  url,
  size = 20,
  label = false,
}: {
  login: string;
  url?: string;
  size?: number;
  /** Name it for assistive tech. Off when the login is already printed beside it. */
  label?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size };
  if (broken) {
    return (
      <span
        className="pr-avatar fallback"
        style={{ ...style, background: `hsl(${hue(login)} 45% 42%)` }}
        role={label ? "img" : undefined}
        aria-label={label ? login : undefined}
        aria-hidden={label ? undefined : true}
        title={login}
      >
        {login.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return (
    <img
      className="pr-avatar"
      style={style}
      src={avatarFor(login, size * 2, url)}
      alt={label ? login : ""}
      title={login}
      loading="lazy"
      onError={() => setBroken(true)}
    />
  );
}

/** A GitHub label in its own colour, mixed toward the ink so it reads on both themes. */
export function LabelPill({ name, color }: { name: string; color?: string }) {
  const hex = color && /^[0-9a-f]{6}$/i.test(color) ? `#${color}` : undefined;
  return (
    <span
      className="pr-label"
      style={hex ? ({ "--label": hex } as CSSProperties) : undefined}
    >
      {name}
    </span>
  );
}

export interface PrTabSpec<T extends string> {
  id: T;
  label: string;
  count?: number;
  icon?: ReactNode;
  /** A trailing glyph after the count, e.g. the checks rollup. */
  trailing?: ReactNode;
}

/**
 * GitHub's tab row: icon, label, a count in a soft badge. A real tablist with
 * roving tabindex — Tab reaches it once, arrows move, and selection follows
 * focus, the same contract as the shared `Tabs`. The accessible name is
 * "Files changed 12", which is what a reader should hear.
 */
export function PrTabs<T extends string>({
  label,
  panelId,
  tabs,
  value,
  onChange,
  className,
}: {
  label: string;
  panelId: string;
  tabs: readonly PrTabSpec<T>[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  function move(event: KeyboardEvent<HTMLDivElement>) {
    const from = tabs.findIndex((tab) => tab.id === value);
    if (from < 0) return;
    let to: number | null = null;
    if (event.key === "ArrowRight") to = (from + 1) % tabs.length;
    else if (event.key === "ArrowLeft")
      to = (from - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = tabs.length - 1;
    if (to === null) return;
    event.preventDefault();
    onChange(tabs[to].id);
    buttons.current.get(tabs[to].id)?.focus();
  }

  return (
    <div
      className={className ? `pr-tabs ${className}` : "pr-tabs"}
      role="tablist"
      aria-label={label}
      onKeyDown={move}
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          id={tabButtonId(panelId, tab.id)}
          type="button"
          role="tab"
          className="pr-tab"
          aria-selected={value === tab.id}
          aria-controls={panelId}
          tabIndex={value === tab.id ? 0 : -1}
          ref={(node) => {
            if (node) buttons.current.set(tab.id, node);
            else buttons.current.delete(tab.id);
          }}
          onClick={() => onChange(tab.id)}
        >
          {tab.icon}
          <span>{tab.label}</span>
          {tab.count !== undefined && (
            <>
              {" "}
              <span className="pr-count">{tab.count}</span>
            </>
          )}
          {tab.trailing}
        </button>
      ))}
    </div>
  );
}
