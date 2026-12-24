import { useEffect, useMemo, useRef, useState } from "react";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorResult from "./CalculatorResult";
import ResultSignupLink from "./ResultSignupLink";
import { ToggleGroup } from "@/components/ui/toggleGroup";
import {
  TRIP_CONSUMPTION_PRESETS,
  TRIP_COST_LIMITS,
  TRIP_ENERGIES,
  TOLL_CALCULATORS,
  computeTripCost,
  tripCostExample,
  tripDefaultPrice,
  tripEnergyUnit,
  type TripCostField,
  type TripCostInput,
  type TripCostResult,
  type TripEnergy,
} from "@/lib/calculators/fuelCost";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatNumber } from "@/lib/numberFormat";
import { formatLongDate } from "@/lib/calculators/retirementDateFormat";
import { formatShares } from "@/lib/calculators/tripCostFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";
import { toLocalizedPath } from "@/lib/routes";

const k = (key: string) => `tools.tripCost.${key}`;

const TRAVELLER_PRESETS = [1, 2, 3, 4, 5] as const;
const linkClass = "font-medium text-primary underline decoration-primary/40 underline-offset-4 hover:opacity-80";

export default function TripCostCalculatorComp({ locale }: { locale: Lang }) {
  return (
    <ReactTranslationsProvider locale={locale}>
      <TripCostCalculator />
    </ReactTranslationsProvider>
  );
}

