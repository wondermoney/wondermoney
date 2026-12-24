import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  BatteryCharging,
  CalendarClock,
  Cloud,
  Fuel,
  Gauge,
  Scale,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import ResultSignupLink from "./ResultSignupLink";
import { Co2Fields, EngineSizeField } from "./VehicleFields";
import { CheckboxField } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/dateField";
import { RadioGroup } from "@/components/ui/radioGroup";
import { SelectField } from "@/components/ui/selectField";
import { ToggleGroup } from "@/components/ui/toggleGroup";
import { ISV_INTERMEDIATE_RATES, ISV_TABLES_REVIEWED } from "@/lib/calculators/data/isvTables";
import {
  ISV_IMPORT_AGE_MONTHS,
  ISV_IMPORT_EXAMPLE,
  ISV_LIMITS,
  ISV_NEW_PETROL_EXAMPLE,
  ISV_POWERTRAINS,
  ISV_SCENARIOS,
  addMonths,
  computeIsv,
  type IsvFuel,
  type IsvInput,
  type IsvPowertrain,
  type IsvResult,
} from "@/lib/calculators/isv";
import { formatLongDate } from "@/lib/calculators/retirementDateFormat";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney } from "@/lib/numberFormat";
import { toLocalizedPath } from "@/lib/routes";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";

const k = (key: string) => `tools.isv.${key}`;
const linkClass = "font-medium text-primary underline underline-offset-4 hover:opacity-80";

export const ISV_PRESETS = ["euDiesel", "newPetrol", "phev", "electric"] as const;
export type IsvPreset = (typeof ISV_PRESETS)[number];

/** A preset's car on `day`: the import is five and a half years old whatever the day. */
export function isvPresetInput(preset: IsvPreset, day: string): IsvInput {
  switch (preset) {
    case "euDiesel":
      return { ...ISV_IMPORT_EXAMPLE, firstRegistration: addMonths(day, -ISV_IMPORT_AGE_MONTHS) };
    case "newPetrol":
      return ISV_NEW_PETROL_EXAMPLE;
    case "phev":
      return { ...ISV_NEW_PETROL_EXAMPLE, powertrain: "phev", co2: 30, electricRangeKm: 60 };
    case "electric":
      return { ...ISV_NEW_PETROL_EXAMPLE, powertrain: "electric" };
  }
}

export default function IsvCalculatorComp({ locale }: { locale: Lang }) {
  return <ReactTranslationsProvider locale={locale}><IsvCalculator /></ReactTranslationsProvider>;
}

/** Today in the visitor's own time zone, YYYY-MM-DD. */
function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

interface FormState {
  input: IsvInput;
  /** The preset the form still matches, or null once a field was changed. */
  preset: IsvPreset | null;
  touched: boolean;
}

const INITIAL: FormState = { input: isvPresetInput("euDiesel", ISV_TABLES_REVIEWED), preset: "euDiesel", touched: false };

