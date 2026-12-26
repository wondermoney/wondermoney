import { PageHeaderSkeleton } from "@/components/ui/PageSkeleton";
import { RowsSkeleton } from "@/components/ui/RuledSection";

/** Both pages under it, the explorer and the watchlist, are lists of companies. */
export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeaderSkeleton />
      <RowsSkeleton />
    </div>
  );
}
