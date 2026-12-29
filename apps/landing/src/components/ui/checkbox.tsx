import * as React from "react";
import { Check } from "lucide-react";

import { cn } from "@/lib/utils";
import { fieldDescribedBy } from "./field";
import { FieldMessage } from "./fieldMessage";

export type CheckboxProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">;

/**
 * The site's base checkbox: native `<input type="checkbox">` styled with the violet accent,
 * instant focus ring, and disabled state. No other raw `<input type="checkbox">` is drawn
 * in React components (`checkboxUsage.test.ts` enforces this).
 */
const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    type="checkbox"
    className={cn(
      "h-4 w-4 shrink-0 cursor-pointer rounded-[4px] border border-input accent-primary ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
      className,
    )}
    {...props}
  />
));
Checkbox.displayName = "Checkbox";

export interface CheckboxFieldProps {
  readonly id?: string;
  readonly label: React.ReactNode;
  readonly description?: React.ReactNode;
  readonly help?: React.ReactNode;
  readonly error?: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly variant?: "inline" | "card";
  readonly align?: "start" | "center";
  readonly className?: string;
  readonly checkboxClassName?: string;
  readonly helpClassName?: string;
  readonly labelClassName?: string;
}

/**
 * Labelled checkbox field with optional inline description and `FieldMessage` help/error lines.
 */
export function CheckboxField({
  id,
  label,
  description,
  help,
  error,
  checked,
  onChange,
  disabled = false,
  variant = "inline",
  align = "start",
  className,
  checkboxClassName,
  helpClassName,
  labelClassName,
}: CheckboxFieldProps) {
  const autoId = React.useId();
  const controlId = id ?? autoId;
  const { errorId, helpId, describedBy } = fieldDescribedBy(controlId, { error, help });

  return (
    <div className={cn("space-y-2", className)}>
      <label
        htmlFor={controlId}
        className={cn(
          "flex gap-2 text-sm text-foreground",
          align === "center" ? "items-center" : "items-start",
          disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
          variant === "card" &&
            "min-h-11 gap-3 rounded-md border border-border p-3 focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2",
          labelClassName,
        )}
      >
        <Checkbox
          id={controlId}
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.currentTarget.checked)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn(align === "start" && "mt-0.5", variant === "card" && "mt-1 h-5 w-5", checkboxClassName)}
        />
        <span className="min-w-0">
          <span className={cn("block", (description || variant === "card") && "font-medium")}>{label}</span>
          {description && <span className="mt-1 block text-sm font-normal text-muted-foreground">{description}</span>}
        </span>
      </label>
      {error && (
        <FieldMessage tone="error" id={errorId} className={helpClassName}>
          {error}
        </FieldMessage>
      )}
      {help && (
        <FieldMessage id={helpId} className={helpClassName}>
          {help}
        </FieldMessage>
      )}
    </div>
  );
}

export interface ToggleChipProps {
  readonly id?: string;
  readonly label: React.ReactNode;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly icon?: React.ReactNode;
  readonly disabled?: boolean;
  readonly className?: string;
}

/**
 * Filter/feature toggle chip backed by a native checkbox so screen readers and tests interact with
 * a standard checkbox control while showing a compact pill chip.
 *
 * The label is `relative` so that it, and not the page, holds the visually hidden checkbox: a row
 * of chips that scrolls sideways then clips it, instead of letting it widen the page.
 */
export function ToggleChip({
  id,
  label,
  checked,
  onChange,
  icon,
  disabled = false,
  className,
}: ToggleChipProps) {
  const autoId = React.useId();
  const controlId = id ?? autoId;

  return (
    <label
      htmlFor={controlId}
      className={cn(
        "relative inline-flex min-h-11 shrink-0 sm:min-h-11 items-center sm:min-h-9 gap-2 whitespace-nowrap rounded-full border px-3 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2",
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
        checked
          ? "border-primary bg-primary/10 font-medium text-primary"
          : "border-input bg-background text-foreground hover:bg-paper-2",
        className,
      )}
    >
      <input
        id={controlId}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.checked)}
        className="sr-only"
      />
      {checked ? <Check aria-hidden="true" className="size-3.5" /> : icon}
      {label}
    </label>
  );
}

export { Checkbox };
