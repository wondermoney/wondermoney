import { PageLeadSkeleton } from "@/components/ui/PageLead";
import { PageHeaderSkeleton } from "@/components/ui/PageSkeleton";
import { RowsSkeleton } from "@/components/ui/RuledSection";

/** The period's figure and its chart, then the first report. */
export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeaderSkeleton />
      <div className="flex flex-col gap-8 sm:gap-12">
        <PageLeadSkeleton />
        <RowsSkeleton rows={6} />
      </div>
    </div>
  );
}
