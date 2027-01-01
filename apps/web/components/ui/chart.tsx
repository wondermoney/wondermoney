import { useLocale } from "next-intl";
import * as React from "react";
import * as RechartsPrimitive from "recharts";

import { Text } from "@/components/ui/Typography";
import { AMOUNT_MASK } from "@/lib/privacy/mask";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";
import { cn } from "@/lib/utils";

// Format: { THEME_NAME: CSS_SELECTOR }
const THEMES = { light: "", dark: ".dark" } as const;

const SAFE_CSS_IDENT = /^[a-zA-Z0-9_-]+$/;
const SAFE_HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const SAFE_VAR_COLOR = /^var\(--[a-zA-Z0-9_-]+\)$/;
const SAFE_NAMED_COLOR = /^[a-zA-Z]{3,20}$/;
const SAFE_COLOR_FUNC =
  /^(?:rgba?|hsla?|oklch|oklab|lch|lab)\(\s*(?:var\(--[a-zA-Z0-9_-]+\)|[0-9.%+-]+(?:deg|rad|grad|turn)?|none)(?:[\s,/]+(?:var\(--[a-zA-Z0-9_-]+\)|[0-9.%+-]+(?:deg|rad|grad|turn)?|none))*\s*\)$/i;
const SAFE_MIX_ARG =
  "(?:var\\(--[a-zA-Z0-9_-]+\\)|#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|[a-zA-Z]{3,20})(?:\\s+[0-9.]+%)?";
const SAFE_COLOR_MIX = new RegExp(
  `^color-mix\\(\\s*in\\s+[a-zA-Z-]+(?:\\s+(?:shorter|longer|increasing|decreasing)\\s+hue)?\\s*,\\s*${SAFE_MIX_ARG}\\s*,\\s*${SAFE_MIX_ARG}\\s*\\)$`,
  "i",
);

const MAX_COLOR_LENGTH = 128;

/**
 * Only allow syntactically safe CSS colour tokens/expressions (hex, `var(--...)`,
 * standard colour functions, `color-mix(...)`, or plain colour keywords). Any
 * HTML/CSS metacharacters (`<`, `>`, `;`, `{`, `}`, quotes, `url(...)`, etc.)
 * are rejected so untrusted data can never break out of a style block or inject CSS.
 */
function sanitizeChartColor(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_COLOR_LENGTH) return null;
  if (
    SAFE_HEX_COLOR.test(trimmed) ||
    SAFE_VAR_COLOR.test(trimmed) ||
    SAFE_NAMED_COLOR.test(trimmed) ||
    SAFE_COLOR_FUNC.test(trimmed) ||
    SAFE_COLOR_MIX.test(trimmed)
  ) {
    return trimmed;
  }
  return null;
}

export type ChartConfig = {
  [k in string]: {
    label?: React.ReactNode;
    icon?: React.ComponentType;
  } & (
    | { color?: string; theme?: never }
    | { color?: never; theme: Record<keyof typeof THEMES, string> }
  );
};

type ChartContextProps = {
  config: ChartConfig;
};

const ChartContext = React.createContext<ChartContextProps | null>(null);

function useChart() {
  const context = React.useContext(ChartContext);

  if (!context) {
    throw new Error("useChart must be used within a <ChartContainer />");
  }

  return context;
}

const ChartContainer = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<"div"> & {
    config: ChartConfig;
    children: React.ComponentProps<
      typeof RechartsPrimitive.ResponsiveContainer
    >["children"];
  }
