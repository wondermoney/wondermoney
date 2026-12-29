import { PageShell } from "@/components/layout/PageShell";
import { PageHeaderSkeleton } from "@/components/ui/PageSkeleton";
import { Skeleton } from "@/components/ui/skeleton";

/** Settings has a section picker on phones and a list of sections on desktop. */
export default function Loading() {
  return (
    <PageShell>
      <PageHeaderSkeleton actions={false} />
      <div
        aria-hidden="true"
        className="flex flex-col gap-6 lg:mt-4 lg:flex-row lg:gap-16"
      >
        <Skeleton className="h-10 w-full lg:hidden" />
        <div className="hidden w-48 shrink-0 flex-col gap-2 lg:flex">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton className="h-9" key={i} />
          ))}
        </div>
        <div className="flex max-w-2xl flex-1 flex-col gap-6">
          <Skeleton className="h-7 w-44" />
          <div className="space-y-2">
            <Skeleton className="h-6 w-32" />
            <Skeleton className="h-10 w-full" />
          </div>
        </div>
      </div>
    </PageShell>
  );
}
