//! Effort and permission chips for the bar under the New Chat composer
//! (JAB-026). The model chip is `ModelChip`; these sit beside it and draw only
//! when the selected harness supports them (`sessionControls.ts`).

import { GaugeIcon, ShieldIcon } from "./Icon";
import { Select } from "./Select";
import {
  YOLO,
  effortLabel,
  effortOptions,
  permissionLabel,
  permissionOptions,
} from "./sessionControls";
import type { HarnessCard } from "./types";

export function EffortChip({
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
  const options = effortOptions(harness).map((option) => ({
    ...option,
    icon: <GaugeIcon />,
    short: option.value ? option.label : "Effort",
  }));
  return (
    <Select
      variant="chip"
      aria-label={`Effort: ${effortLabel(value)}`}
      value={value}
      options={options}
      onChange={onChange}
      disabled={disabled || harness.available === false}
    />
  );
}

export function PermissionChip({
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
  const yolo = value === YOLO;
  const options = permissionOptions(harness).map((option) => ({
    ...option,
    icon: <ShieldIcon />,
    short: option.value === "default" ? "Default" : option.label,
  }));
  return (
    <span
      className="permission-chip"
      data-yolo={yolo ? "true" : undefined}
      title={yolo ? "Full access: runs everything without asking" : undefined}
    >
      <Select
        variant="chip"
        aria-label={`Permission mode: ${permissionLabel(value)}${
          yolo ? " (full access)" : ""
        }`}
        value={value}
        options={options}
        onChange={onChange}
        disabled={disabled || harness.available === false}
      />
    </span>
  );
}