function TripCostCalculator() {
  const { t, locale } = useTranslations();
  const [input, setInput] = useState<TripCostInput>(() => tripCostExample());
  const [priceEdited, setPriceEdited] = useState(false);
  const [edited, setEdited] = useState(false);
  const usageSent = useRef(false);

  const outcome = useMemo(() => computeTripCost(input), [input]);
  const result = outcome.ok ? outcome.result : null;
  const errors: Partial<Record<TripCostField, string>> = outcome.ok ? {} : outcome.errors;
  const unit = tripEnergyUnit(input.energy);
  const defaultPrice = tripDefaultPrice(input.energy);

  useEffect(() => {
    if (!edited || !result || usageSent.current) return;
    usageSent.current = true;
    // Metadata only: never the distance, the energy, the price, the tolls or the result.
    pushGtmEvent({ event: "tool_used", tool: "trip_cost", page_type: getPageType() });
  }, [edited, result]);

  const update = <K extends keyof TripCostInput>(field: K, value: TripCostInput[K]) => {
    setEdited(true);
    setInput((current) => ({ ...current, [field]: value }));
  };
  const changeEnergy = (energy: TripEnergy) => {
    const sameUnit = tripEnergyUnit(input.energy) === tripEnergyUnit(energy);
    // Litres and kWh never carry over; between fuels a typed price or consumption stays.
    const keepPrice = sameUnit && priceEdited;
    const keepConsumption = sameUnit && !TRIP_CONSUMPTION_PRESETS[input.energy].includes(input.consumption);
    setEdited(true);
    setPriceEdited(keepPrice);
    setInput((current) => ({
      ...current,
      energy,
      consumption: keepConsumption ? current.consumption : TRIP_CONSUMPTION_PRESETS[energy][1],
      price: keepPrice ? current.price : tripDefaultPrice(energy).price,
    }));
  };

  const euro = (value: number, decimals = 2) => formatMoney(locale, value, { decimals });
  const priceDecimals = unit === "kWh" ? 4 : 3;
  const maxLabel = (field: TripCostField) =>
    field === "distance"
      ? `${formatNumber(locale, TRIP_COST_LIMITS.distance)} km`
      : field === "consumption"
        ? `${formatNumber(locale, TRIP_COST_LIMITS.consumption)} ${unit}/100 km`
        : field === "price"
          ? `${euro(TRIP_COST_LIMITS.price)}/${unit}`
          : field === "tolls"
            ? euro(TRIP_COST_LIMITS.tolls, 0)
            : formatNumber(locale, TRIP_COST_LIMITS.travellers);
  const errorFor = (field: TripCostField) => {
    const error = errors[field];
    return error ? t(k(`errors.${error}`), { max: maxLabel(field) }) : undefined;
  };
  const priceDiffers = !Number.isFinite(input.price) || Math.abs(input.price - defaultPrice.price) > 0.00005;

  return (
    <CalculatorLayout>
      <div className="space-y-5 rounded-card border border-border bg-background p-6">
        <div className="space-y-2">
          <p id="trip-energy-label" className="text-sm font-medium text-foreground">{t(k("fields.energy"))}</p>
          <ToggleGroup
            ariaLabelledBy="trip-energy-label"
            value={input.energy}
            onChange={changeEnergy}
            options={TRIP_ENERGIES.map((energy) => ({ value: energy, label: t(k(`energies.${energy}`)) }))}
          />
        </div>
        <div className="space-y-2">
          <p id="trip-direction-label" className="text-sm font-medium text-foreground">{t(k("fields.direction"))}</p>
          <ToggleGroup
            ariaLabelledBy="trip-direction-label"
            value={input.returnTrip ? "return" : "oneWay"}
            onChange={(value) => update("returnTrip", value === "return")}
            options={[
              { value: "oneWay", label: t(k("fields.oneWay")) },
              { value: "return", label: t(k("fields.return")) },
            ]}
          />
        </div>
        <CalculatorInput
          id="trip-distance"
          label={t(k("fields.distance"))}
          value={input.distance}
          onChange={(value) => update("distance", value)}
          min={0}
          max={TRIP_COST_LIMITS.distance}
          kind="whole"
          step={10}
          suffix="km"
          error={errorFor("distance")}
        />
        <div className="space-y-2">
          <CalculatorInput
            id="trip-consumption"
            label={t(k("fields.consumption"))}
            value={input.consumption}
            onChange={(value) => update("consumption", value)}
            min={0}
            max={TRIP_COST_LIMITS.consumption}
            step={0.1}
            suffix={`${unit}/100 km`}
            error={errorFor("consumption")}
          />
          <ToggleGroup
            ariaLabel={t(k("fields.consumptionPresets"))}
            size="sm"
            mono
            value={input.consumption}
            onChange={(value) => update("consumption", value)}
            options={TRIP_CONSUMPTION_PRESETS[input.energy].map((value) => ({
              value,
              label: formatNumber(locale, value, Number.isInteger(value) ? 0 : 1),
            }))}
          />
        </div>
        <div className="space-y-2">
          <CalculatorInput
            id="trip-price"
            label={t(k(unit === "kWh" ? "fields.priceKwh" : "fields.priceLitre"))}
            value={input.price}
            onChange={(value) => {
              setPriceEdited(true);
              update("price", value);
            }}
            min={0}
            max={TRIP_COST_LIMITS.price}
            step={unit === "kWh" ? 0.001 : 0.01}
            suffix={`€/${unit}`}
            error={errorFor("price")}
          />
          {priceDiffers && (
            <button
              type="button"
              onClick={() => {
                setPriceEdited(false);
                update("price", defaultPrice.price);
              }}
              className={`text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${linkClass}`}
            >
              {t(k(`fields.resetPrice.${defaultPrice.source}`), { price: `${euro(defaultPrice.price, priceDecimals)}/${unit}` })}
            </button>
          )}
        </div>
        <div className="space-y-2">
          <CalculatorInput
            id="trip-tolls"
            label={t(k("fields.tolls"))}
            value={input.tolls}
            onChange={(value) => update("tolls", value)}
            min={0}
            max={TRIP_COST_LIMITS.tolls}
            kind="amount"
            step={0.05}
            suffix="€"
            error={errorFor("tolls")}
          />
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
            {TOLL_CALCULATORS.map((calculator) => (
              <a key={calculator.key} href={calculator.url} rel="noopener" className={linkClass}>
                {t(k(`tollCalculators.${calculator.key}`))}
              </a>
            ))}
          </p>
        </div>
        <div className="space-y-2">
          <CalculatorInput
            id="trip-travellers"
            label={t(k("fields.travellers"))}
            value={input.travellers}
            onChange={(value) => update("travellers", value)}
            min={1}
            max={TRIP_COST_LIMITS.travellers}
            step={1}
            error={errorFor("travellers")}
          />
          <ToggleGroup
            ariaLabel={t(k("fields.travellersPresets"))}
            size="sm"
            mono
            value={input.travellers}
            onChange={(value) => update("travellers", value)}
            options={TRAVELLER_PRESETS.map((value) => ({ value, label: formatNumber(locale, value) }))}
          />
        </div>
      </div>

      <div className="min-w-0 space-y-5 rounded-card border border-border bg-background p-6 lg:sticky lg:top-24">
        <div aria-live="polite" aria-atomic="true">
          {result ? (
            <TripResult result={result} input={input} euro={euro} />
          ) : (
            <p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {priceDiffers
            ? t(k("notes.ownPrice"))
            : t(k(`notes.price.${defaultPrice.source}`), { date: formatLongDate(locale, defaultPrice.date) })}
        </p>
        <p className="text-sm">
          <a href={toLocalizedPath("toolFuelPrices", locale)} className={linkClass}>
            {t(k("result.fuelPricesLink"))}
          </a>
        </p>
        {result && <ResultSignupLink topic="budget" />}
      </div>
    </CalculatorLayout>
  );
}

function TripResult({ result, input, euro }: {
  result: TripCostResult;
  input: TripCostInput;
  euro: (value: number, decimals?: number) => string;
}) {
  const { t, locale } = useTranslations();
  const unit = tripEnergyUnit(input.energy);
  const electric = input.energy === "electric";

  return (
    <CalculatorResult
      items={[
        { label: t(k("result.perPerson")), value: euro(result.perPerson), highlight: true, id: "trip-per-person" },
        ...(result.even ? [] : [{ label: t(k("result.split")), value: formatShares(locale, result.shares), id: "trip-split" }]),
        { label: t(k("result.total")), value: euro(result.total), id: "trip-total" },
        { label: t(k(electric ? "result.electricityCost" : "result.fuelCost")), value: euro(result.energyCost), id: "trip-energy-cost" },
        { label: t(k("result.tolls")), value: euro(result.tolls), id: "trip-tolls-total" },
        { label: t(k("result.distance")), value: `${formatNumber(locale, result.distance)} km`, id: "trip-distance-total" },
        {
          label: t(k(electric ? "result.electricityUsed" : "result.fuelUsed")),
          value: `${formatNumber(locale, result.energyUsed, 1)} ${unit}`,
          id: "trip-energy-used",
        },
      ]}
    />
  );
}
