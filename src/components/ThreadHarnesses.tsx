//! Participating harnesses display for session threads (JAB-019).
//!
//! A session starts on one harness (`thread.harnessId`) and may accumulate
//! additional harnesses over its lifetime via handoffs, branching, or switching.
//! Both the side-rail row badges and the thread header pills derive from the
//! same deduplicated list so neither surface ever disagrees or hides a second
//! engine behind an ambiguous single label.

import type { CSSProperties } from "react";

import { HarnessChip } from "./HarnessChip";
import { HarnessMark } from "./HarnessIcon";
import type { HarnessCard, ThreadSummary } from "./types";

const BUILTIN_LABELS: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  agy: "Antigravity CLI",
  gemini: "Gemini CLI",
  opencode: "OpenCode",
  copilot: "GitHub Copilot",
  pi: "Pi",
  aider: "Aider",
  cursor: "Cursor Agent",
};

const BUILTIN_ACCENTS: Record<string, string> = {
  claude: "var(--h-claude)",
  codex: "var(--h-codex)",
  agy: "var(--h-gemini)",
  gemini: "var(--h-gemini)",
  opencode: "var(--h-opencode)",
  copilot: "var(--h-copilot)",
  pi: "var(--h-pi)",
  aider: "var(--h-aider)",
  cursor: "var(--h-cursor)",
};

/** Ordered, deduplicated participating harness IDs for a thread. */
export function threadHarnesses(
  thread: Pick<ThreadSummary, "harnessId" | "harnesses">,
  extra?: readonly string[],
): string[] {
  const result: string[] = [];
  const push = (id: string | undefined) => {
    const trimmed = id?.trim();
    if (trimmed && !result.includes(trimmed)) result.push(trimmed);
  };
  for (const id of thread.harnesses ?? []) push(id);
  for (const id of extra ?? []) push(id);
  if (!result.includes(thread.harnessId.trim()) && thread.harnessId.trim()) {
    result.unshift(thread.harnessId.trim());
  }
  return result;
}

/** Human-readable harness name, falling back gracefully for custom IDs. */
export function harnessLabel(
  harnessId: string,
  harnesses: readonly HarnessCard[] = [],
): string {
  return (
    harnesses.find((card) => card.id === harnessId)?.label ??
    BUILTIN_LABELS[harnessId] ??
    harnessId
  );
}

/** Accent CSS token for a harness icon badge. */
export function harnessAccent(
  harnessId: string,
  harnesses: readonly HarnessCard[] = [],
): string | undefined {
  return (
    harnesses.find((card) => card.id === harnessId)?.accent ??
    BUILTIN_ACCENTS[harnessId]
  );
}

const MAX_RAIL_BADGES = 3;

/**
 * Compact harness badge(s) for a side-rail thread row.
 *
 * Single harness: one crisp tinted icon. Multi-harness: cleanly paired/stacked
 * icons (up to 3, with `+N` overflow) and an explicit tooltip + accessible
 * label naming every participating engine.
 */
export function ThreadHarnessBadges({
  harnessIds,
  harnesses = [],
}: {
  harnessIds: readonly string[];
  harnesses?: readonly HarnessCard[];
}) {
  if (harnessIds.length === 0) return null;
  const names = harnessIds.map((id) => harnessLabel(id, harnesses)).join(", ");
  const multi = harnessIds.length > 1;
  const overflow =
    harnessIds.length > MAX_RAIL_BADGES
      ? harnessIds.length - (MAX_RAIL_BADGES - 1)
      : 0;
  const shown =
    overflow > 0 ? harnessIds.slice(0, MAX_RAIL_BADGES - 1) : harnessIds;

  return (
    <span
      className={multi ? "thread-harnesses is-multi" : "thread-harnesses"}
      role="img"
      aria-label={multi ? `Harnesses: ${names}` : `Harness: ${names}`}
      title={names}
      data-harnesses={harnessIds.join(",")}
    >
      {shown.map((id) => (
        <span
          key={id}
          className="thread-harness-badge"
          style={{ "--dot": harnessAccent(id, harnesses) } as CSSProperties}
          data-harness-id={id}
        >
          <HarnessMark harnessId={id} />
        </span>
      ))}
      {overflow > 0 && (
        <span className="thread-harness-more" aria-hidden="true">
          +{overflow}
        </span>
      )}
    </span>
  );
}

/**
 * Header pill(s) showing every harness participating in a session.
 *
 * Single harness keeps the exact `HarnessChip` footprint; multi-harness groups
 * one unambiguous pill per participating engine so no label is ever conflated.
 */
export function HarnessChipGroup({
  harnessIds,
  harnesses,
}: {
  harnessIds: readonly string[];
  harnesses: readonly HarnessCard[];
}) {
  if (harnessIds.length === 0) return null;
  if (harnessIds.length === 1) {
    return <HarnessChip harnessId={harnessIds[0]} harnesses={harnesses} />;
  }
  const names = harnessIds.map((id) => harnessLabel(id, harnesses)).join(", ");
  return (
    <div
      className="harness-chip-group"
      role="group"
      aria-label={`Participating harnesses: ${names}`}
      title={`Participating harnesses: ${names}`}
      data-multi-harness="true"
    >
      {harnessIds.map((id) => (
        <HarnessChip key={id} harnessId={id} harnesses={harnesses} />
      ))}
    </div>
  );
}
