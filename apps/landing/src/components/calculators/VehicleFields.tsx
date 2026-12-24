/**
 * The vehicle fields the car tax calculators share: engine size, and official CO2 with its test
 * cycle. They edit the `VehicleDetails` values of `vehicleTax.ts` (IUC), which the ISV calculator
 * reuses, and take their labels from `tools.vehicleTax.fields`, so both tools name a field alike.
 */
import CalculatorInput from "./CalculatorInput";
import { SelectField } from "@/components/ui/selectField";
import { VEHICLE_TAX_LIMITS, type Co2Standard } from "@/lib/calculators/vehicleTax";
import { useTranslations } from "@/lib/reactTranslations";

const k = (key: string) => `tools.vehicleTax.${key}`;

export function EngineSizeField({ id, value, onChange, error, helpText }: {
  id: string;
  value: number;
  onChange: (value: number) => void;
  error?: string;
  helpText?: string;
}) {
  const { t } = useTranslations();
  return (
    <CalculatorInput
      id={id}
      label={t(k("fields.cc"))}
      value={value}
      onChange={onChange}
      min={1}
      kind="whole"
      max={VEHICLE_TAX_LIMITS.cc}
      suffix="cm³"
      helpText={helpText}
      error={error}
    />
  );
}

export function Co2Fields({ co2Id, standardId, co2, standard, onCo2, onStandard, error, helpText }: {
  co2Id: string;
  standardId: string;
  co2: number;
  standard: Co2Standard;
  onCo2: (value: number) => void;
  onStandard: (value: Co2Standard) => void;
  error?: string;
  helpText?: string;
}) {
  const { t } = useTranslations();
  return (
    <>
      <CalculatorInput
        id={co2Id}
        label={t(k("fields.co2"))}
        value={co2}
        onChange={onCo2}
        min={1}
        max={VEHICLE_TAX_LIMITS.co2}
        suffix="g/km"
        helpText={helpText}
        error={error}
      />
      <SelectField
        id={standardId}
        label={t(k("fields.standard"))}
        value={standard}
        onChange={onStandard}
        options={(["wltp", "nedc"] as const).map((value) => ({ value, label: t(k(`standards.${value}`)) }))}
      />
    </>
  );
}