function IsvCalculator() {
  const { t, locale } = useTranslations();
  const text = (key: string, values?: Record<string, string>) => t(k(key), values);
  const [form, setForm] = useState(INITIAL);
  // Set once the page runs in the browser, so the prerendered page never depends on its build day.
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => {
    const day = localToday();
    setToday(day);
    setForm((current) => (current === INITIAL ? { ...INITIAL, input: { ...isvPresetInput("euDiesel", day), purchasePrice: INITIAL.input.purchasePrice } } : current));
  }, []);
  const day = today ?? ISV_TABLES_REVIEWED;
  const { input } = form;
  const calculation = computeIsv(input, day);
  const used = useRef(false);
  useEffect(() => {
    if (!form.touched || !calculation.ok || used.current) return;
    used.current = true;
    // Metadata only: never the car, its dates, its price or the result.
    pushGtmEvent({ event: "tool_used", tool: "isv", page_type: getPageType() });
  }, [form.touched, calculation.ok]);

  // The price stays when a preset is picked, so changing it keeps the preset's chip pressed.
  const update = (patch: Partial<IsvInput>) =>
    setForm((current) => ({
      input: { ...current.input, ...patch },
      preset: Object.keys(patch).every((key) => key === "purchasePrice") ? current.preset : null,
      touched: true,
    }));
  const pickPreset = (preset: IsvPreset) =>
    setForm((current) => ({
      input: { ...isvPresetInput(preset, day), purchasePrice: current.input.purchasePrice },
      preset,
      touched: true,
    }));

  const errors = calculation.ok ? {} : calculation.errors;
  const err = (field: keyof typeof errors, values?: Record<string, string>) => {
    const key = errors[field];
    return key ? text(`errors.${key}`, values) : undefined;
  };
  const electric = input.powertrain === "electric";
  const imported = input.scenario === "euImport";
  const usesRange = input.powertrain === "hybrid" || input.powertrain === "phev";
  const usesFuel = !electric && input.powertrain !== "naturalGas";
  const diesel = usesFuel && input.fuel === "diesel";
  const id = (field: string) => `isv-${field}`;

  return <CalculatorLayout>
    <div className="space-y-5 rounded-card border border-border bg-background p-6">
      <ToggleGroup
        ariaLabel={text("presets.label")}
        value={form.preset}
        onChange={pickPreset}
        options={ISV_PRESETS.map((preset) => ({ value: preset, label: text(`presets.${preset}`) }))}
      />
      <RadioGroup
        name="isv-scenario"
        legend={text("fields.scenario")}
        variant="segmented"
        value={input.scenario}
        onChange={(scenario) => update({ scenario })}
        options={ISV_SCENARIOS.map((scenario) => ({ value: scenario, label: text(`scenarios.${scenario}`) }))}
      />
      <SelectField
        id={id("powertrain")}
        label={text("fields.powertrain")}
        value={input.powertrain}
        onChange={(powertrain: IsvPowertrain) => update({ powertrain })}
        options={ISV_POWERTRAINS.map((powertrain) => ({ value: powertrain, label: text(`powertrains.${powertrain}`) }))}
      />
      {imported && !electric && (
        <DateField
          id={id("registration")}
          label={text("fields.firstRegistration")}
          value={input.firstRegistration}
          onChange={(firstRegistration) => update({ firstRegistration })}
          min={ISV_LIMITS.earliestRegistration}
          max={day}
          error={err("firstRegistration", { date: formatLongDate(locale, ISV_LIMITS.earliestRegistration) })}
        />
      )}
      {usesFuel && (
        <SelectField
          id={id("fuel")}
          label={text("fields.fuel")}
          value={input.fuel}
          onChange={(fuel: IsvFuel) => update({ fuel })}
          options={(["petrol", "diesel"] as const).map((fuel) => ({ value: fuel, label: text(`fuels.${fuel}`) }))}
        />
      )}
      {!electric && (
        <>
          <EngineSizeField
            id={id("cc")}
            value={input.cc}
            onChange={(cc) => update({ cc })}
            error={err("cc", { max: String(ISV_LIMITS.cc) })}
          />
          <Co2Fields
            co2Id={id("co2")}
            standardId={id("standard")}
            co2={input.co2}
            standard={input.standard}
            onCo2={(co2) => update({ co2 })}
            onStandard={(standard) => update({ standard })}
            error={err("co2", { max: String(ISV_LIMITS.co2) })}
          />
        </>
      )}
      {usesRange && (
        <CalculatorInput
          id={id("range")}
          label={text("fields.electricRange")}
          value={input.electricRangeKm}
          onChange={(electricRangeKm) => update({ electricRangeKm })}
          min={0}
          kind="whole"
          max={ISV_LIMITS.rangeKm}
          suffix="km"
          error={err("electricRangeKm", { max: String(ISV_LIMITS.rangeKm) })}
        />
      )}
      {input.powertrain === "phev" && (
        <CheckboxField
          id={id("euro6ebis")}
          label={text("fields.euro6eBis")}
          checked={input.euro6eBis}
          onChange={(euro6eBis) => update({ euro6eBis })}
        />
      )}
      {diesel && (
        <CheckboxField
          id={id("particles")}
          label={text("fields.lowParticles")}
          checked={input.lowParticles}
          onChange={(lowParticles) => update({ lowParticles })}
        />
      )}
      <div className="border-t border-border pt-5">
        <CalculatorInput
          id={id("price")}
          label={text("fields.purchasePrice")}
          value={input.purchasePrice}
          onChange={(purchasePrice) => update({ purchasePrice })}
          min={0}
          max={ISV_LIMITS.purchasePrice}
          kind="amount"
          step={500}
          prefix="€"
          error={err("purchasePrice", { max: formatMoney(locale, ISV_LIMITS.purchasePrice) })}
        />
      </div>
    </div>
    <div className="rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
      <div aria-live="polite" aria-atomic="true">
        {calculation.ok
          ? <IsvResultView result={calculation.result} input={input} text={text} locale={locale} />
          : <p className="text-sm text-muted-foreground">{text("errors.summary")}</p>}
      </div>
      {calculation.ok && <ResultSignupLink className="mt-5" />}
    </div>
  </CalculatorLayout>;
}

