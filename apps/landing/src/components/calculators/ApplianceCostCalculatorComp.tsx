import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AirVent,
  CalendarDays,
  Coffee,
  CookingPot,
  Heater,
  Monitor,
  Refrigerator,
  Repeat,
  Tv,
  Utensils,
  WashingMachine,
  Wind,
  type LucideIcon,
} from "lucide-react";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import ResultSignupLink from "./ResultSignupLink";
import { RadioGroup } from "@/components/ui/radioGroup";
import { ToggleGroup } from "@/components/ui/toggleGroup";
import {
  APPLIANCE_LIMITS,
  APPLIANCE_MODES,
  computeApplianceCost,
  labelPresetInput,
  labelUnit,
  labelUse,
  powerPresetInput,
  type ApplianceCostField,
  type ApplianceCostResult,
  type ApplianceMode,
  type LabelInput,
  type PowerInput,
} from "@/lib/calculators/applianceCost";
import { formatEnergyCost, formatKwh } from "@/lib/calculators/applianceCostFormat";
import {
  LABEL_CATEGORIES,
  POWER_PRESETS,
  POWER_PRESET_DATA,
  type LabelCategory,
  type PowerPreset,
} from "@/lib/calculators/data/applianceLabels";
import { ERSE_TARIFFS } from "@/lib/calculators/data/erseTariffs";
import { regulatedElectricityPrice } from "@/lib/calculators/electricityTaxes";
import { formatLongDate } from "@/lib/calculators/retirementDateFormat";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatNumber, formatPercent } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";
import { toLocalizedPath } from "@/lib/routes";

const k = (key: string) => `tools.applianceCost.${key}`;
const linkClass = "font-medium text-primary underline decoration-primary/40 underline-offset-4 hover:opacity-80";

const POWER_ICONS: Record<PowerPreset, LucideIcon> = {
  kettle: Coffee,
  oven: CookingPot,
  heater: Heater,
  airConditioner: AirVent,
  computer: Monitor,
};
const LABEL_ICONS: Record<LabelCategory, LucideIcon> = {
  fridge: Refrigerator,
  washingMachine: WashingMachine,
  dishwasher: Utensils,
  tumbleDryer: Wind,
  tv: Tv,
};

type PowerFields = Omit<PowerInput, "mode" | "price">;
type LabelFields = Omit<LabelInput, "mode" | "price">;

interface FormState {
  mode: ApplianceMode;
  /** Each mode keeps its own fields, so switching back finds them as they were left. */
  power: PowerFields;
  label: LabelFields;
  price: number;
}

const DEFAULT_PRICE = regulatedElectricityPrice();
const fields = <T extends { mode: unknown; price: unknown }>({ mode: _mode, price: _price, ...rest }: T) => rest;
const INITIAL: FormState = {
  mode: "power",
  power: fields(powerPresetInput("heater", DEFAULT_PRICE)),
  label: fields(labelPresetInput("fridge", DEFAULT_PRICE)),
  price: DEFAULT_PRICE,
};

/** The power example the fields still match, if any: its chip shows pressed. */
function matchingPowerPreset(power: PowerFields): PowerPreset | null {
  return POWER_PRESETS.find((preset) => {
    const data = POWER_PRESET_DATA[preset];
    return data.watts === power.watts && data.hoursPerDay === power.hoursPerDay && data.daysPerWeek === power.daysPerWeek;
  }) ?? null;
}

export default function ApplianceCostCalculatorComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <ApplianceCostCalculator />
    </ReactTranslationsProvider>
  );
}

