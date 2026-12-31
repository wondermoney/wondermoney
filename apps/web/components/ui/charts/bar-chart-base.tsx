"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
  type BarShapeProps,
  CartesianGrid,
  Rectangle,
  XAxis,
  YAxis,
} from "recharts";

import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { AMOUNT_MASK } from "@/lib/privacy/mask";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";
import { cn } from "@/lib/utils";

import {
  chartAxisProps,
  chartGridProps,
  chartXAxisProps,
  estimateYAxisWidth,
  truncateAxisLabel,
} from "./chart-axis";

/** Chars-per-px estimate used to size a category-axis ellipsis backstop; see
 * `estimateYAxisWidth`'s own comment for where the 7.2 figure comes from. */
const CATEGORY_AXIS_CHAR_WIDTH = 7.2;
/** Cap for a category (text-label) Y-axis — wide enough for most category
 * names without eating too much of the plot area; anything longer is
 * ellipsized via `truncateAxisLabel` rather than left to clip raw. */
const CATEGORY_AXIS_MAX_WIDTH = 160;

type Props<TData extends object = object> = {
  data: TData[];
  xKey: string;
  keys: string[];
  config: ChartConfig;
  className?: string;
  xMinTickGap?: number;
  xFormatter?: (value: unknown) => string;
  yFormatter?: (value: number) => string;
  tooltipFormatter?: React.ComponentProps<
    typeof ChartTooltipContent
  >["formatter"];
  tooltipValueFormatter?: React.ComponentProps<
    typeof ChartTooltipContent
  >["valueFormatter"];
  showLegend?: boolean;
  getBarColor?: (row: TData, key: string) => string | undefined;
  barSize?: number;
  radius?: number;
  yDomain?: [number | string, number | string];
  /** Explicit value-axis ticks. Overrides `yDomain`, which is then derived
   * from the first and last tick so the axis ends on a round number. */
  yTicks?: number[];
  /** Width reserved for Y-axis tick labels. Recharts' 60px default clips
   * formatted currency labels (e.g. "US$340.00" renders as "S$340.00"). */
  yAxisWidth?: number;
  /** Custom category tick, e.g. the category icon and its localized name. */
  categoryTick?: React.ComponentProps<typeof YAxis>["tick"];
  /** Recharts bar layout. `vertical` renders horizontal bars (category on Y). */
  layout?: "horizontal" | "vertical";
  /** Stack the series on top of each other (principal + interest = payment). */
  stacked?: boolean;
  /** Disable Recharts entrance animations for users who prefer reduced motion. */
  isAnimationActive?: boolean;
};

const maskTick = () => AMOUNT_MASK;

