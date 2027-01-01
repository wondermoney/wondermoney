"use client";

import { useTranslations } from "next-intl";
import type { ReactNode, Ref } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Control, Controller, useForm, useWatch } from "react-hook-form";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/Alert";
import { Button } from "@/components/ui/button";
import { ComboBoxForm } from "@/components/ui/combobox";
import DatePicker from "@/components/ui/DatePicker";
import {
  PORTFOLIO_IMPORT_SUPPORTED_CURRENCIES,
  type PortfolioColumnMapping,
  type PortfolioColumnMappingTransformations,
  type PortfolioCsvLayout,
  type PortfolioImportColumnMappingDerivedValues,
  type PortfolioImportColumnMappingFixedValues,
  type PortfolioImportSupportedCurrencyCode,
  type PortfolioImportType,
} from "@/lib/api/portfolio/importSessionTypes";
import { calendarDay, dayString } from "@/lib/manual-assets/asset-view";
import {
  getPortfolioImportColumnFieldsNeedingAttention,
  keepPickedPortfolioImportColumns,
  normalizePortfolioImportColumnValue,
  parsePortfolioImportColumnSourceToken,
  PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE,
  PORTFOLIO_IMPORT_COLUMN_SOURCE_TOKENS,
  PORTFOLIO_IMPORT_DIRECTION_LABELS,
  PORTFOLIO_IMPORT_STANDALONE_OPTIONAL_COLUMN_FIELDS,
  type PortfolioImportColumnMappingValidationIssue,
  validatePortfolioImportColumnMapping,
} from "@/lib/portfolio/import-session-column-mapping";

import { PortfolioImportMissingFields } from "./PortfolioImportStepRecoveryAlert";

type MappingField = keyof PortfolioColumnMapping;
type FieldKind = "csv" | "currency" | "transactionType";

interface PortfolioImportColumnMappingStepProps {
  availableColumns: string[];
  /** Positions files: the as-of day a previous mapping used. Defaults to today. */
  initialAsOfDate?: string;
  /** What the file holds; a positions file maps holdings instead of trades. */
  importType?: PortfolioImportType;
  initialMapping?: Partial<PortfolioColumnMapping>;
  initialFixedValues?: PortfolioImportColumnMappingFixedValues;
  initialDerivedValues?: PortfolioImportColumnMappingDerivedValues;
  initialLayout?: PortfolioCsvLayout;
  initialTransformations?: PortfolioColumnMappingTransformations;
  isSubmitting: boolean;
  hasWarning: boolean;
  /** Why AI did not match the columns, in place of the general warning. */
  matchNotice?: ReactNode;
  matchAction?: ReactNode;
  onChooseAnotherFile?: () => void;
  /**
   * The notice of a mapping that was not saved. It names what the pickers still miss, and `submit`
   * saves what they hold by then. `onSubmit` resolves once the notice can take the focus.
   */
  recovery?: (notice: {
    missingMessageKeys: string[];
    ref: Ref<HTMLDivElement>;
    submit: () => void;
  }) => ReactNode;
  onSubmit: (input: {
    asOfDate?: string;
    columnMapping: PortfolioColumnMapping;
    derivedValues?: PortfolioImportColumnMappingDerivedValues;
    fixedValues?: PortfolioImportColumnMappingFixedValues;
    layout?: PortfolioCsvLayout;
    transformations?: PortfolioColumnMappingTransformations;
  }) => void | Promise<void>;
}

interface MappingFieldConfig {
  fieldKey: MappingField;
  kind: FieldKind;
  labelKey: string;
  required: boolean;
}

interface PortfolioImportColumnMappingFormValues {
  columnMapping: Record<MappingField, string>;
}


