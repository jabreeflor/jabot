//! Compact model picker — the New Chat / composer chip (#296).
//!
//! Options are whatever the harness advertised (Doctor listing, cached ACP
//! `availableModels`, last-used that was previously advertised). The empty
//! value is the harness default. We never invent a vendor menu.

import { Select, type SelectOption } from "./Select";
import type { HarnessCard } from "./types";

export function defaultModelLabel(harnessId?: string): string {
  return harnessId === "opencode" ? "Project default" : "Harness default";
}

/** Last-used wins when it is still advertised. A stale id falls back. */
export function initialModel(harness: HarnessCard): string {
  const last = harness.lastModel ?? "";
  return harness.models === undefined || harness.models.includes(last)
    ? last
    : "";
}

export function modelOptions(
  harness: HarnessCard,
  current?: string,
): SelectOption[] {
  const last = harness.lastModel ?? "";
  const advertised = harness.models ?? [last, current];
  const pin = current || last;
  const seen = new Set<string>();
  const options: SelectOption[] = [
    {
      value: "",
      label:
        pin && harness.models !== undefined && !advertised.includes(pin)
          ? `${defaultModelLabel(harness.id)} (${pin} unavailable)`
          : defaultModelLabel(harness.id),
    },
  ];
  for (const id of advertised) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    options.push({ value: id, label: id });
  }
  return options;
}

export function modelDisabledReason(harness: HarnessCard): string | null {
  if (harness.available === false) {
    return harness.installHint ?? "Not installed";
  }
  return null;
}

export function ModelChip({
  harness,
  value,
  onChange,
  disabled = false,
}: {
  harness: HarnessCard;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const options = modelOptions(harness, value);
  const selected = options.find((option) => option.value === value);
  const label = selected?.label ?? options[0].label;
  const reason = modelDisabledReason(harness);
  return (
    <span title={reason ?? undefined}>
      <Select
        variant="chip"
        aria-label={`Model: ${label}`}
        value={selected?.value ?? ""}
        options={options}
        onChange={onChange}
        disabled={disabled || reason != null}
      />
    </span>
  );
}
