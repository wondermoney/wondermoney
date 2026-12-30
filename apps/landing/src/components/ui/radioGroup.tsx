import * as React from "react";

import { cn } from "@/lib/utils";
import { fieldDescribedBy } from "./field";
import { FieldMessage } from "./fieldMessage";

export type RadioInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">;

/**
 * The site's base radio input: native `<input type="radio">` styled with the violet accent and
 * instant focus ring. No other raw `<input type="radio">` is drawn in React components
 * (`radioUsage.test.ts` enforces this).
 */
const RadioInput = React.forwardRef<HTMLInputElement, RadioInputProps>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    type="radio"
    className={cn(
      "h-4 w-4 shrink-0 cursor-pointer border-input accent-primary ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
      className,
    )}
    {...props}
  />
));
RadioInput.displayName = "RadioInput";

export interface RadioGroupOption<T extends string = string> {
  readonly value: T;
  readonly label: React.ReactNode;
  readonly description?: React.ReactNode;
  readonly id?: string;
  readonly disabled?: boolean;
}

export type RadioGroupVariant = "pills" | "segmented" | "cards" | "list";

export interface RadioGroupProps<T extends string = string> {
  readonly name: string;
  readonly legend: React.ReactNode;
  readonly value: T | null | undefined;
  readonly options: ReadonlyArray<RadioGroupOption<T>>;
  readonly onChange: (value: T) => void;
  readonly variant?: RadioGroupVariant;
  readonly hideLegend?: boolean;
  readonly columns?: 1 | 2 | 3;
  readonly help?: React.ReactNode;
  readonly error?: string;
  readonly id?: string;
  readonly className?: string;
  readonly legendClassName?: string;
  readonly optionsClassName?: string;
}

/**
 * Accessible radio choice group backed by `<fieldset>`, `<legend>` and native `<input type="radio">`.
 *
 * Variants:
 * - `pills` (default): wrapped bordered choice buttons (replaces file-local `ChoiceGroup`s)
 * - `segmented`: equal-width segmented control on `bg-paper-2`
 * - `cards`: bordered cards showing a visible radio dot, title and optional description
 * - `list`: compact inline/stacked radio rows with a visible radio dot
 */
export function RadioGroup<T extends string = string>({
  name,
  legend,
  value,
  options,
  onChange,
  variant = "pills",
  hideLegend = false,
  columns,
  help,
  error,
  id,
  className,
  legendClassName,
  optionsClassName,
}: RadioGroupProps<T>) {
  const autoId = React.useId();
  const groupId = id ?? autoId;
  const { errorId, helpId, describedBy } = fieldDescribedBy(groupId, { error, help });

  const cardGridClass =
    columns === 1
      ? "grid gap-2"
      : columns === 3
        ? "grid gap-2 sm:grid-cols-3"
        : "grid gap-3 sm:grid-cols-2";

  return (
    <fieldset className={cn("space-y-2", className)} aria-describedby={describedBy}>
      <legend
        className={cn(
          hideLegend ? "sr-only" : "mb-2 block text-sm font-medium text-foreground",
          legendClassName,
        )}
      >
        {legend}
      </legend>

      {variant === "segmented" && (
        <div
          className={cn("grid gap-1 rounded-md bg-paper-2 p-1", optionsClassName)}
          style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
        >
          {options.map((option) => {
            const selected = value === option.value;
            return (
              <label
                key={option.value}
                className={cn(
                  "flex min-h-11 items-center sm:min-h-9 justify-center rounded-[4px] px-2 py-2 text-center text-sm font-medium leading-tight transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                  option.disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                  selected ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <input
                  id={option.id}
                  type="radio"
                  name={name}
                  value={option.value}
                  checked={selected}
                  disabled={option.disabled}
                  onChange={() => onChange(option.value)}
                  className="sr-only"
                />
                {option.label}
              </label>
            );
          })}
        </div>
      )}

      {variant === "pills" && (
        <div className={cn("flex flex-wrap gap-2", optionsClassName)}>
          {options.map((option) => {
            const selected = value === option.value;
            return (
              <label key={option.value} className="relative">
                <input
                  id={option.id}
                  type="radio"
                  name={name}
                  value={option.value}
                  checked={selected}
                  disabled={option.disabled}
                  onChange={() => onChange(option.value)}
                  className="peer sr-only"
                />
                <span
                  className={cn(
                    "inline-flex min-h-11 items-center sm:min-h-9 rounded-md border px-3 py-1 text-sm font-medium transition-colors",
                    "peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2",
                    option.disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                    selected
                      ? "border-primary/60 bg-primary/10 text-primary"
                      : "border-input bg-background text-foreground hover:bg-accent",
                  )}
                >
                  {option.label}
                </span>
              </label>
            );
          })}
        </div>
      )}

      {variant === "cards" && (
        <div className={cn(cardGridClass, optionsClassName)}>
          {options.map((option) => {
            const selected = value === option.value;
            return (
              <label
                key={option.value}
                className={cn(
                  "flex items-start gap-3 rounded-md border p-3 text-sm font-medium text-foreground transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2",
                  option.disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                  selected ? "border-primary bg-muted" : "border-border bg-background hover:bg-paper-2",
                )}
              >
                <RadioInput
                  id={option.id}
                  name={name}
                  value={option.value}
                  checked={selected}
                  disabled={option.disabled}
                  onChange={() => onChange(option.value)}
                  className="mt-0.5"
                />
                <span className="min-w-0">
                  <span className="block">{option.label}</span>
                  {option.description && (
                    <span className="mt-1 block text-sm font-normal text-muted-foreground">{option.description}</span>
                  )}
                </span>
              </label>
            );
          })}
        </div>
      )}

      {variant === "list" && (
        <div className={cn("flex flex-wrap gap-x-5 gap-y-2", optionsClassName)}>
          {options.map((option) => {
            const selected = value === option.value;
            return (
              <label
                key={option.value}
                className={cn(
                  "flex items-start gap-2 text-sm text-foreground",
                  option.disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                )}
              >
                <RadioInput
                  id={option.id}
                  name={name}
                  value={option.value}
                  checked={selected}
                  disabled={option.disabled}
                  onChange={() => onChange(option.value)}
                  className="mt-0.5"
                />
                <span className="min-w-0">
                  <span className={cn("block", option.description && "font-medium")}>{option.label}</span>
                  {option.description && (
                    <span className="mt-1 block text-xs text-muted-foreground">{option.description}</span>
                  )}
                </span>
              </label>
            );
          })}
        </div>
      )}

      {error && (
        <FieldMessage tone="error" id={errorId}>
          {error}
        </FieldMessage>
      )}
      {help && <FieldMessage id={helpId}>{help}</FieldMessage>}
    </fieldset>
  );
}

export { RadioInput };