const MAPPING_FIELDS: MappingFieldConfig[] = [
  {
    fieldKey: "transactionDate",
    kind: "csv",
    labelKey: "portfolio-import-column-transaction-date",
    required: true,
  },
  {
    fieldKey: "quantity",
    kind: "csv",
    labelKey: "portfolio-import-column-quantity",
    required: true,
  },
  {
    fieldKey: "currency",
    kind: "currency",
    labelKey: "portfolio-import-column-currency",
    required: true,
  },
  {
    fieldKey: "transactionType",
    kind: "transactionType",
    labelKey: "portfolio-import-column-transaction-type",
    required: true,
  },
  {
    fieldKey: "unitPrice",
    kind: "csv",
    labelKey: "portfolio-import-column-unit-price",
    required: false,
  },
  {
    fieldKey: "totalAmount",
    kind: "csv",
    labelKey: "portfolio-import-column-total-amount",
    required: false,
  },
  {
    fieldKey: "isin",
    kind: "csv",
    labelKey: "portfolio-import-column-isin",
    required: false,
  },
  {
    fieldKey: "ticker",
    kind: "csv",
    labelKey: "portfolio-import-column-ticker",
    required: false,
  },
  {
    fieldKey: "assetName",
    kind: "csv",
    labelKey: "portfolio-import-column-asset-name",
    required: false,
  },
  {
    fieldKey: "brokerExchange",
    kind: "csv",
    labelKey: "portfolio-import-column-broker-exchange",
    required: false,
  },
  {
    fieldKey: "feeAmount",
    kind: "csv",
    labelKey: "portfolio-import-column-fee-amount",
    required: false,
  },
  {
    fieldKey: "externalTransactionId",
    kind: "csv",
    labelKey: "portfolio-import-column-external-transaction-id",
    required: false,
  },
];

/**
 * A positions file maps holdings: quantity, a cost (average unit cost or total cost), currency,
 * the asset, and an optional acquisition date. Every row is an opening buy, so there is no type.
 */
const POSITION_MAPPING_FIELDS: MappingFieldConfig[] = [
  {
    fieldKey: "quantity",
    kind: "csv",
    labelKey: "portfolio-import-column-quantity",
    required: true,
  },
  {
    fieldKey: "currency",
    kind: "currency",
    labelKey: "portfolio-import-column-currency",
    required: true,
  },
  {
    fieldKey: "unitPrice",
    kind: "csv",
    labelKey: "portfolio-import-column-average-cost",
    required: false,
  },
  {
    fieldKey: "totalAmount",
    kind: "csv",
    labelKey: "portfolio-import-column-total-cost",
    required: false,
  },
  {
    fieldKey: "isin",
    kind: "csv",
    labelKey: "portfolio-import-column-isin",
    required: false,
  },
  {
    fieldKey: "ticker",
    kind: "csv",
    labelKey: "portfolio-import-column-ticker",
    required: false,
  },
  {
    fieldKey: "assetName",
    kind: "csv",
    labelKey: "portfolio-import-column-asset-name",
    required: false,
  },
  {
    fieldKey: "transactionDate",
    kind: "csv",
    labelKey: "portfolio-import-column-acquisition-date",
    required: false,
  },
];

function buildDefaultColumnMapping(
  initialMapping?: Partial<PortfolioColumnMapping>,
  initialFixedValues?: PortfolioImportColumnMappingFixedValues,
  initialDerivedValues?: PortfolioImportColumnMappingDerivedValues,
): Record<MappingField, string> {
  return {
    assetName: initialMapping?.assetName ?? PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE,
    brokerExchange:
      initialMapping?.brokerExchange ?? PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE,
    currency:
      initialFixedValues?.currency
        ? PORTFOLIO_IMPORT_COLUMN_SOURCE_TOKENS.fixedCurrency(initialFixedValues.currency)
        : initialMapping?.currency ?? PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE,
    externalTransactionId:
      initialMapping?.externalTransactionId ?? PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE,
    feeAmount: initialMapping?.feeAmount ?? PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE,
    isin: initialMapping?.isin ?? PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE,
    quantity: initialMapping?.quantity ?? PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE,
    ticker: initialMapping?.ticker ?? PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE,
    totalAmount:
      initialMapping?.totalAmount ?? PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE,
    transactionDate:
      initialMapping?.transactionDate ?? PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE,
    transactionType:
      initialDerivedValues?.transactionType
        ? PORTFOLIO_IMPORT_COLUMN_SOURCE_TOKENS.derivedTransactionType(
            initialDerivedValues.transactionType,
          )
        : initialFixedValues?.transactionType
          ? PORTFOLIO_IMPORT_COLUMN_SOURCE_TOKENS.fixedTransactionType(
              initialFixedValues.transactionType,
            )
          : initialMapping?.transactionType ?? PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE,
    unitPrice: initialMapping?.unitPrice ?? PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE,
  };
}

