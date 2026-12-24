import { useState, type KeyboardEvent } from "react";
import { Input, type InputProps } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  formatNumericInput,
  isNumericDraft,
  parseNumericInput,
  roundAmount,
  sanitizeNumericInput,
  separatorOf,
  stepNumericValue,
} from "@/lib/calculators/numericInput";

/**
 * What a number field holds, which decides how it reads one separator followed by exactly three
 * digits ("1.500"):
 * - `amount`: money. 1500.
 * - `whole`: a quantity counted in whole units that can pass a thousand (km, kWh, cm³, a year). 1500.
 * - `decimal`: a rate, a percentage, a price per unit, or a quantity with decimals. 1.5.
 */
export type NumericInputKind = "amount" | "whole" | "decimal";

type Props = Omit<
  InputProps,
  "type" | "value" | "defaultValue" | "onChange" | "min" | "max" | "step" | "inputMode"
> & {
  /** NaN while the field is empty or holds a partial entry such as "-" or "3,". */
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  /** How far the arrow keys move; it has no say in how the text is read. */
  step?: number;
  /** `decimal` unless stated: every money field states `amount` (`amountFields.test.tsx`). */
  kind?: NumericInputKind;
};

/**
 * A number field that keeps the text the visitor types. The parent gets a number on every
 * edit (NaN while the text is not one yet) and the text changes from `value` only when the
 * parent sets something other than what was typed: a preset, a clamp, a reset.
 *
 * It is a text input rather than type="number", so a comma works as the decimal separator and
 * no browser rewrites a partial entry; the arrow keys still step by `step` within min and max.
 * `kind` says what the field holds, and so whether "1,500" and "1.500" are 1500 or 1.5
 * (`parseNumericInput`). Where they are 1500, the field writes at most two decimals, so what it
 * shows never reads as another number: leaving it rounds a longer entry to the cent, for the
 * parent too.
 *
 * It draws the shared `Input`, so `prefix`, `suffix` and `wrapperClassName` work as there, and
 * sets the figure in Geist Mono.
 */
/** Whether `after` is `before` with one stretch of characters removed (Backspace, Delete, cut). */
function isDeletion(before: string, after: string): boolean {
  if (after.length >= before.length) return false;
  let start = 0;
  while (start < after.length && after[start] === before[start]) start += 1;
  return before.endsWith(after.slice(start));
}

export default function NumericInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  kind = "decimal",
  onBlur,
  onKeyDown,
  className,
  ...rest
}: Props) {
  const grouping = kind !== "decimal";
  const toShown = (next: number) => (grouping ? roundAmount(next) : next);
  const [text, setText] = useState(() => formatNumericInput(toShown(value)));
  // The number `text` stands for. When `value` moves away from it, the parent changed the
  // value itself and the field shows the new one.
  const [shown, setShown] = useState(value);
  if (!Object.is(value, shown)) {
    setShown(value);
    setText(formatNumericInput(toShown(value), separatorOf(text)));
  }

  const show = (nextText: string, nextValue: number) => {
    setText(nextText);
    setShown(nextValue);
    if (!Object.is(nextValue, value)) onChange(nextValue);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    // Leave browser and system shortcuts (Cmd+Up, Alt+Down) alone.
    if (event.metaKey || event.altKey || event.ctrlKey) return;
    event.preventDefault();
    const next = toShown(stepNumericValue(shown, event.key === "ArrowUp" ? 1 : -1, { min, max, step }));
    show(formatNumericInput(next, separatorOf(text)), next);
  };

  return (
    <Input
      {...rest}
      className={cn("font-mono", className)}
      type="text"
      // A minus sign is missing from some decimal keypads (iOS), so a field that takes
      // negative numbers gets the full keyboard.
      inputMode={min !== undefined && min >= 0 ? "decimal" : "text"}
      autoComplete="off"
      role="spinbutton"
      aria-valuenow={Number.isFinite(shown) ? shown : undefined}
      aria-valuemin={min}
      aria-valuemax={max}
      value={text}
      onChange={(event) => {
        const typed = event.target.value;
        // A deletion always goes through. Otherwise currency signs and letters are dropped
        // (a pasted "1 500,00 €"), and what is left must still be a number being typed.
        const deletion = isDeletion(text, typed);
        const nextText = deletion ? typed : sanitizeNumericInput(typed);
        if (!deletion && !isNumericDraft(nextText)) return;
        show(nextText, parseNumericInput(nextText, { grouping }));
      }}
      onKeyDown={handleKeyDown}
      onBlur={(event) => {
        // Tidy what was left behind ("3." to "3", "-" to empty), keeping the visitor's
        // decimal mark.
        const tidied = toShown(shown);
        show(formatNumericInput(tidied, separatorOf(text)), tidied);
        onBlur?.(event);
      }}
    />
  );
}