export function BarChartBase<TData extends object = object>({
  data,
  xKey,
  keys,
  config,
  className,
  xFormatter,
  xMinTickGap = chartXAxisProps.minTickGap,
  yFormatter: yFormatterProp,
  tooltipFormatter,
  tooltipValueFormatter,
  showLegend = keys.length > 1,
  getBarColor,
  barSize = 16,
  radius = 4,
  yDomain,
  yTicks,
  yAxisWidth,
  categoryTick,
  layout = "horizontal",
  stacked = false,
  isAnimationActive = true,
}: Props<TData>) {
  // A value axis with no formatter of its own is assumed to be money while
  // privacy mode is on: the chart keeps its shape, the ticks lose their figures.
  const { hidden } = usePrivacyMode();
  const yFormatter = yFormatterProp ?? (hidden ? maskTick : undefined);
  const getColorKey = (key: string) => `__${key}Fill`;
  const chartData = React.useMemo(() => {
    if (!getBarColor) return data;

    return data.map((row) => ({
      ...row,
      ...Object.fromEntries(
        keys.map((key) => [
          getColorKey(key),
          getBarColor(row, key) ?? `var(--color-${key})`,
        ]),
      ),
    }));
  }, [data, getBarColor, keys]);

  const isVertical = layout === "vertical";
  const valueTickProps = yTicks?.length
    ? {
        ticks: yTicks,
        domain: [yTicks[0], yTicks[yTicks.length - 1]] as [number, number],
      }
    : { domain: yDomain };
  // `isVertical` puts categories on the Y-axis (horizontal bars) — a flat
  // 76px gutter sized for short currency ticks lets long category names (e.g.
  // "Cafe, Restaurants & Bars") overflow the SVG's default clip box and lose
  // their leading characters ("Uncategorized" → "ncategorized"). Size the gutter from the labels actually being drawn instead,
  // with a wider cap than the currency case since these are free-text names.
  const categoryAxisLabels = isVertical
    ? chartData.map(
        (row) =>
          xFormatter?.((row as Record<string, unknown>)[xKey]) ??
          String((row as Record<string, unknown>)[xKey]),
      )
    : undefined;
  const resolvedYAxisWidth =
    yAxisWidth ??
    (isVertical
      ? estimateYAxisWidth(categoryAxisLabels, 76, CATEGORY_AXIS_MAX_WIDTH)
      : yTicks?.length
        ? estimateYAxisWidth(
            yTicks.map((tick) => yFormatter?.(tick) ?? String(tick)),
          )
        : "auto");
  // Even the widened cap can't fit every outlier — ellipsize anything that
  // still wouldn't clear it rather than let Recharts draw the full string and
  // have the SVG clip it raw.
  const categoryAxisMaxChars =
    resolvedYAxisWidth === "auto"
      ? Infinity
      : Math.max(
          1,
          Math.floor((resolvedYAxisWidth - 16) / CATEGORY_AXIS_CHAR_WIDTH),
        );

  return (
    <ChartContainer
      config={config}
      className={cn("h-[320px] md:h-[400px]", className)}
    >
      <BarChart
        accessibilityLayer
        data={chartData}
        layout={isVertical ? "vertical" : "horizontal"}
      >
        <CartesianGrid {...chartGridProps} />
        {/* Both axes are direct children, and the layout switch lives in their
            props rather than in a wrapper.

            Recharts discovers axes by walking `children` for elements whose
            component type it recognises, and a React fragment is not one of
            them: with these two wrapped in `<>…</>` the chart renders with no
            axes at all — one bare bar on an empty canvas, no month, no amounts,
            no baseline, and only CartesianGrid's fallback lines. */}
        <XAxis
          {...(isVertical ? chartAxisProps : chartXAxisProps)}
          {...(isVertical
            ? {
                type: "number" as const,
                ...valueTickProps,
                tickFormatter: (value: unknown) =>
                  yFormatter?.(Number(value)) ?? String(value),
              }
            : {
                dataKey: xKey,
                minTickGap: xMinTickGap,
                tickFormatter: (value: unknown) =>
                  xFormatter?.(value) ?? String(value),
              })}
        />
        <YAxis
          {...chartAxisProps}
          width={resolvedYAxisWidth}
          {...(isVertical
            ? {
                dataKey: xKey,
                tick: categoryTick,
                type: "category" as const,
                tickFormatter: (value: unknown) =>
                  truncateAxisLabel(
                    xFormatter?.(value) ?? String(value),
                    categoryAxisMaxChars,
                  ),
              }
            : {
                ...valueTickProps,
                tickFormatter: (value: unknown) =>
                  yFormatter?.(Number(value)) ?? String(value),
              })}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              formatter={tooltipFormatter}
              valueFormatter={tooltipValueFormatter}
            />
          }
        />
        {showLegend ? <ChartLegend content={<ChartLegendContent />} /> : null}
        {keys.map((key) => (
          <Bar
            key={key}
            dataKey={key}
            fill={`var(--color-${key})`}
            radius={radius}
            barSize={barSize}
            stackId={stacked ? "stack" : undefined}
            isAnimationActive={isAnimationActive}
            // Per-bar colours go through `shape` rather than the `<Cell>`
            // children Recharts 3 deprecated (removed in 4.0; see
            // https://recharts.github.io/en-US/guide/cell/). The colour was
            // resolved into the row as `__<key>Fill` above, and the default
            // Rectangle is kept so radius and size are untouched.
            shape={
              getBarColor
                ? (props: BarShapeProps) => (
                    <Rectangle
                      {...props}
                      fill={String(
                        (props.payload as Record<string, unknown>)[
                          getColorKey(key)
                        ],
                      )}
                    />
                  )
                : undefined
            }
          />
        ))}
      </BarChart>
    </ChartContainer>
  );
}
