import * as React from "react";

import { cn } from "@/lib/utils";
import { FieldMessage } from "./fieldMessage";

export interface FieldDescribedByOptions {
  readonly error?: string;
  readonly help?: React.ReactNode;
}

/**
 * Returns the `errorId`, `helpId` and combined `aria-describedby` string for a labelled form field
 * so every composed field (`CalculatorInput`, `SelectField`, `DateField`, etc.) announces errors
 * and help text consistently.
 */
export function fieldDescribedBy(
  id: string,
  { error, help }: FieldDescribedByOptions,
): {
  readonly errorId: string | undefined;
  readonly helpId: string | undefined;
  readonly describedBy: string | undefined;
} {
  const errorId = error ? `${id}-error` : undefined;
  const helpId = help ? `${id}-help` : undefined;
  const describedBy = [errorId, helpId].filter(Boolean).join(" ") || undefined;
  return { errorId, helpId, describedBy };
}

export interface FieldProps {
  readonly id: string;
  readonly label: React.ReactNode;
  readonly help?: React.ReactNode;
  readonly error?: string;
  readonly className?: string;
  readonly children: React.ReactNode;
}

/**
 * The canonical vertical form field wrapper: sentence-case label, control slot, optional error
 * message, and optional help message, wired with `fieldDescribedBy`.
 */
export function Field({ id, label, help, error, className, children }: FieldProps) {
  const { errorId, helpId } = fieldDescribedBy(id, { error, help });

  return (
    <div className={cn("space-y-2", className)}>
      <label htmlFor={id} className="block text-sm font-medium text-foreground">
        {label}
      </label>
      {children}
      {error && (
        <FieldMessage tone="error" id={errorId}>
          {error}
        </FieldMessage>
      )}
      {help && <FieldMessage id={helpId}>{help}</FieldMessage>}
    </div>
  );
}