function buildColumnOptions(columns: string[]) {
  const seen = new Set<string>();

  return columns.flatMap((column) => {
    const value = normalizePortfolioImportColumnValue(column);
    if (!value || seen.has(value)) return [];
    seen.add(value);
    return [{ label: value, value, keywords: [value] }];
  });
}

function buildCurrencyOptions(t: ReturnType<typeof useTranslations>) {
  return PORTFOLIO_IMPORT_SUPPORTED_CURRENCIES.map((currency) => ({
    label: t("portfolio-import-column-use-fixed-currency", { currency }),
    value: PORTFOLIO_IMPORT_COLUMN_SOURCE_TOKENS.fixedCurrency(currency),
    keywords: [currency, t("portfolio-import-column-use-fixed-currency", { currency })],
  }));
}

function buildTransactionTypeOptions(t: ReturnType<typeof useTranslations>) {
  const { derivedTransactionType, fixedTransactionType } = PORTFOLIO_IMPORT_COLUMN_SOURCE_TOKENS;
  return (["quantitySign", "totalAmountSign", "BUY", "SELL"] as const).map((direction) => {
    const label = t(PORTFOLIO_IMPORT_DIRECTION_LABELS[direction]);
    return {
      label,
      value:
        direction === "BUY" || direction === "SELL"
          ? fixedTransactionType(direction)
          : derivedTransactionType(direction),
      keywords: [direction, label],
    };
  });
}

function buildFieldOptions(input: {
  availableColumns: string[];
  fieldConfig: MappingFieldConfig;
  t: ReturnType<typeof useTranslations>;
}) {
  const base = [
    {
      label: input.t("portfolio-import-column-not-mapped"),
      value: PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE,
      keywords: [input.t("portfolio-import-column-not-mapped")],
    },
  ];

  if (input.fieldConfig.kind === "currency") {
    return [...base, ...buildCurrencyOptions(input.t), ...buildColumnOptions(input.availableColumns)];
  }

  if (input.fieldConfig.kind === "transactionType") {
    return [
      ...base,
      ...buildTransactionTypeOptions(input.t),
      ...buildColumnOptions(input.availableColumns),
    ];
  }

  return [...base, ...buildColumnOptions(input.availableColumns)];
}

function snapColumnValue(
  value: string | undefined,
  columnsByNormalizedValue: Map<string, string>,
) {
  const normalized = normalizePortfolioImportColumnValue(value ?? "");
  if (!normalized || normalized === PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE) {
    return PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE;
  }

  const sourceToken = parsePortfolioImportColumnSourceToken(normalized);
  if (sourceToken) return normalized;

  return columnsByNormalizedValue.get(normalized) ?? normalized;
}

function isMappedValue(value: string | undefined) {
  return Boolean(value && value !== PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE);
}