function ApplianceCostCalculator() {
  const { t, locale } = useTranslations();
  const [form, setForm] = useState<FormState>(INITIAL);
  const [edited, setEdited] = useState(false);
  const usageSent = useRef(false);

  const input = form.mode === "power"
    ? { mode: "power" as const, ...form.power, price: form.price }
    : { mode: "label" as const, ...form.label, price: form.price };
  const outcome = computeApplianceCost(input);
  const result = outcome.ok ? outcome.result : null;
  const errors: Partial<Record<ApplianceCostField, string>> = outcome.ok ? {} : outcome.errors;

  useEffect(() => {
    if (!edited || !result || usageSent.current) return;
    usageSent.current = true;
    // Metadata only: never the appliance, its use, the price or the result.
    pushGtmEvent({ event: "tool_used", tool: "appliance_cost", page_type: getPageType() });
  }, [edited, result]);

  const change = (next: (current: FormState) => FormState) => {
    setEdited(true);
    setForm(next);
  };
  const setPower = (patch: Partial<PowerFields>) => change((current) => ({ ...current, power: { ...current.power, ...patch } }));
  const setLabel = (patch: Partial<LabelFields>) => change((current) => ({ ...current, label: { ...current.label, ...patch } }));
  const pickCategory = (category: LabelCategory) =>
    change((current) => ({ ...current, label: fields(labelPresetInput(category, current.price)) }));

  const unit = labelUnit(form.label.category);
  const use = labelUse(form.label.category);
  const euro = (value: number, decimals = 2) => formatMoney(locale, value, { decimals });
  const maxLabel = (field: ApplianceCostField) => {
    switch (field) {
      case "watts": return `${formatNumber(locale, APPLIANCE_LIMITS.watts)} W`;
      case "hoursPerDay": return formatNumber(locale, APPLIANCE_LIMITS.hoursPerDay);
      case "daysPerWeek": return formatNumber(locale, APPLIANCE_LIMITS.daysPerWeek);
      case "figure": return `${formatNumber(locale, APPLIANCE_LIMITS.figure[unit])} ${t(k(`units.${unit}`))}`;
      case "use": return formatNumber(locale, use ? APPLIANCE_LIMITS[use] : 0);
      case "price": return `${euro(APPLIANCE_LIMITS.price)}/kWh`;
    }
  };
  const errorFor = (field: ApplianceCostField) => {
    const error = errors[field];
    return error ? t(k(`errors.${error}`), { max: maxLabel(field) }) : undefined;
  };
  const priceDiffers = !Number.isFinite(form.price) || Math.abs(form.price - DEFAULT_PRICE) > 0.00005;

  return (
    <CalculatorLayout>
      <div className="space-y-5 rounded-card border border-border bg-background p-6">
        <RadioGroup
          name="appliance-mode"
          legend={t(k("fields.mode"))}
          hideLegend
          variant="segmented"
          value={form.mode}
          onChange={(mode) => change((current) => ({ ...current, mode }))}
          options={APPLIANCE_MODES.map((mode) => ({ value: mode, label: t(k(`modes.${mode}`)) }))}
        />

        {form.mode === "power" ? (
          <>
            <ToggleGroup
              ariaLabel={t(k("fields.powerPresets"))}
              value={matchingPowerPreset(form.power)}
              onChange={(preset) => setPower(fields(powerPresetInput(preset)))}
              options={POWER_PRESETS.map((preset) => ({
                value: preset,
                label: <ChipLabel icon={POWER_ICONS[preset]}>{t(k(`powerPresets.${preset}`))}</ChipLabel>,
              }))}
            />
            <CalculatorInput
              id="appliance-watts"
              label={t(k("fields.watts"))}
              value={form.power.watts}
              onChange={(watts) => setPower({ watts })}
              min={0}
              max={APPLIANCE_LIMITS.watts}
              kind="whole"
              step={10}
              suffix="W"
              error={errorFor("watts")}
            />
            <div className="grid grid-cols-2 gap-4">
              <CalculatorInput
                id="appliance-hours"
                label={t(k("fields.hoursPerDay"))}
                value={form.power.hoursPerDay}
                onChange={(hoursPerDay) => setPower({ hoursPerDay })}
                min={0}
                max={APPLIANCE_LIMITS.hoursPerDay}
                step={0.25}
                suffix="h"
                error={errorFor("hoursPerDay")}
              />
              <CalculatorInput
                id="appliance-days"
                label={t(k("fields.daysPerWeek"))}
                value={form.power.daysPerWeek}
                onChange={(daysPerWeek) => setPower({ daysPerWeek })}
                min={0}
                max={APPLIANCE_LIMITS.daysPerWeek}
                step={1}
                error={errorFor("daysPerWeek")}
              />
            </div>
          </>
        ) : (
          <>
            <ToggleGroup
              ariaLabel={t(k("fields.labelCategories"))}
              value={form.label.category}
              onChange={pickCategory}
              options={LABEL_CATEGORIES.map((category) => ({
                value: category,
                label: <ChipLabel icon={LABEL_ICONS[category]}>{t(k(`labelCategories.${category}`))}</ChipLabel>,
              }))}
            />
            <CalculatorInput
              id="appliance-figure"
              label={t(k("fields.figure"))}
              value={form.label.figure}
              onChange={(figure) => setLabel({ figure })}
              min={0}
              max={APPLIANCE_LIMITS.figure[unit]}
              kind="whole"
              step={1}
              suffix={t(k(`units.${unit}`))}
              error={errorFor("figure")}
            />
            {use && (
              <CalculatorInput
                id="appliance-use"
                label={t(k(`fields.${use}`))}
                value={form.label.use}
                onChange={(value) => setLabel({ use: value })}
                min={0}
                max={APPLIANCE_LIMITS[use]}
                step={use === "hoursPerDay" ? 0.5 : 1}
                suffix={use === "hoursPerDay" ? "h" : undefined}
                error={errorFor("use")}
              />
            )}
          </>
        )}

        <div className="space-y-2 border-t border-border pt-5">
          <CalculatorInput
            id="appliance-price"
            label={t(k("fields.price"))}
            value={form.price}
            onChange={(price) => change((current) => ({ ...current, price }))}
            min={0}
            max={APPLIANCE_LIMITS.price}
            step={0.001}
            suffix="€/kWh"
            error={errorFor("price")}
          />
          {priceDiffers && (
            <button
              type="button"
              onClick={() => change((current) => ({ ...current, price: DEFAULT_PRICE }))}
              className={`text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${linkClass}`}
            >
              {t(k("fields.resetPrice"), { price: `${euro(DEFAULT_PRICE, 4)}/kWh` })}
            </button>
          )}
        </div>
      </div>

      <div className="min-w-0 space-y-5 rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
        <div aria-live="polite" aria-atomic="true">
          {result ? (
            <ApplianceResult result={result} hours={form.mode === "power" ? form.power.hoursPerDay : null} />
          ) : (
            <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {priceDiffers
            ? t(k("notes.ownPrice"))
            : t(k("notes.price"), {
              date: formatLongDate(locale, ERSE_TARIFFS.effectiveFrom),
              vat: formatPercent(locale, ERSE_TARIFFS.vat.standard * 100, { decimals: 0 }),
            })}
        </p>
        <p className="text-sm">
          <a href={toLocalizedPath("toolElectricityTariffComparison", locale)} className={linkClass}>
            {t(k("result.tariffLink"))}
          </a>
        </p>
        {result && <ResultSignupLink topic="electricity" />}
      </div>
    </CalculatorLayout>
  );
}

function ChipLabel({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      {children}
    </span>
  );
}

function ApplianceResult({ result, hours }: { result: ApplianceCostResult; hours: number | null }) {
  const { t, locale } = useTranslations();
  const perUseLabel = t(k(`result.perUse.${result.period}`), {
    hours: hours === null ? "" : `${formatNumber(locale, hours, Number.isInteger(hours) ? 0 : 2)} h`,
  });

  return (
    <div>
      <p className="text-sm font-medium text-foreground">{t(k("result.month"))}</p>
      <p className="mt-1 font-mono text-3xl font-semibold leading-tight tracking-tight text-primary sm:text-4xl">
        <span id="appliance-month-cost">{formatEnergyCost(locale, result.month.cost)}</span>
      </p>
      <p id="appliance-month-kwh" className="mt-1 font-mono text-sm text-muted-foreground">{formatKwh(locale, result.month.kwh)}</p>
      <dl className="mt-4 border-t border-border">
        <Line icon={Repeat} label={perUseLabel} cost={formatEnergyCost(locale, result.perUse.cost)} kwh={formatKwh(locale, result.perUse.kwh)} id="appliance-use" />
        <Line icon={CalendarDays} label={t(k("result.year"))} cost={formatEnergyCost(locale, result.year.cost)} kwh={formatKwh(locale, result.year.kwh)} id="appliance-year" />
      </dl>
    </div>
  );
}

function Line({ icon: Icon, label, cost, kwh, id }: { icon: LucideIcon; label: string; cost: string; kwh: string; id: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border py-3">
      <dt className="flex items-center gap-2 text-sm text-ink-2">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        {label}
      </dt>
      <dd className="ml-auto text-right">
        <span id={`${id}-cost`} className="font-mono text-base font-medium text-foreground sm:text-lg">{cost}</span>
        <span id={`${id}-kwh`} className="block font-mono text-xs text-muted-foreground">{kwh}</span>
      </dd>
    </div>
  );
}
