import * as React from "react";

import { cn } from "@/lib/utils";

export type RadioInputProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "type"
>;

/**
 * Base native radio input styled with the violet accent and instant focus ring.
 * Keep raw `<input type="radio">` inside this primitive (`ui-usage.test.ts` enforces this).
 */
const RadioInput = React.forwardRef<HTMLInputElement, RadioInputProps>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      type="radio"
      className={cn(
        "accent-primary border-input ring-offset-background focus-visible:ring-ring size-4 shrink-0 cursor-pointer focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  ),
);
RadioInput.displayName = "RadioInput";

export interface RadioCardOption<T extends string = string> {
  readonly value: T;
  readonly label: React.ReactNode;
  readonly description?: React.ReactNode;
  readonly disabled?: boolean;
}

export interface RadioCardGroupProps<T extends string = string> {
  readonly name: string;
  readonly legend: React.ReactNode;
  readonly value: T;
  readonly options: ReadonlyArray<RadioCardOption<T>>;
  readonly onChange: (value: T) => void;
  readonly disabled?: boolean;
  readonly footer?: React.ReactNode;
  readonly className?: string;
}

/**
 * Stacked bordered radio cards with a title and optional muted description.
 */
export function RadioCardGroup<T extends string = string>({
  name,
  legend,
  value,
  options,
  onChange,
  disabled = false,
  footer,
  className,
}: RadioCardGroupProps<T>) {
  return (
    <fieldset
      className={cn("flex flex-col gap-2", className)}
      disabled={disabled}
    >
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      {options.map((option) => (
        <label
          key={option.value}
          className={cn(
            "border-border has-[:checked]:border-foreground has-[:focus-visible]:ring-ring flex min-h-11 items-start gap-3 rounded-md border p-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-offset-2",
            disabled || option.disabled
              ? "cursor-not-allowed opacity-60"
              : "cursor-pointer",
          )}
        >
          <RadioInput
            name={name}
            value={option.value}
            checked={value === option.value}
            disabled={disabled || option.disabled}
            onChange={() => onChange(option.value)}
            className="mt-0.5"
          />
          <span className="flex flex-col gap-1">
            <span className="font-medium">{option.label}</span>
            {option.description ? (
              <span className="text-muted-foreground">
                {option.description}
              </span>
            ) : null}
          </span>
        </label>
      ))}
      {footer}
    </fieldset>
  );
}

export interface SegmentedRadioOption<T extends string = string> {
  readonly value: T;
  readonly label: React.ReactNode;
  readonly disabled?: boolean;
}

export interface SegmentedRadioGroupProps<T extends string = string> {
  readonly name: string;
  readonly legend: React.ReactNode;
  readonly value: T;
  readonly options: ReadonlyArray<SegmentedRadioOption<T>>;
  readonly onChange: (value: T) => void;
  readonly disabled?: boolean;
  readonly className?: string;
}

/**
 * Inline segmented radio control backed by native `<input type="radio">` elements.
 */
export function SegmentedRadioGroup<T extends string = string>({
  name,
  legend,
  value,
  options,
  onChange,
  disabled = false,
  className,
}: SegmentedRadioGroupProps<T>) {
  return (
    <fieldset className={cn("space-y-2", className)} disabled={disabled}>
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="border-input bg-background inline-flex flex-wrap rounded-md border p-1">
        {options.map((option) => (
          <label
            key={option.value}
            className={cn(
              "has-[:focus-visible]:ring-ring flex min-h-9 items-center rounded-sm px-3 text-sm has-[:focus-visible]:ring-2",
              disabled || option.disabled
                ? "cursor-not-allowed opacity-60"
                : "cursor-pointer",
              value === option.value
                ? "bg-primary/10 text-primary font-medium"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <input
              type="radio"
              className="sr-only"
              name={name}
              value={option.value}
              checked={value === option.value}
              disabled={disabled || option.disabled}
              onChange={() => onChange(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export { RadioInput };
