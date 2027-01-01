import { useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorResult from "./CalculatorResult";
import ResultSaveCard from "./ResultSaveCard";
import { Co2Fields, EngineSizeField } from "./VehicleFields";
import {
  computeVehicleTaxes,
  MAX_VEHICLES,
  MINIMUM_CHARGED,
  VEHICLE_DETAILS_EXAMPLE,
  VEHICLE_TAX_EXAMPLE,
  VEHICLE_TAX_LIMITS,
  type PaymentMonth,
  type VehicleDetails,
  type VehicleFuel,
  type VehicleTaxCalculation,
} from "@/lib/calculators/vehicleTax";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatNumber } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { FieldMessage } from "@/components/ui/fieldMessage";

const k = (key: string) => `tools.vehicleTax.${key}`;
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const NAME_MAX_LENGTH = 30;

/** `number` is the default label's number ("Car 2"); it stays with the vehicle when others are removed. */
interface VehicleEntry {
  number: number;
  name: string;
  details: VehicleDetails;
}

const INITIAL_VEHICLES: VehicleEntry[] = [{ number: 1, name: "", details: VEHICLE_DETAILS_EXAMPLE }];

/** The smallest number no vehicle uses, so a removed "Car 2" frees its label without renaming the others. */
function nextNumber(vehicles: readonly VehicleEntry[]) {
  let number = 1;
  while (vehicles.some((vehicle) => vehicle.number === number)) number += 1;
  return number;
}

export default function VehicleTaxCalculatorComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <VehicleTaxCalculator />
    </ReactTranslationsProvider>
  );
}

