"use client";

import * as React from "react";
import {
  Area,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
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

import { chartAxisProps, chartGridProps, chartXAxisProps } from "./chart-axis";

type Props = {
  data: object[];
  xKey: string;
  areaKeys: string[];
  barKeys: string[];
  config: ChartConfig;
  className?: string;
  xFormatter?: (value: unknown) => string;
  xTicks?: (string | number)[];
  yFormatter?: (value: number) => string;
  /** Recharts' own 60px clips a long label; "auto", the default, measures them. */
  yAxisWidth?: number | "auto";
  tooltipFormatter?: React.ComponentProps<
    typeof ChartTooltipContent
  >["formatter"];
  tooltipValueFormatter?: React.ComponentProps<
    typeof ChartTooltipContent
  >["valueFormatter"];
  tooltipLabelFormatter?: React.ComponentProps<
    typeof ChartTooltipContent
  >["labelFormatter"];
  barSize?: number;
  radius?: number;
  /**
   * Bar series whose sign is the information (money in against money out):
   * each bar is green when positive and red when negative instead of taking
   * its series colour.
   */
  signedBarKeys?: string[];
  /** Optional line series rendered on top of the area and bar layers. */
  lineKeys?: string[];
  /** Line series drawn dashed: a projection, not a measured value. */
  dashedLineKeys?: string[];
  /** Disable Recharts entrance animations for users who prefer reduced motion. */
  isAnimationActive?: boolean;
  /**
   * Bridge a `null` in a series instead of leaving a gap. Off by default: a gap
   * is how the chart says "no data", and joining across one asserts a trend
   * through a month nobody measured.
   */
  connectNulls?: boolean;
  /**
   * Name of a boolean field on each row marking that point as provisional — a
   * period still running, or one the range only partly covers. Those points get
   * an open marker on the line series so the reader can see the figure is not
   * final. Always pair it with a written note; a marker alone is not a cue.
   */
  provisionalKey?: string;
  /** Off for one series that the page already names. */
  showLegend?: boolean;
};

type ProvisionalDotProps = {
  cx?: number;
  cy?: number;
  index?: number;
  stroke?: string;
  payload?: Record<string, unknown>;
};

/**
 * Open marker (surface-filled, stroked in the series colour) on provisional
 * points only; every other point renders nothing, keeping the dotless line the
 * rest of the system uses.
 */
function renderProvisionalDot(provisionalKey: string) {
  return function ProvisionalDot({
    cx,
    cy,
    index,
    stroke,
    payload,
  }: ProvisionalDotProps): React.ReactElement<SVGElement> {
    const key = `provisional-dot-${index ?? 0}`;
    if (cx == null || cy == null || !payload?.[provisionalKey]) {
      return <g key={key} />;
    }

    return (
      <circle
        key={key}
        cx={cx}
        cy={cy}
        r={4}
        fill="var(--background)"
        stroke={stroke}
        strokeWidth={2}
      />
    );
  };
}

const maskTick = () => AMOUNT_MASK;

export function ComposedAreaBarChartBase({
  data,
  xKey,
  areaKeys,
  barKeys,
  config,
  className,
  xFormatter,
  xTicks,
  yFormatter: yFormatterProp,
  yAxisWidth = "auto",
  tooltipFormatter,
  tooltipValueFormatter,
  tooltipLabelFormatter,
  barSize = 4,
  radius = 4,
  signedBarKeys = [],
  lineKeys = [],
  dashedLineKeys = [],
  isAnimationActive = true,
  connectNulls = false,
  provisionalKey,
  showLegend = true,
}: Props) {
  // A value axis with no formatter of its own is assumed to be money while
  // privacy mode is on: the chart keeps its shape, the ticks lose their figures.
  const { hidden } = usePrivacyMode();
  const yFormatter = yFormatterProp ?? (hidden ? maskTick : undefined);
  const gradientPrefix = React.useId().replace(/:/g, "");
  const lineDot = provisionalKey
    ? renderProvisionalDot(provisionalKey)
    : (false as const);
  const getGradientId = (key: string) =>
    `area-bar-${gradientPrefix}-${key.replace(/[^a-zA-Z0-9_-]/g, "-")}`;

  return (
    <ChartContainer
      config={config}
      className={cn("h-[320px] md:h-[400px]", className)}
    >
      <ComposedChart accessibilityLayer data={data}>
        <defs>
          {areaKeys.map((key) => (
            <linearGradient
              key={key}
              id={getGradientId(key)}
              x1="0"
              y1="0"
              x2="0"
              y2="1"
            >
              <stop
                offset="5%"
                stopColor={`var(--color-${key})`}
                stopOpacity={0.35}
              />
              <stop
                offset="95%"
                stopColor={`var(--color-${key})`}
                stopOpacity={0.05}
              />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid {...chartGridProps} />
        <XAxis
          {...chartXAxisProps}
          dataKey={xKey}
          ticks={xTicks}
          tickFormatter={(value) => xFormatter?.(value) ?? String(value)}
        />
        <YAxis
          {...chartAxisProps}
          width={yAxisWidth}
          tickFormatter={(value) =>
            yFormatter?.(Number(value)) ?? String(value)
          }
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              formatter={tooltipFormatter}
              valueFormatter={tooltipValueFormatter}
              labelFormatter={tooltipLabelFormatter}
            />
          }
        />
        {showLegend ? (
          <ChartLegend content={<ChartLegendContent />} />
        ) : null}
        {areaKeys.map((key) => (
          <Area
            key={key}
            dataKey={key}
            type="monotone"
            fill={`url(#${getGradientId(key)})`}
            stroke={`var(--color-${key})`}
            connectNulls={connectNulls}
            isAnimationActive={isAnimationActive}
          />
        ))}
        {barKeys.map((key) => (
          <Bar
            key={key}
            dataKey={key}
            fill={`var(--color-${key})`}
            radius={radius}
            barSize={barSize}
            isAnimationActive={isAnimationActive}
          >
            {signedBarKeys.includes(key)
              ? data.map((row, index) => (
                  <Cell
                    key={index}
                    fill={
                      Number((row as Record<string, unknown>)[key]) < 0
                        ? "var(--destructive-text)"
                        : "var(--success-text)"
                    }
                  />
                ))
              : null}
          </Bar>
        ))}
        {lineKeys.map((key) => (
          <Line
            key={key}
            type="monotone"
            dataKey={key}
            stroke={`var(--color-${key})`}
            strokeWidth={2}
            strokeDasharray={dashedLineKeys.includes(key) ? "6 4" : undefined}
            dot={lineDot}
            connectNulls={connectNulls}
            isAnimationActive={isAnimationActive}
          />
        ))}
      </ComposedChart>
    </ChartContainer>
  );
}
