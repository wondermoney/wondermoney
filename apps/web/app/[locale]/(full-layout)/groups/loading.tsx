import { PageLeadSkeleton } from "@/components/ui/PageLead";
import { RowsSkeleton } from "@/components/ui/RuledSection";
import { Skeleton } from "@/components/ui/skeleton";

/** A skeleton shaped like the page, so nothing moves when the data lands. */
export default function Loading() {
  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      <div className="flex flex-col gap-6">
        <div className="flex min-h-11 items-center justify-between gap-4">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-10 w-32" />
        </div>
        <PageLeadSkeleton withAside={false} />
      </div>
      <RowsSkeleton rows={3} />
    </div>
  );
}
