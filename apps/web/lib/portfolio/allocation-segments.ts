/** The chart ramp, in its validated order. Assigned in order and never cycled. */
const RAMP = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];

/** Everything past the ramp: one neutral, so no two parts share a colour by accident. */
const REST = "var(--muted-foreground)";

export interface AllocationSegment {
  /** The parts it stands for: one, or all those past the ramp together. */
  names: string[];
  percentage: number;
  color: string;
}

/**
 * An allocation as the parts of one bar, largest first: each of the first
 * five in its own colour and the rest folded into one neutral part. Parts
 * with no value (nothing priced yet) are left out.
 */
export function allocationSegments(
  items: Array<{ type: string; percentage: number }>,
): AllocationSegment[] {
  const parts = items
    .filter((item) => item.percentage > 0)
    .toSorted((a, b) => b.percentage - a.percentage);
  const own = parts.slice(0, RAMP.length).map((item, index) => ({
    names: [item.type],
    percentage: item.percentage,
    color: RAMP[index],
  }));
  const rest = parts.slice(RAMP.length);
  if (rest.length === 0) return own;

  return [
    ...own,
    {
      names: rest.map((item) => item.type),
      percentage: rest.reduce((sum, item) => sum + item.percentage, 0),
      color: REST,
    },
  ];
}
