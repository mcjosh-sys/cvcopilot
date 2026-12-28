"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  APPLICATION_STATUSES,
  STATUS_LABELS,
  type ApplicationStatus,
} from "../application-fields";

export function StatusSelect({
  value,
  onChange,
  label,
  disabled,
  className,
  id,
}: {
  value: ApplicationStatus;
  onChange: (status: ApplicationStatus) => void;
  /** Accessible name, e.g. "Status of Frontend Engineer at Paylane". */
  label?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
}) {
  return (
    <Select
      value={value}
      onValueChange={(next) => onChange(next as ApplicationStatus)}
      disabled={disabled}
    >
      <SelectTrigger
        id={id}
        size="sm"
        aria-label={label}
        className={cn("min-w-28", className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {APPLICATION_STATUSES.map((status) => (
          <SelectItem key={status} value={status}>
            {STATUS_LABELS[status]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
