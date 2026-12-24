import NumericInput, { type NumericInputKind } from "./NumericInput";
import { Field, fieldDescribedBy } from "@/components/ui/field";

interface Props {
  label: string;
  /** NaN shows an empty field. */
  value: number;
  /** Called with NaN while the field is empty or holds a partial entry such as "-". */
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** What the field holds; it decides whether "1.500" is 1500 or 1.5 (`NumericInput`). */
  kind?: NumericInputKind;
  suffix?: string;
  prefix?: string;
  helpText?: string;
  /** A validation message; marks the field invalid and is announced with it. */
  error?: string;
  id: string;
}

export default function CalculatorInput({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  kind,
  suffix,
  prefix,
  helpText,
  error,
  id,
}: Props) {
  const { describedBy } = fieldDescribedBy(id, { error, help: helpText });

  return (
    <Field id={id} label={label} help={helpText} error={error}>
      <NumericInput
        id={id}
        value={value}
        onChange={onChange}
        min={min}
        max={max}
        step={step}
        kind={kind}
        prefix={prefix}
        suffix={suffix}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
      />
    </Field>
  );
}
