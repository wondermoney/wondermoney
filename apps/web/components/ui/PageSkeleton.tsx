import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * Loading states shaped like the thing they replace.
 *
 * DESIGN.md § 9. The reference ships a skeleton carrying the *real*
 * proportions of the page behind it — column widths, row count, even the
 * banner — so nothing moves when the data lands. This app mostly showed a
 * centred `<Spinner />` in a `min-h-64` box, which tells you only that
 * something is happening and then reflows the entire page underneath you when
 * it stops.
 *
 * A skeleton that does not match its content is a layout shift with extra
 * steps, so these take the same shape arguments the real component does.
 */

/** Match PageHeader's title row and reserve only the actions that will appear. */
export function PageHeaderSkeleton({
  className,
  actions = true,
}: {
  className?: string;
  actions?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-4",
        actions ? "min-h-11" : "min-h-6 sm:min-h-11",
        className,
      )}
      aria-hidden="true"
    >
      <Skeleton className="h-5 w-32" />
      {actions ? (
        <div className="flex shrink-0 gap-2">
          <Skeleton className="size-11 sm:h-10 sm:w-32" />
          <Skeleton className="size-11 sm:h-10 sm:w-28" />
        </div>
      ) : null}
    </div>
  );
}

/** A data table: header row, then rows of the right height and column count. */
export function TableSkeleton({
  rows = 8,
  columns = 5,
  className,
}: {
  rows?: number;
  columns?: number;
  className?: string;
}) {
  // Deterministic widths per column index rather than random, so the skeleton
  // does not shimmer into a different shape on every render.
  const widths = ["w-24", "w-32", "w-28", "w-20", "w-16", "w-24", "w-20"];

  return (
    <div
      className={cn("border-border divide-border divide-y border-y", className)}
      aria-hidden="true"
    >
      <div className="hidden h-10 items-center gap-4 sm:flex">
        {Array.from({ length: columns }).map((_, column) => (
          <Skeleton
            key={column}
            className={cn("h-3.5", widths[column % widths.length])}
          />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, row) => (
        <div
          key={row}
          className="flex h-[53px] items-center justify-between gap-4 max-sm:[&>*:not(:first-child,:last-child)]:hidden"
        >
          {Array.from({ length: columns }).map((_, column) => (
            <Skeleton
              key={column}
              className={cn("h-4", widths[column % widths.length])}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
