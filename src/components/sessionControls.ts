//! Model, effort and permission mode: the three per-session controls a harness
//! may expose (JAB-021, JAB-026).
//!
//! The host's catalog says which ones each harness supports
//! (`HarnessCardView.effortLevels` / `permissionModes`), and `settings/set`
//! refuses anything outside them — so these helpers only ever offer what the
//! card lists. Settings stores a per-harness default; New Chat starts from it
//! and keeps any change to this session only.

import type { HarnessDefault } from "../host";
import { defaultModelLabel, initialModel } from "./ModelChip";
import type { SelectOption } from "./Select";
import type { HarnessCard } from "./types";

const EFFORT_LABELS: Record<string, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
};

const PERMISSIONS: Record<string, { label: string; detail: string }> = {
  default: {
    label: "Default permissions",
    detail: "Asks before edits and commands",
  },
  acceptEdits: {
    label: "Accept edits",
    detail: "File edits apply; commands still ask",
  },
  auto: {
    label: "Auto",
    detail: "The harness approves routine actions itself",
  },
  yolo: {
    label: "YOLO",
    detail: "Full access — runs everything without asking",
  },
};

export const YOLO = "yolo";

export function effortLabel(level: string): string {
  if (!level) return "Default effort";
  return EFFORT_LABELS[level] ?? level;
}

export function permissionLabel(mode: string): string {
  return PERMISSIONS[mode]?.label ?? mode;
}

export function hasEffort(harness: HarnessCard): boolean {
  return (harness.effortLevels?.length ?? 0) > 0;
}

/** Only `default` is not a choice, so a harness offering just that draws nothing. */
export function hasPermissionChoice(harness: HarnessCard): boolean {
  return (harness.permissionModes?.length ?? 0) > 1;
}

export function effortOptions(harness: HarnessCard): SelectOption[] {
  return [
    { value: "", label: effortLabel("") },
    ...(harness.effortLevels ?? []).map((level) => ({
      value: level,
      label: effortLabel(level),
    })),
  ];
}

export function permissionOptions(harness: HarnessCard): SelectOption[] {
  return (harness.permissionModes ?? []).map((mode) => ({
    value: mode,
    label: permissionLabel(mode),
    detail: PERMISSIONS[mode]?.detail,
  }));
}

/** `undefined` models means the harness has not said, so nothing is "retired". */
export function modelAvailable(harness: HarnessCard, model: string): boolean {
  return harness.models === undefined || harness.models.includes(model);
}

/** A saved default the harness no longer advertises — it will not be used. */
export function retiredModel(
  harness: HarnessCard,
  saved: HarnessDefault | undefined,
): string | null {
  const model = saved?.model;
  return model && !modelAvailable(harness, model) ? model : null;
}

/** Model options for the Settings default: Harness default plus the live list. */
export function defaultModelOptions(
  harness: HarnessCard,
  saved?: string,
): SelectOption[] {
  const ids = harness.models ?? (saved ? [saved] : []);
  return [
    { value: "", label: defaultModelLabel(harness.id) },
    ...[...new Set(ids)]
      .filter(Boolean)
      .map((id) => ({ value: id, label: id })),
  ];
}

export interface SessionControls {
  /** "" is the harness default. */
  model: string;
  /** "" is the harness default. */
  effort: string;
  permissionMode: string;
}

/**
 * What a new session starts with: the Settings default where it is still
 * supported, else last-used for the model and the harness's own default for
 * the rest. A retired or unsupported saved value falls back rather than
 * failing `thread/open`.
 */
export function defaultControls(
  harness: HarnessCard,
  saved?: HarnessDefault,
): SessionControls {
  const levels = harness.effortLevels ?? [];
  const modes = harness.permissionModes ?? [];
  return {
    model:
      saved?.model && modelAvailable(harness, saved.model)
        ? saved.model
        : initialModel(harness),
    effort: saved?.effort && levels.includes(saved.effort) ? saved.effort : "",
    permissionMode:
      saved?.permissionMode && modes.includes(saved.permissionMode)
        ? saved.permissionMode
        : "default",
  };
}

/**
 * The `harnessDefaults` map to send when one harness's default changes.
 *
 * `settings/set` replaces the whole map and validates every entry, so an
 * entry the host would now refuse makes an unrelated save fail. Two kinds go:
 * entries for a harness the loaded catalog no longer lists (a custom harness
 * whose file was removed — the host answers `Unknown harness`), and models
 * the host has since retired (it already ignores them when opening a
 * session). Empty entries go away too.
 *
 * `harnesses` must be the host's whole catalog, disabled harnesses included,
 * or a disabled harness's defaults would be dropped with it.
 */
export function nextHarnessDefaults(
  current: Record<string, HarnessDefault> | undefined,
  harnesses: readonly HarnessCard[],
  harnessId: string,
  patch: HarnessDefault,
): Record<string, HarnessDefault> {
  const next: Record<string, HarnessDefault> = {};
  const merged = {
    ...(current ?? {}),
    [harnessId]: { ...(current?.[harnessId] ?? {}), ...patch },
  };
  for (const [id, value] of Object.entries(merged)) {
    const harness = harnesses.find((row) => row.id === id);
    if (!harness) continue;
    const entry: HarnessDefault = {};
    if (value.model && modelAvailable(harness, value.model)) {
      entry.model = value.model;
    }
    if (value.effort) entry.effort = value.effort;
    if (value.permissionMode) entry.permissionMode = value.permissionMode;
    if (Object.keys(entry).length > 0) next[id] = entry;
  }
  return next;
}

/** The host's refusal for a `harnessDefaults` map naming a harness it no
    longer lists. */
const UNKNOWN_HARNESS = /Unknown harness/;

/**
 * Save one harness's default, surviving a catalog that changed underneath the
 * pane.
 *
 * The map is reconciled against `harnesses`, the catalog Settings drew. If a
 * custom harness file was deleted after that catalog loaded, the map still
 * names it and the host refuses the whole save with `Unknown harness <id>` —
 * an edit to Codex failing because of a harness that is gone. So on that one
 * refusal, `refresh` re-reads `harness/list` (and is expected to update the
 * displayed catalog), the map is reconciled against the fresh answer, and the
 * save is tried once more. Any other refusal, or a second one, is the host's
 * sentence and goes back to the caller unchanged.
 */
export async function saveHarnessDefaults<T>({
  current,
  harnesses,
  harnessId,
  patch,
  save,
  refresh,
}: {
  current: Record<string, HarnessDefault> | undefined;
  harnesses: readonly HarnessCard[];
  harnessId: string;
  patch: HarnessDefault;
  save: (params: {
    harnessDefaults: Record<string, HarnessDefault>;
  }) => Promise<T>;
  refresh?: () => Promise<readonly HarnessCard[]>;
}): Promise<T> {
  try {
    return await save({
      harnessDefaults: nextHarnessDefaults(
        current,
        harnesses,
        harnessId,
        patch,
      ),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!refresh || !UNKNOWN_HARNESS.test(message)) throw err;
    const fresh = await refresh();
    return save({
      harnessDefaults: nextHarnessDefaults(current, fresh, harnessId, patch),
    });
  }
}