function splitColumnMappingSources(values: Record<MappingField, string>) {
  const columnMapping: PortfolioColumnMapping = {};
  const fixedValues: PortfolioImportColumnMappingFixedValues = {};
  const derivedValues: PortfolioImportColumnMappingDerivedValues = {};

  for (const [fieldKey, rawValue] of Object.entries(values) as [
    MappingField,
    string,
  ][]) {
    const sourceToken = parsePortfolioImportColumnSourceToken(rawValue);

    if (!rawValue || rawValue === PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE) continue;

    if (fieldKey === "currency") {
      if (sourceToken?.kind === "fixedCurrency") {
        fixedValues.currency = sourceToken.currency as PortfolioImportSupportedCurrencyCode;
        continue;
      }
      columnMapping.currency = rawValue;
      continue;
    }

    if (fieldKey === "transactionType") {
      if (sourceToken?.kind === "fixedTransactionType") {
        fixedValues.transactionType = sourceToken.transactionType as "BUY" | "SELL";
        continue;
      }

      if (sourceToken?.kind === "derivedTransactionType") {
        derivedValues.transactionType = sourceToken.strategy as "quantitySign" | "totalAmountSign";
        continue;
      }

      columnMapping.transactionType = rawValue;
      continue;
    }

    columnMapping[fieldKey] = rawValue;
  }

  return { columnMapping, fixedValues, derivedValues };
}

function isMissingValue(fieldConfig: MappingFieldConfig, value: string | undefined) {
  return !isMappedValue(value);
}