>(({ id, className, children, config, style, ...props }, ref) => {
  const uniqueId = React.useId();
  const rawId = `chart-${id || uniqueId.replace(/:/g, "")}`;
  const chartId = SAFE_CSS_IDENT.test(rawId)
    ? rawId
    : `chart-${uniqueId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  // Apply non-theme-varying colours directly as inline CSS custom properties so
  // common charts never emit a <style> tag; only entries with distinct light/dark
  // colours fall back to the sanitized <ChartStyle> sheet.
  const { inlineColorVars, themedConfig } = React.useMemo(() => {
    const vars: Record<string, string> = {};
    const themed: ChartConfig = {};

    for (const [key, itemConfig] of Object.entries(config)) {
      if (!SAFE_CSS_IDENT.test(key)) continue;

      if (itemConfig.theme) {
        const light = sanitizeChartColor(itemConfig.theme.light);
        const dark = sanitizeChartColor(itemConfig.theme.dark);
        if (light && dark && light === dark) {
          vars[`--color-${key}`] = light;
        } else if (light || dark) {
          themed[key] = itemConfig;
        }
      } else {
        const color = sanitizeChartColor(itemConfig.color);
        if (color) {
          vars[`--color-${key}`] = color;
        }
      }
    }

    return { inlineColorVars: vars, themedConfig: themed };
  }, [config]);

  const mergedStyle = React.useMemo<React.CSSProperties | undefined>(
    () =>
      Object.keys(inlineColorVars).length > 0
        ? ({ ...inlineColorVars, ...style } as React.CSSProperties)
        : style,
    [inlineColorVars, style],
  );

  return (
    <ChartContext.Provider value={{ config }}>
      <div
        data-chart={chartId}
        ref={ref}
        style={mergedStyle}
        className={cn(
          "[&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-grid_line[stroke='#ccc']]:stroke-border/50 [&_.recharts-curve.recharts-tooltip-cursor]:stroke-border [&_.recharts-polar-grid_[stroke='#ccc']]:stroke-border [&_.recharts-radial-bar-background-sector]:fill-muted [&_.recharts-rectangle.recharts-tooltip-cursor]:fill-muted [&_.recharts-reference-line_[stroke='#ccc']]:stroke-border flex w-full justify-center text-xs [&_.recharts-dot[stroke='#fff']]:stroke-transparent [&_.recharts-layer]:outline-hidden [&_.recharts-sector]:outline-hidden [&_.recharts-sector[stroke='#fff']]:stroke-transparent [&_.recharts-surface]:outline-hidden",
          className,
        )}
        {...props}
      >
        <ChartStyle id={chartId} config={themedConfig} />
        <RechartsPrimitive.ResponsiveContainer>
          {children}
        </RechartsPrimitive.ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  );
});
ChartContainer.displayName = "Chart";

const ChartStyle = ({ id, config }: { id: string; config: ChartConfig }) => {
  if (!SAFE_CSS_IDENT.test(id)) {
    return null;
  }

  const rules = Object.entries(THEMES)
    .map(([theme, prefix]) => {
      const declarations = Object.entries(config)
        .map(([key, itemConfig]) => {
          if (!SAFE_CSS_IDENT.test(key)) {
            return null;
          }
          const rawColor =
            itemConfig.theme?.[theme as keyof typeof itemConfig.theme] ||
            itemConfig.color;
          const color = sanitizeChartColor(rawColor);
          return color ? `  --color-${key}: ${color};` : null;
        })
        .filter((line): line is string => line !== null);

      if (!declarations.length) {
        return null;
      }

      const selector = prefix
        ? `${prefix} [data-chart=${id}]`
        : `[data-chart=${id}]`;
      return `${selector} {\n${declarations.join("\n")}\n}`;
    })
    .filter((block): block is string => block !== null);

  if (!rules.length) {
    return null;
  }

  return <style>{rules.join("\n")}</style>;
};

const ChartTooltip = RechartsPrimitive.Tooltip;

const ChartTooltipContent = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<typeof RechartsPrimitive.Tooltip> &
    // Recharts 3 injects `payload` and `label` only into the rendered
    // content element (`TooltipContentProps`); they are not `<Tooltip>` props.
    Partial<
      Pick<RechartsPrimitive.TooltipContentProps, "payload" | "label">
    > &
    React.ComponentProps<"div"> & {
      hideLabel?: boolean;
      hideIndicator?: boolean;
      indicator?: "line" | "dot" | "dashed";
      nameKey?: string;
      labelKey?: string;
      valueFormatter?: (
        value: unknown,
        name: unknown,
        item: unknown,
        index: number,
        payload: unknown,
      ) => React.ReactNode;
    }
>(
  (
    {
      active,
      payload,
      className,
      indicator = "dot",
      hideLabel = false,
      hideIndicator = false,
      label,
      labelFormatter,
      labelClassName,
      formatter,
      valueFormatter,
      color,
      nameKey,
      labelKey,
    },
    ref,
  ) => {
    const { config } = useChart();
    // The un-formatted fallback below formats in the reader's locale; a bare
    // `toLocaleString()` would follow the runtime's instead.
    const locale = useLocale();
    const { hidden } = usePrivacyMode();

    const tooltipLabel = React.useMemo(() => {
      if (hideLabel || !payload?.length) {
        return null;
      }

      const [item] = payload;
      const key = `${labelKey || item.dataKey || item.name || "value"}`;
      const itemConfig = getPayloadConfigFromPayload(config, item, key);
      const value =
        !labelKey && typeof label === "string"
          ? config[label as keyof typeof config]?.label || label
          : itemConfig?.label;

      if (labelFormatter) {
        return (
          <div className={cn("font-medium", labelClassName)}>
            {labelFormatter(value, payload)}
          </div>
        );
      }

      if (!value) {
        return null;
      }

      return <div className={cn("font-medium", labelClassName)}>{value}</div>;
    }, [
      label,
      labelFormatter,
      payload,
      hideLabel,
      labelClassName,
      config,
      labelKey,
    ]);

    if (!active || !payload?.length) {
      return null;
    }

    const nestLabel = payload.length === 1 && indicator !== "dot";

    return (
      <div
        ref={ref}
        className={cn(
          "border-border bg-background grid min-w-[8rem] items-start gap-2 rounded-lg border px-3 py-2 text-xs shadow-lg",
          className,
        )}
      >
        {!nestLabel ? tooltipLabel : null}
        <div className="grid gap-2">
          {payload.map((item, index) => {
            // A series with no value at this point (the solid line ends where the
            // projection begins) is not a zero: leave it out of the tooltip.
            if (item.value === null || item.value === undefined) return null;
            const key = `${nameKey || item.name || item.dataKey || "value"}`;
            const itemConfig = getPayloadConfigFromPayload(config, item, key);
            const indicatorColor = color || item.payload.fill || item.color;

            return (
              <div
                key={`${String(item.dataKey ?? item.name)}-${index}`}
                className={cn(
                  "[&>svg]:text-muted-foreground flex w-full flex-wrap items-stretch gap-2 [&>svg]:h-2.5 [&>svg]:w-2.5",
                  indicator === "dot" && "items-center",
                )}
              >
                {formatter && item?.value !== undefined && item.name ? (
                  formatter(item.value, item.name, item, index, item.payload)
                ) : (
                  <>
                    {itemConfig?.icon ? (
                      <itemConfig.icon />
                    ) : (
                      !hideIndicator && (
                        <div
                          className={cn(
                            "shrink-0 rounded-[2px] border-(--color-border) bg-(--color-bg)",
                            {
                              "h-2.5 w-2.5": indicator === "dot",
                              "w-1": indicator === "line",
                              "w-0 border-[1.5px] border-dashed bg-transparent":
                                indicator === "dashed",
                              "my-0.5": nestLabel && indicator === "dashed",
                            },
                          )}
                          style={
                            {
                              "--color-bg": indicatorColor,
                              "--color-border": indicatorColor,
                            } as React.CSSProperties
                          }
                        />
                      )
                    )}
                    <div
                      className={cn(
                        "flex flex-1 justify-between leading-none",
                        nestLabel ? "items-end" : "items-center",
                      )}
                    >
                      <div className="grid gap-2">
                        {nestLabel ? tooltipLabel : null}
                        <span className="text-muted-foreground">
                          {itemConfig?.label || item.name}
                        </span>
                      </div>
                      {item.value !== undefined && item.value !== null && (
                        <span className="text-foreground font-mono font-medium tabular-nums">
                          {valueFormatter
                            ? valueFormatter(
                                item.value,
                                item.name,
                                item,
                                index,
                                item.payload,
                              )
                            : hidden
                              ? // No formatter says what this value is, so
                                // privacy mode assumes it is money.
                                AMOUNT_MASK
                              : typeof item.value === "number"
                              ? new Intl.NumberFormat(locale).format(item.value)
                              : Array.isArray(item.value)
                                ? item.value
                                    .map((value) =>
                                      typeof value === "number"
                                        ? new Intl.NumberFormat(locale).format(value)
                                        : value,
                                    )
                                    .join(", ")
                                : item.value}
                        </span>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  },
);
ChartTooltipContent.displayName = "ChartTooltip";

const ChartLegend = RechartsPrimitive.Legend;

const ChartLegendContent = React.forwardRef<
  HTMLDivElement,
  React.ComponentProps<"div"> &
    // Recharts 3 dropped `payload` from `<Legend>`'s props; it is injected
    // into the content element, typed by `DefaultLegendContentProps`.
    Pick<
      RechartsPrimitive.DefaultLegendContentProps,
      "payload" | "verticalAlign"
    > & {
      hideIcon?: boolean;
      nameKey?: string;
    }
>(
  (
    { className, hideIcon = false, payload, verticalAlign = "bottom", nameKey },
    ref,
  ) => {
    const { config } = useChart();

    if (!payload?.length) {
      return null;
    }

    return (
      <div
        ref={ref}
        className={cn(
          "flex flex-wrap items-center justify-center gap-3 px-2 text-xs",
          verticalAlign === "top" ? "pb-4" : "pt-4",
          className,
        )}
      >
        {payload.map((item, index) => {
          const key = `${nameKey || item.dataKey || "value"}`;
          const itemConfig = getPayloadConfigFromPayload(config, item, key);

          return (
            <div
              key={`${item.value ?? ""}-${index}`}
              className={cn(
                "[&>svg]:text-muted-foreground flex items-center gap-2 [&>svg]:h-3 [&>svg]:w-3",
              )}
            >
              {!hideIcon ? (
                itemConfig?.icon ? (
                  <itemConfig.icon />
                ) : (
                  <div
                    className="size-2 shrink-0 rounded-full"
                    style={{
                      backgroundColor: item.color,
                    }}
                  />
                )
              ) : null}
              <Text className="text-muted-foreground text-xs">
                {itemConfig?.label ?? item.value}
              </Text>
            </div>
          );
        })}
      </div>
    );
  },
);
ChartLegendContent.displayName = "ChartLegend";

// Helper to extract item config from a payload.
function getPayloadConfigFromPayload(
  config: ChartConfig,
  payload: unknown,
  key: string,
) {
  if (typeof payload !== "object" || payload === null) {
    return undefined;
  }

  const payloadPayload =
    "payload" in payload &&
    typeof payload.payload === "object" &&
    payload.payload !== null
      ? payload.payload
      : undefined;

  let configLabelKey: string = key;

  if (
    key in payload &&
    typeof payload[key as keyof typeof payload] === "string"
  ) {
    configLabelKey = payload[key as keyof typeof payload] as string;
  } else if (
    payloadPayload &&
    key in payloadPayload &&
    typeof payloadPayload[key as keyof typeof payloadPayload] === "string"
  ) {
    configLabelKey = payloadPayload[
      key as keyof typeof payloadPayload
    ] as string;
  }

  return configLabelKey in config
    ? config[configLabelKey]
    : config[key as keyof typeof config];
}

export {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartStyle,
  ChartTooltip,
  ChartTooltipContent,
};
