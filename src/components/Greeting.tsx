//! The line above the New Chat composer (JAB-022).
//!
//! Playful by default: a short line for the time of day that rotates on each
//! visit, and on a click of the spark. Quiet is the plain "Good evening" for
//! anyone who wants zero distraction — Settings › General › New chat greeting
//! (`playfulGreetings` on the host).
//!
//! Every line is a few words. The buckets follow the clock rather than a
//! random pick across the day, so "Burning the midnight oil?" never shows up
//! at 10am.

import { useEffect, useState } from "react";

export type DayPart = "morning" | "afternoon" | "evening" | "night";

/** 5–12 morning, 12–17 afternoon, 17–22 evening, otherwise late night. */
export function dayPart(date: Date): DayPart {
  const hour = date.getHours();
  if (hour < 5) return "night";
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  if (hour < 22) return "evening";
  return "night";
}

const QUIET: Record<DayPart, string> = {
  morning: "Good morning",
  afternoon: "Good afternoon",
  evening: "Good evening",
  night: "Good evening",
};

export const PLAYFUL: Record<DayPart, readonly string[]> = {
  morning: [
    "Morning — what are we building?",
    "Coffee’s on. What’s first?",
    "Fresh day, clean diff.",
    "Morning! Ship something small?",
    "Good morning. Let’s make it compile.",
  ],
  afternoon: [
    "Afternoon, how’s it going?",
    "Post-lunch push?",
    "Afternoon — what needs a nudge?",
    "Good afternoon. Bugs, beware.",
    "Halfway there. What’s next?",
  ],
  evening: [
    "Evening, how are things?",
    "Evening — one more feature?",
    "Winding down or warming up?",
    "Good evening. Tidy up a branch?",
    "Golden hour for refactors.",
  ],
  night: [
    "Burning the midnight oil?",
    "Night owl mode: on.",
    "Late one? Let’s keep it tidy.",
    "Quiet hours, loud commits.",
    "Still up? Let’s make it count.",
  ],
};

/** Visits so far, so each New Chat opens on the next line rather than a dice roll. */
export const GREETING_SEQ_KEY = "jabot.greeting.seq";

function readSeq(): number {
  try {
    const raw = Number(window.localStorage.getItem(GREETING_SEQ_KEY));
    return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
  } catch {
    return 0;
  }
}

export function greetingFor(date: Date, playful: boolean, seq: number): string {
  const part = dayPart(date);
  if (!playful) return QUIET[part];
  const lines = PLAYFUL[part];
  return lines[seq % lines.length];
}

export function Greeting({
  playful,
  accent,
}: {
  playful: boolean;
  /** The selected harness's accent, so the spark matches the engine. */
  accent?: string;
}) {
  const [seq, setSeq] = useState(readSeq);
  // Read once per visit: the line should not change under someone's eyes
  // because a minute ticked over into the next bucket.
  const [now] = useState(() => new Date());

  // Idempotent on purpose (a set, not an increment): StrictMode mounts twice
  // and the next visit should still advance by exactly one.
  const [visit] = useState(seq);
  useEffect(() => {
    try {
      window.localStorage.setItem(GREETING_SEQ_KEY, String(visit + 1));
    } catch {
      // Storage refused (private mode). The line just will not rotate.
    }
  }, [visit]);

  const text = greetingFor(now, playful, seq);

  return (
    <div className="newchat-greeting" data-playful={playful ? "true" : "false"}>
      {playful ? (
        <button
          type="button"
          className="newchat-spark"
          aria-label="Show another greeting"
          title="Another one"
          style={accent ? { color: accent } : undefined}
          onClick={() => setSeq((value) => value + 1)}
        >
          <SparkBurst />
        </button>
      ) : (
        <span
          className="newchat-spark"
          aria-hidden="true"
          style={accent ? { color: accent } : undefined}
        >
          <SparkBurst />
        </span>
      )}
      <h1 aria-live="polite">{text}</h1>
    </div>
  );
}

/** Eight tapered rays — an editorial asterisk, not an emoji. */
function SparkBurst() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
        <path
          key={angle}
          d="M12 1.6c.5 0 .8 3.6.8 7.2 0 1.6-.4 3.2-.8 3.2s-.8-1.6-.8-3.2c0-3.6.3-7.2.8-7.2z"
          transform={`rotate(${angle} 12 12)`}
          fill="currentColor"
        />
      ))}
    </svg>
  );
}