function MappingFieldRow({
  availableColumns,
  control,
  disabled,
  fieldConfig,
  needsAttention,
  onPick,
}: {
  availableColumns: string[];
  control: Control<PortfolioImportColumnMappingFormValues>;
  disabled: boolean;
  fieldConfig: MappingFieldConfig;
  needsAttention: boolean;
  onPick: (fieldKey: MappingField) => void;
}) {
  const t = useTranslations();
  const options = useMemo(
    () => buildFieldOptions({ availableColumns, fieldConfig, t }),
    [availableColumns, fieldConfig, t],
  );

  return (
    <Controller
      control={control}
      name={`columnMapping.${fieldConfig.fieldKey}` as const}
      render={({ field }) => {
        const missing = isMissingValue(fieldConfig, field.value);
        const missingAttentionField = missing && needsAttention;
        const tone = missingAttentionField
          ? fieldConfig.required
            ? "bg-destructive/5"
            : "bg-warning/5"
          : undefined;
        const triggerTone = missingAttentionField
          ? fieldConfig.required
            ? "border-destructive/30 bg-destructive/5 text-foreground"
            : "border-warning/30 bg-warning/5 text-foreground"
          : undefined;

        return (
          <div
            role="group"
            aria-label={t(fieldConfig.labelKey)}
            className={[
              "grid gap-2 rounded-md px-2 py-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-center sm:gap-3",
              tone,
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <ComboBoxForm
              ref={field.ref}
              field={field}
              options={options}
              placeholder={t("portfolio-import-column-not-mapped")}
              searchPlaceholder={t("portfolio-import-column-search-placeholder")}
              disabled={disabled}
              triggerClassName={[
                "h-11 w-full min-w-0 lg:h-10",
                triggerTone,
                missingAttentionField ? "font-medium" : undefined,
              ]
                .filter(Boolean)
                .join(" ")}
              onSelect={(option) => {
                field.onChange(
                  option?.value ?? PORTFOLIO_IMPORT_COLUMN_NOT_MAPPED_VALUE,
                );
                onPick(fieldConfig.fieldKey);
              }}
            />

            <div
              aria-hidden="true"
              className="hidden justify-center text-muted-foreground text-xs font-medium sm:flex"
            >
              →
            </div>

            <div className="min-w-0 max-sm:order-first">
              <div className="text-foreground text-sm font-medium leading-5">
                {t(fieldConfig.labelKey)}
              </div>
              <div className="text-muted-foreground text-xs">
                {fieldConfig.required
                  ? t("portfolio-import-column-required")
                  : t("portfolio-import-column-optional")}
              </div>
            </div>
          </div>
        );
      }}
    />
  );
}

export function PortfolioImportColumnMappingStep({
  availableColumns,
  importType = "trades",
  initialAsOfDate,
  initialMapping,
  initialFixedValues,
  initialDerivedValues,
  initialLayout,
  initialTransformations,
  isSubmitting,
  hasWarning,
  matchNotice,
  matchAction,
  onChooseAnotherFile,
  recovery,
  onSubmit,
}: PortfolioImportColumnMappingStepProps) {
  const t = useTranslations();
  const positions = importType === "positions";
  const mappingFields = positions ? POSITION_MAPPING_FIELDS : MAPPING_FIELDS;
  const [validationMessageKeys, setValidationMessageKeys] = useState<
    PortfolioImportColumnMappingValidationIssue["messageKey"][]
  >([]);
  // Fields picked in the visible list: they stay there, so the control in use does not go away.
  const [pickedInView, setPickedInView] = useState<ReadonlySet<MappingField>>(new Set<MappingField>());
  // Where the focus goes next: a field, or what an unsaved mapping leaves to fix.
  const [focusRequest, setFocusRequest] = useState<{ field?: MappingField }>();
  const handledFocusRef = useRef<typeof focusRequest>(undefined);
  const [notice, setNotice] = useState<HTMLDivElement | null>(null);
  const [asOfDate, setAsOfDate] = useState<string>(
    () => initialAsOfDate ?? dayString(new Date()),
  );

  const availableColumnsByNormalizedValue = useMemo(
    () =>
      new Map(
        availableColumns.map((column) => {
          const normalized = normalizePortfolioImportColumnValue(column);
          return [normalized, normalized] as const;
        }),
      ),
    [availableColumns],
  );

  const defaultValues = useMemo(
    () => ({
      columnMapping: buildDefaultColumnMapping(
        initialMapping,
        initialFixedValues,
        initialDerivedValues,
      ),
    }),
    [initialDerivedValues, initialFixedValues, initialMapping],
  );

  const form = useForm<PortfolioImportColumnMappingFormValues>({ defaultValues });
  const hasEmptyOptions = availableColumns.length === 0;
  const watchedColumnMapping = useWatch({
    control: form.control,
    name: "columnMapping",
  });

  const splitWatchedValues = useMemo(
    () => splitColumnMappingSources(watchedColumnMapping),
    [watchedColumnMapping],
  );

  const fieldsNeedingAttention = useMemo(
    () =>
      getPortfolioImportColumnFieldsNeedingAttention({
        columnMapping: splitWatchedValues.columnMapping,
        fieldKeys: mappingFields.map((field) => field.fieldKey),
        fixedValues: splitWatchedValues.fixedValues,
        derivedValues: splitWatchedValues.derivedValues,
        importType,
        transformations: initialTransformations,
      }),
    [importType, initialTransformations, mappingFields, splitWatchedValues],
  );

  // A value the mapping starts with that is in no column of the file, such as a currency remembered
  // from an earlier one, stays in view: the folded list would hide it.
  const isInView = ({ fieldKey }: MappingFieldConfig) =>
    fieldsNeedingAttention.has(fieldKey) ||
    pickedInView.has(fieldKey) ||
    Boolean(parsePortfolioImportColumnSourceToken(defaultValues.columnMapping[fieldKey]));
  const fieldsInView = mappingFields.filter(isInView);
  const foldedFields = mappingFields.filter((field) => !isInView(field));

  const missingMessageKeys = validatePortfolioImportColumnMapping({
    asOfDate: positions ? asOfDate : undefined,
    columnMapping: splitWatchedValues.columnMapping,
    fixedValues: splitWatchedValues.fixedValues,
    derivedValues: splitWatchedValues.derivedValues,
    importType,
    transformations: initialTransformations,
  }).missingIssues.map((issue) => issue.messageKey);
  const firstMissingField = mappingFields.find(
    ({ fieldKey }) =>
      fieldsNeedingAttention.has(fieldKey) &&
      !PORTFOLIO_IMPORT_STANDALONE_OPTIONAL_COLUMN_FIELDS.includes(fieldKey),
  )?.fieldKey;

  const startedFromRef = useRef(defaultValues);

  // Once the controls can be used again. The browser scrolls to what takes the focus, at once and
  // without an animation. This comes before the reset below: with a new preview it waits for the
  // render that shows what the reset filled in.
  useEffect(() => {
    if (!focusRequest || handledFocusRef.current === focusRequest) return;
    if (isSubmitting || startedFromRef.current !== defaultValues) return;
    // Without a notice there is nothing to fix.
    if (!focusRequest.field && !notice) return;
    handledFocusRef.current = focusRequest;
    const field = focusRequest.field ?? firstMissingField;
    if (field) form.setFocus(`columnMapping.${field}`);
    else notice?.focus();
  }, [defaultValues, firstMissingField, focusRequest, form, isSubmitting, notice, watchedColumnMapping]);

  // A suggestion can arrive while the person is picking columns: it fills in the rest.
  useEffect(() => {
    form.reset({
      columnMapping: keepPickedPortfolioImportColumns(
        startedFromRef.current.columnMapping,
        form.getValues("columnMapping"),
        defaultValues.columnMapping,
      ),
    });
    startedFromRef.current = defaultValues;
  }, [defaultValues, form]);

  const handleSubmit = form.handleSubmit(async (values) => {
    const normalizedColumnMapping = Object.fromEntries(
      Object.entries(values.columnMapping).map(([key, value]) => [
        key,
        snapColumnValue(value, availableColumnsByNormalizedValue),
      ]),
    ) as Record<MappingField, string>;

    const positionFieldKeys = new Set(
      POSITION_MAPPING_FIELDS.map((field) => field.fieldKey),
    );
    // A positions file keeps only the fields it maps, so a stale trade-only mapping never reaches the API.
    const splitValues = splitColumnMappingSources(
      positions
        ? (Object.fromEntries(
            Object.entries(normalizedColumnMapping).filter(([key]) =>
              positionFieldKeys.has(key as MappingField),
            ),
          ) as Record<MappingField, string>)
        : normalizedColumnMapping,
    );

    const validation = validatePortfolioImportColumnMapping({
      asOfDate: positions ? asOfDate : undefined,
      columnMapping: splitValues.columnMapping,
      fixedValues: splitValues.fixedValues,
      derivedValues: splitValues.derivedValues,
      importType,
      transformations: initialTransformations,
    });

    if (!validation.isValid) {
      setValidationMessageKeys(
        validation.missingIssues.map((issue) => issue.messageKey),
      );
      setFocusRequest({});
      return;
    }

    setValidationMessageKeys([]);

    await onSubmit({
      ...(positions && asOfDate ? { asOfDate } : {}),
      columnMapping: splitValues.columnMapping,
      fixedValues:
        Object.keys(splitValues.fixedValues).length > 0
          ? splitValues.fixedValues
          : undefined,
      derivedValues:
        Object.keys(splitValues.derivedValues).length > 0
          ? splitValues.derivedValues
          : undefined,
      layout: initialLayout,
      transformations: initialTransformations,
    });
    // A saved mapping has left this step by now.
    setFocusRequest({});
  });

  return (
    <section className="flex flex-col gap-3">
      {recovery?.({
        missingMessageKeys: isSubmitting ? [] : missingMessageKeys,
        ref: setNotice,
        submit: () => void handleSubmit(),
      })}

      <div className="space-y-1">
        <h3
          data-portfolio-import-step-heading="true"
          className="text-foreground text-base font-semibold tracking-tight"
        >
          {t("portfolio-import-column-mapping-title")}
        </h3>
        <p className="text-muted-foreground max-w-2xl text-sm leading-6">
          {t(
            positions
              ? "portfolio-import-positions-mapping-description"
              : "portfolio-import-column-mapping-description",
          )}
        </p>
      </div>

      {positions ? (
        <div className="flex flex-col gap-2 rounded-md border px-3 py-3">
          <div className="text-foreground text-sm font-medium leading-5">
            {t("portfolio-import-positions-as-of-label")}
          </div>
          <p className="text-muted-foreground text-xs leading-5">
            {t("portfolio-import-positions-as-of-hint")}
          </p>
          <div>
            <DatePicker
              disabled={{ after: new Date() }}
              value={asOfDate ? calendarDay(asOfDate) : undefined}
              onSelect={(date) => setAsOfDate(dayString(date))}
              placeholder={t("portfolio-import-positions-as-of-label")}
            />
          </div>
        </div>
      ) : null}

      {matchNotice}

      {hasWarning && !matchNotice ? (
        <Alert>
          <AlertTitle>{t("portfolio-import-column-warning-title")}</AlertTitle>
          <AlertDescription className="text-sm leading-6">
            {t("portfolio-import-column-warning-description")}
          </AlertDescription>
        </Alert>
      ) : null}

      {matchAction}

      {validationMessageKeys.length > 0 && !recovery ? (
        <Alert ref={setNotice} className="-outline-offset-2" tabIndex={-1} variant="destructive">
          <AlertTitle>{t("portfolio-import-column-validation-title")}</AlertTitle>
          <AlertDescription>
            <PortfolioImportMissingFields messageKeys={validationMessageKeys} />
          </AlertDescription>
        </Alert>
      ) : null}

      {hasEmptyOptions ? (
        <Alert>
          <AlertTitle>{t("portfolio-import-column-empty-title")}</AlertTitle>
          <AlertDescription>
            {t("portfolio-import-column-empty-description")}
          </AlertDescription>
        </Alert>
      ) : null}

      {fieldsNeedingAttention.size === 0 ? (
        <p className="text-muted-foreground text-sm leading-6">
          {t("portfolio-import-column-all-matched")}
        </p>
      ) : null}

      {fieldsInView.length > 0 ? (
        <div>
          <div className="hidden grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-2 border-b sm:grid pb-2 text-xs font-medium text-muted-foreground">
            <div>{t("portfolio-import-column-source")}</div>
            <div aria-hidden="true" className="text-center">→</div>
            <div>{t("portfolio-import-column-target")}</div>
          </div>

          <div className="divide-y divide-border/60">
            {fieldsInView.map((fieldConfig) => (
              <MappingFieldRow
                key={fieldConfig.fieldKey}
                availableColumns={Array.from(
                  availableColumnsByNormalizedValue.values(),
                )}
                control={form.control}
                disabled={isSubmitting}
                fieldConfig={fieldConfig}
                needsAttention={fieldsNeedingAttention.has(fieldConfig.fieldKey)}
                onPick={(fieldKey) => setPickedInView((picked) => new Set(picked).add(fieldKey))}
              />
            ))}
          </div>
        </div>
      ) : null}

      {foldedFields.length > 0 ? (
        <Accordion type="single" collapsible className="w-full">
          <AccordionItem value="matched-fields" className="border-t pt-1">
            <AccordionTrigger className="min-h-11 py-2 text-sm font-medium hover:no-underline">
              <span>
                {t.rich("portfolio-import-column-more-fields", {
                  count: foldedFields.length,
                  number: (chunks) => (
                    <span className="font-mono tabular-nums">{chunks}</span>
                  ),
                })}
              </span>
            </AccordionTrigger>
            <AccordionContent>
              <div className="divide-y divide-border/60">
                {foldedFields.map((fieldConfig) => (
                  <MappingFieldRow
                    key={fieldConfig.fieldKey}
                    availableColumns={Array.from(
                      availableColumnsByNormalizedValue.values(),
                    )}
                    control={form.control}
                    disabled={isSubmitting}
                    fieldConfig={fieldConfig}
                    needsAttention={false}
                    // Left empty, a field moves to the visible list.
                    onPick={(field) => setFocusRequest({ field })}
                  />
                ))}
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      ) : null}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onChooseAnotherFile && (
          <Button type="button" variant="ghost" onClick={onChooseAnotherFile} disabled={isSubmitting}>
            {t("portfolio-import-confirm-choose-another-file")}
          </Button>
        )}
        <Button
          type="button"
          onClick={handleSubmit}
          loading={isSubmitting}
          disabled={isSubmitting || hasEmptyOptions}
        >
          {t("portfolio-import-column-mapping-save")}
        </Button>
      </div>
    </section>
  );
}
