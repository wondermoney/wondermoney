import * as React from "react";

import { cn } from "@/lib/utils";

export interface ToggleGroupOption<T extends string | number = string> {
  readonly value: T;
  readonly label: React.ReactNode;
  readonly ariaLabel?: string;
  readonly disabled?: boolean;
}

export interface ToggleGroupProps<T extends string | number = string> {
  readonly options: ReadonlyArray<ToggleGroupOption<T>>;
  readonly value: T | null | undefined;
  readonly onChange: (value: T) => void;
  readonly ariaLabel?: string;
  readonly ariaLabelledBy?: string;
  readonly size?: "sm" | "md";
  readonly mono?: boolean;
  readonly className?: string;
  readonly buttonClassName?: string;
}

/**
 * A `role="group"` bar of pressed-state toggle buttons for quick presets and scenario pickers
 * (stress bps, months, kVA presets, radii, fuel choices).
 */
export function ToggleGroup<T extends string | number = string>({
  options,
  value,
  onChange,
  ariaLabel,
  ariaLabelledBy,
  size = "md",
  mono = false,
  className,
  buttonClassName,
}: ToggleGroupProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={cn("flex flex-wrap gap-2", className)}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={String(option.value)}
            type="button"
            aria-pressed={active}
            aria-label={option.ariaLabel}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            className={cn(
              "inline-flex items-center justify-center rounded-md border font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
              size === "sm" ? "min-h-11 px-2 text-xs sm:min-h-8" : "min-h-11 px-3 py-2 text-sm sm:min-h-9 sm:py-1",
              mono && "font-mono",
              active
                ? "border-primary bg-primary/10 text-primary"
                : "border-input bg-background text-foreground hover:bg-paper-2",
              buttonClassName,
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