function IsvResultView({ result, input, text, locale }: {
  result: IsvResult;
  input: IsvInput;
  text: (key: string, values?: Record<string, string>) => string;
  locale: Lang;
}) {
  const money = (value: number) => formatMoney(locale, value, { decimals: 2 });
  const percent = (value: number) => `${value}%`;
  const rates = ISV_INTERMEDIATE_RATES;
  const { rate, ageBand, nextBand } = result;
  const showsFuel = input.powertrain !== "naturalGas" && input.fuel === "diesel";

  const rateDetail = rate.kind === "notMet"
    ? text(`result.rateNotMet.${rate.powertrain}`, {
      range: String(rate.powertrain === "hybrid" ? rates.hybrid.rangeAboveKm : rates.phev.rangeAtLeastKm),
      co2: String(input.euro6eBis && rate.powertrain === "phev" ? rates.phev.euro6eBisCo2BelowG : rates.phev.co2BelowG),
    })
    : rate.kind === "applied" ? text(`result.rateRules.${rate.rule}`) : undefined;
  const bandName = ageBand
    ? ageBand.toYears === null
      ? text("result.bandOver", { from: String(ageBand.fromYears) })
      : ageBand.fromYears === 0
        ? text("result.bandFirst")
        : text("result.band", { from: String(ageBand.fromYears), to: String(ageBand.toYears) })
    : "";
  const ageDetail = ageBand
    ? nextBand
      ? `${bandName} · ${text("result.nextBand", { percent: percent(nextBand.percent), date: formatLongDate(locale, nextBand.date) })}`
      : bandName
    : undefined;

  return <div className="space-y-5">
    <div>
      <p className="text-sm font-medium text-foreground">{text("result.total")}</p>
      <p id="isv-total" className="mt-1 font-mono text-3xl font-semibold leading-tight tracking-tight text-primary sm:text-4xl">
        {money(result.total)}
      </p>
      {result.exempt && <p className="mt-1 text-sm text-muted-foreground">{text("result.exempt")}</p>}
    </div>
    {!result.exempt && (
      <dl className="border-t border-border">
        <Fact icon={Gauge} label={text("result.engine")} value={money(result.enginePart)} id="isv-result-engine" />
        <Fact icon={Cloud} label={text("result.co2")} value={money(result.co2Part)} id="isv-result-co2" />
        {showsFuel && <Fact icon={Fuel} label={text("result.diesel")} value={money(result.dieselSurcharge)} id="isv-result-diesel" />}
        {rate.kind !== "none" && (
          <Fact icon={BatteryCharging}
            label={rate.kind === "applied" ? text("result.rate", { percent: percent(rate.percent) }) : text("result.rateNone")}
            value={money(result.rateReduction)} detail={rateDetail} id="isv-result-rate" />
        )}
        {ageBand && (
          <Fact icon={CalendarClock} label={text("result.age", { percent: percent(ageBand.percent) })}
            value={money(result.ageReduction)} detail={ageDetail} id="isv-result-age" />
        )}
        {result.minimumTopUp > 0 && <Fact icon={Scale} label={text("result.minimum")} value={money(result.minimumTopUp)} id="isv-result-minimum" />}
      </dl>
    )}
    {result.budget !== null && (
      <dl className="border-t border-border">
        <Fact icon={Wallet} label={text("result.budget")} value={money(result.budget)}
          detail={text("result.budgetDetail", { price: money(result.purchasePrice ?? 0), isv: money(result.total) })} id="isv-result-budget" strong />
      </dl>
    )}
    <p className="text-xs text-muted-foreground">{text("result.noVat")}</p>
    <ul className="space-y-2 text-sm">
      <li><a href={toLocalizedPath("toolVehicleTax", locale)} className={linkClass}>{text("result.iucLink")}</a></li>
      <li><a href={toLocalizedPath("toolCarLoan", locale)} className={linkClass}>{text("result.loanLink")}</a></li>
    </ul>
  </div>;
}

function Fact({ icon: Icon, label, value, detail, id, strong = false }: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  detail?: string;
  id?: string;
  strong?: boolean;
}) {
  return <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border py-3">
    <dt className="flex items-center gap-2 text-sm text-ink-2">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      {label}
    </dt>
    <dd className="ml-auto text-right text-sm sm:text-base">
      <span id={id} className={`font-mono ${strong ? "font-semibold" : "font-medium"} text-foreground`}>{value}</span>
      {detail && <span className="block text-xs font-normal text-muted-foreground">{detail}</span>}
    </dd>
  </div>;
}