function VehicleTaxCalculator() {
  const { t, locale } = useTranslations();
  const [vehicles, setVehicles] = useState(INITIAL_VEHICLES);
  const [otherIucEuros, setOtherIucEuros] = useState(VEHICLE_TAX_EXAMPLE.otherIucEuros);
  const [announcement, setAnnouncement] = useState("");
  const [pendingFocus, setPendingFocus] = useState<number | "add" | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const used = useRef(false);
  const calculation = computeVehicleTaxes(vehicles.map((vehicle) => vehicle.details), otherIucEuros);
  const { summary } = calculation;
  const multiple = vehicles.length > 1;
  const untouched = vehicles === INITIAL_VEHICLES && otherIucEuros === VEHICLE_TAX_EXAMPLE.otherIucEuros;

  useEffect(() => {
    if (untouched || !summary || used.current) return;
    used.current = true;
    // Metadata only: never the engine size, emissions, registration date, names, count or result.
    pushGtmEvent({ event: "tool_used", tool: "vehicle_tax", page_type: getPageType() });
  }, [untouched, summary]);

  useEffect(() => {
    if (pendingFocus === null) return;
    if (pendingFocus === "add") addButton.current?.focus();
    else document.getElementById(`vehicleTax-v${pendingFocus}-name`)?.focus();
    setPendingFocus(null);
  }, [pendingFocus]);

  const labelOf = (vehicle: VehicleEntry) =>
    vehicle.name.trim() || t(k("vehicles.label"), { n: String(vehicle.number) });
  const money = (value: number) => formatMoney(locale, value, { decimals: 2 });
  const monthName = (month: number) =>
    new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2026, month - 1, 1)));
  const err = (key: string | undefined, values?: Record<string, string>) =>
    key ? t(k(`errors.${key}`), values) : undefined;

  const updateVehicle = (number: number, patch: Partial<VehicleEntry>) =>
    setVehicles((current) => current.map((vehicle) => (vehicle.number === number ? { ...vehicle, ...patch } : vehicle)));
  const updateDetails = (number: number, patch: Partial<VehicleDetails>) =>
    setVehicles((current) =>
      current.map((vehicle) => (vehicle.number === number ? { ...vehicle, details: { ...vehicle.details, ...patch } } : vehicle)),
    );
  const addVehicle = () => {
    if (vehicles.length >= MAX_VEHICLES) return;
    const number = nextNumber(vehicles);
    setVehicles([...vehicles, { number, name: "", details: VEHICLE_DETAILS_EXAMPLE }]);
    setAnnouncement("");
    setPendingFocus(number);
  };
  const removeVehicle = (vehicle: VehicleEntry) => {
    setVehicles(vehicles.filter((entry) => entry.number !== vehicle.number));
    setAnnouncement(t(k("vehicles.removed"), { name: labelOf(vehicle) }));
    setPendingFocus("add");
  };

  const otherError = calculation.otherIucError;
  const firstYears = vehicles.flatMap((vehicle, index) => {
    const entry = calculation.vehicles[index];
    return entry.ok && entry.result.firstYear ? [{ vehicle, firstYear: entry.result.firstYear }] : [];
  });
  const single = !multiple && calculation.vehicles[0]?.ok ? calculation.vehicles[0].result : null;

  return (
    <CalculatorLayout>
      <div className="space-y-5 rounded-card border border-border bg-background p-6">
        <div className="divide-y divide-border">
          {vehicles.map((vehicle, index) => (
            <VehicleFieldset
              key={vehicle.number}
              vehicle={vehicle}
              label={labelOf(vehicle)}
              multiple={multiple}
              calculation={calculation.vehicles[index]}
              onName={(name) => updateVehicle(vehicle.number, { name })}
              onChange={(patch) => updateDetails(vehicle.number, patch)}
              onRemove={() => removeVehicle(vehicle)}
              money={money}
              monthName={monthName}
              err={err}
            />
          ))}
        </div>
        {vehicles.length < MAX_VEHICLES ? (
          <button
            ref={addButton}
            type="button"
            onClick={addVehicle}
            className="inline-flex h-10 items-center gap-2 rounded-md border border-input bg-secondary px-4 text-sm font-medium text-secondary-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] motion-reduce:active:scale-100"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t(k("vehicles.add"))}
          </button>
        ) : (
          <p className="text-sm text-muted-foreground">{t(k("vehicles.max"), { max: String(MAX_VEHICLES) })}</p>
        )}
        <p role="status" className="sr-only">{announcement}</p>
        <div className="border-t border-border pt-5">
          <CalculatorInput
            id="vehicleTax-other"
            label={t(k("fields.otherIuc"))}
            value={otherIucEuros}
            onChange={setOtherIucEuros}
            min={0}
            kind="amount"
            max={VEHICLE_TAX_LIMITS.otherIuc}
            prefix="€"
            helpText={t(k("otherIucHelp"))}
            error={err(otherError, { max: formatMoney(locale, VEHICLE_TAX_LIMITS.otherIuc, { decimals: 0 }) })}
          />
        </div>
      </div>
      <div className="space-y-5 rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
        {!summary && <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>}
        {summary && single && (
          <>
            <CalculatorResult
              items={[
                {
                  label: t(k(multiple ? "result.annualTaxAll" : "result.annualTax")),
                  value: money(summary.annualTax),
                  highlight: true,
                  id: "vehicleTax-annualTax",
                },
                { label: t(k("result.monthlyProvision")), value: money(single.monthlyProvision) },
                { label: t(k("result.category")), value: single.category },
                ...(!single.exempt && single.category === "B"
                  ? [
                      { label: t(k("result.baseTax")), value: money(single.baseTax) },
                      ...(single.additionalTax > 0
                        ? [{ label: t(k("result.additionalTax")), value: money(single.additionalTax) }]
                        : []),
                      { label: t(k("result.coefficient")), value: `×${formatNumber(locale, single.coefficient, 2)}` },
                    ]
                  : []),
                ...(single.dieselSurcharge > 0
                  ? [{ label: t(k("result.dieselSurcharge")), value: money(single.dieselSurcharge) }]
                  : []),
                ...(single.firstYear
                  ? [
                      {
                        label: t(k("result.firstYear"), { months: String(single.firstYear.months) }),
                        value: money(single.firstYear.tax),
                      },
                    ]
                  : []),
                ...(otherIucEuros > 0
                  ? [{ label: t(k("result.totalAnnualTax")), value: money(single.totalAnnualTax) }]
                  : []),
              ]}
            />
            {single.exempt && <p className="text-sm text-muted-foreground">{t(k("result.exempt"))}</p>}
            {!single.exempt && (
              <div className="space-y-3 text-sm">
                {single.firstYear && <FirstYearNote taxes={[single.firstYear.tax]} />}
                {single.belowMinimum && <p className="text-muted-foreground">{t(k("result.belowMinimum"))}</p>}
                {otherIucEuros > 0 && (
                  <p className="text-muted-foreground">
                    {t(k("result.scheduleShareNote"), { total: money(single.totalAnnualTax) })}
                  </p>
                )}
                <Schedules
                  schedules={[["scheduleTitle", summary.schedule2027], ["scheduleTitle2028", summary.schedule2028]]}
                  money={money}
                  monthName={monthName}
                />
              </div>
            )}
          </>
        )}
        {summary && multiple && (
          <>
            <CalculatorResult
              items={[
                {
                  label: t(k(multiple ? "result.annualTaxAll" : "result.annualTax")),
                  value: money(summary.annualTax),
                  highlight: true,
                  id: "vehicleTax-annualTax",
                },
                { label: t(k("result.monthlyProvision")), value: money(summary.monthlyProvision) },
                ...(otherIucEuros > 0
                  ? [{ label: t(k("result.totalAnnualTax")), value: money(summary.totalAnnualTax) }]
                  : []),
              ]}
            />
            <div className="text-sm">
              <p className="font-medium text-foreground">{t(k("result.perVehicleTitle"))}</p>
              <ul className="mt-2 divide-y divide-border">
                {vehicles.map((vehicle, index) => {
                  const entry = calculation.vehicles[index];
                  if (!entry.ok) return null;
                  return (
                    <li key={vehicle.number} className="flex justify-between gap-4 py-2">
                      <span className="min-w-0 break-words text-muted-foreground">
                        {t(k(entry.result.exempt ? "result.vehicleRowExempt" : "result.vehicleRow"), {
                          name: labelOf(vehicle),
                          category: entry.result.category,
                        })}
                      </span>
                      <span className="font-mono font-semibold">{money(entry.result.annualTax)}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
            {summary.annualTax > 0 && (
              <div className="space-y-3 text-sm">
                {firstYears.length > 0 && (
                  <div>
                    <p className="font-medium text-foreground">{t(k("result.firstYearTitle"))}</p>
                    <ul className="mt-2 divide-y divide-border">
                      {firstYears.map(({ vehicle, firstYear }) => (
                        <li key={vehicle.number} className="flex justify-between gap-4 py-2">
                          <span className="min-w-0 break-words text-muted-foreground">
                            {labelOf(vehicle)} ({firstYear.months}/12)
                          </span>
                          <span className="font-mono font-semibold">{money(firstYear.tax)}</span>
                        </li>
                      ))}
                    </ul>
                    <FirstYearNote taxes={firstYears.map(({ firstYear }) => firstYear.tax)} />
                  </div>
                )}
                <p className="text-muted-foreground">
                  {otherIucEuros > 0
                    ? t(k("result.scheduleTotalOtherNote"), { total: money(summary.totalAnnualTax) })
                    : t(k("result.scheduleTotalNote"), { total: money(summary.totalAnnualTax) })}
                  {firstYears.length > 0 && ` ${t(k("result.total2027Note"), { total: money(summary.total2027) })}`}
                </p>
                <Schedules
                  schedules={[["scheduleTitle", summary.schedule2027], ["scheduleTitle2028", summary.schedule2028]]}
                  money={money}
                  monthName={monthName}
                />
              </div>
            )}
          </>
        )}
        {summary && <ResultSaveCard topic="budget" />}
        <p className="sr-only" aria-live="polite" aria-atomic="true">
          {summary ? `${t(k(multiple ? "result.annualTaxAll" : "result.annualTax"))}: ${money(summary.annualTax)}` : ""}
        </p>
      </div>
    </CalculatorLayout>
  );
}

/** How the tax of the year of registration is paid, and that a small one is not charged. */
function FirstYearNote({ taxes }: { taxes: number[] }) {
  const { t } = useTranslations();
  return (
    <p className="text-muted-foreground">
      {t(k("result.firstYearNote"))}
      {taxes.some((tax) => tax < MINIMUM_CHARGED) && ` ${t(k("result.belowMinimum"))}`}
    </p>
  );
}

/** The payment months of each year; a year with nothing to pay is left out. */
function Schedules({
  schedules,
  money,
  monthName,
}: {
  schedules: [string, PaymentMonth[]][];
  money: (value: number) => string;
  monthName: (month: number) => string;
}) {
  const { t } = useTranslations();
  return schedules.filter(([, rows]) => rows.length > 0).map(([title, rows]) => (
    <div key={title}>
      <p className="font-medium text-foreground">{t(k(`result.${title}`))}</p>
      <ul className="mt-2 divide-y divide-border">
        {rows.map((row) => (
          <li key={row.month} className="flex justify-between gap-4 py-2">
            <span className="min-w-0 text-muted-foreground">
              {monthName(row.month)}
            </span>
            <span className="font-mono font-semibold">{money(row.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  ));
}

function VehicleFieldset({
  vehicle,
  label,
  multiple,
  calculation,
  onName,
  onChange,
  onRemove,
  money,
  monthName,
  err,
}: {
  vehicle: VehicleEntry;
  label: string;
  multiple: boolean;
  calculation: VehicleTaxCalculation;
  onName: (name: string) => void;
  onChange: (patch: Partial<VehicleDetails>) => void;
  onRemove: () => void;
  money: (value: number) => string;
  monthName: (month: number) => string;
  err: (key: string | undefined, values?: Record<string, string>) => string | undefined;
}) {
  const { t } = useTranslations();
  const input = vehicle.details;
  const id = (field: string) => `vehicleTax-v${vehicle.number}-${field}`;
  const errors = calculation.ok ? {} : calculation.errors;
  const electric = input.fuel === "electric";
  const beforeCategoryB = input.year < 2007 || (input.year === 2007 && input.month < 7);

  return (
    // The padding sits on a wrapper: a fieldset's own padding falls between its legend and its fields.
    <div className="py-6 first:pt-0 last:pb-0">
      <fieldset className="space-y-5">
        <legend className={multiple ? "text-base font-semibold text-foreground" : "sr-only"}>{label}</legend>
        {multiple && (
          <div className="space-y-1.5">
            <label htmlFor={id("name")} className="block text-sm font-medium text-foreground">
              {t(k("vehicles.name"))}
            </label>
            <Input
              id={id("name")}
              type="text"
              value={vehicle.name}
              maxLength={NAME_MAX_LENGTH}
              placeholder={t(k("vehicles.label"), { n: String(vehicle.number) })}
              autoComplete="off"
              onChange={(event) => onName(event.currentTarget.value)}
            />
          </div>
        )}
        <div className="space-y-1.5">
          <label htmlFor={id("fuel")} className="block text-sm font-medium text-foreground">
            {t(k("fields.fuel"))}
          </label>
          <Select
            id={id("fuel")}
            value={input.fuel}
            onChange={(event) => onChange({ fuel: event.currentTarget.value as VehicleFuel })}
            aria-invalid={errors.fuel ? true : undefined}
          >
            {(["petrol", "diesel", "electric"] as const).map((fuel) => (
              <option key={fuel} value={fuel}>{t(k(`fuels.${fuel}`))}</option>
            ))}
          </Select>
          {errors.fuel && <FieldMessage tone="error" role="alert">{err(errors.fuel)}</FieldMessage>}
        </div>
        {electric ? (
          <p className="text-sm text-muted-foreground">{t(k("electricNote"))}</p>
        ) : (
          <EngineSizeField
            id={id("cc")}
            value={input.cc}
            onChange={(value) => onChange({ cc: value })}
            helpText={t(k("ccHelp"))}
            error={err(errors.cc, { max: String(VEHICLE_TAX_LIMITS.cc) })}
          />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <CalculatorInput
            id={id("year")}
            label={t(k("fields.year"))}
            value={input.year}
            onChange={(value) => onChange({ year: value })}
            min={VEHICLE_TAX_LIMITS.firstYear}
            kind="whole"
            max={VEHICLE_TAX_LIMITS.lastYear}
            error={err(errors.year, { min: String(VEHICLE_TAX_LIMITS.firstYear), max: String(VEHICLE_TAX_LIMITS.lastYear) })}
          />
          <div className="space-y-1.5">
            <label htmlFor={id("month")} className="block text-sm font-medium text-foreground">
              {t(k("fields.month"))}
            </label>
            <Select
              id={id("month")}
              value={input.month}
              onChange={(event) => onChange({ month: Number(event.currentTarget.value) })}
            >
              {MONTHS.map((month) => (
                <option key={month} value={month}>{monthName(month)}</option>
              ))}
            </Select>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">{t(k("registrationHelp"))}</p>
        {!electric && !beforeCategoryB && (
          <Co2Fields
            co2Id={id("co2")}
            standardId={id("standard")}
            co2={input.co2}
            standard={input.standard}
            onCo2={(value) => onChange({ co2: value })}
            onStandard={(standard) => onChange({ standard })}
            helpText={t(k("co2Help"))}
            error={err(errors.co2, { max: String(VEHICLE_TAX_LIMITS.co2) })}
          />
        )}
        {multiple && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-muted px-4 py-3">
            {calculation.ok ? (
              <p className="text-sm">
                <span className="text-muted-foreground">{t(k("result.annualTax"))}</span>{" "}
                <span className="font-mono font-semibold text-foreground">{money(calculation.result.annualTax)}</span>
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>
            )}
            <button
              type="button"
              onClick={onRemove}
              aria-label={t(k("vehicles.remove"), { name: label })}
              className="inline-flex h-10 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              {t(k("vehicles.removeShort"))}
            </button>
          </div>
        )}
      </fieldset>
    </div>
  );
}
