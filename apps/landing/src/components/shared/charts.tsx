/**
 * Recharts for the landing site, with two defaults changed:
 *
 * - Series draw at once instead of animating in. An entry animation replays on every input
 *   change, so a calculator's chart could be caught half-drawn (#612), and DESIGN.md keeps
 *   motion to micro-interactions. A chart that should animate can still pass `isAnimationActive`.
 * - The value axis is as wide as its longest label. A fixed width that fits "340 mil €" cuts
 *   the first digit off "340.000 €", which is what German writes, so don't pass `width`.
 *
 * Import every chart part from here, never from "recharts" (ESLint rejects it), so a new
 * chart gets these defaults too.
 */
import {
  Area as RechartsArea,
  Bar as RechartsBar,
  Line as RechartsLine,
  Pie as RechartsPie,
  YAxis as RechartsYAxis,
  type AreaProps,
  type BarProps,
  type LineProps,
  type PieProps,
  type YAxisProps,
} from "recharts";

// The rest of Recharts as is; the parts below take the place of its own.
export * from "recharts";

export function Line(props: LineProps) {
  return <RechartsLine isAnimationActive={false} {...props} />;
}

// Recharts gives Area's props no default type arguments; these are the ones Line and Bar default to.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function Area(props: AreaProps<any, any>) {
  return <RechartsArea isAnimationActive={false} {...props} />;
}

export function Bar(props: BarProps) {
  return <RechartsBar isAnimationActive={false} {...props} />;
}

export function Pie(props: PieProps) {
  return <RechartsPie isAnimationActive={false} {...props} />;
}

export function YAxis(props: YAxisProps) {
  return <RechartsYAxis width="auto" {...props} />;
}
