import type { ReactNode } from "react";

/**
 * How far along the page's main figure is, as one bar beside it: a loan paid
 * down, a goal filled. `start` and `end` say in words what the bar draws.
 */
export function LeadProgress({
  value,
  start,
  end,
}: {
  /** 0..100. */
  value: number;
  start: ReactNode;
  end?: ReactNode;
}) {
  const width = Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));

  return (
    <div className="text-muted-foreground text-sm">
      <div
        aria-hidden="true"
        className="bg-border h-4 overflow-hidden rounded-full"
      >
        <div
          className="bg-chart-1 h-full rounded-full"
          style={{ width: `${width}%` }}
        />
      </div>
      <div className="mt-3 flex flex-wrap justify-between gap-x-6 gap-y-1">
        <span>{start}</span>
        {end ? <span>{end}</span> : null}
      </div>
    </div>
  );
}
