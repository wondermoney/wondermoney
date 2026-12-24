import type { Palette } from '@/theme/tokens'

export type AllocationSegment = Readonly<{
  /** The parts it stands for: one, or all those past the ramp together. */
  names: readonly string[]
  percentage: number
  color: string
}>

/**
 * An allocation as the parts of one bar, largest first (web's `allocationSegments`): each of the
 * first five in its own colour, never cycled, and the rest folded into one neutral part. Parts
 * with no value (nothing priced yet) are left out.
 */
export function allocationSegments(items: readonly Readonly<{ type: string; percentage: number }>[], palette: Palette): AllocationSegment[] {
  const ramp = [palette.chart1, palette.chart2, palette.chart3, palette.chart4, palette.chart5]
  const parts = items.filter((item) => item.percentage > 0).sort((a, b) => b.percentage - a.percentage)
  const own = parts.slice(0, ramp.length).map((item, index) => ({ names: [item.type], percentage: item.percentage, color: ramp[index]! }))
  const rest = parts.slice(ramp.length)
  if (rest.length === 0) return own
  return [...own, { names: rest.map((item) => item.type), percentage: rest.reduce((sum, item) => sum + item.percentage, 0), color: palette.mutedForeground }]
}
