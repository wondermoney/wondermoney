import type { ReactNode } from "react";

import { Card } from "@/components/ui/card";
import { PreviewBadge } from "@/components/ui/PreviewBadge";
import { SimpleTable } from "@/components/ui/Table/SimpleTable";

/** One frame per sample. Rows own the inset so dividers can run edge to edge. */
export function PreviewCard({
  title,
  children,
  className,
}: {
  title: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={className}>
      <div className="border-border flex items-center justify-between gap-3 border-b px-4 py-3">
        <div className="text-foreground text-sm font-medium">{title}</div>
        <PreviewBadge className="shrink-0" />
      </div>
      {children}
    </Card>
  );
}

/** Use the same mobile labels as report tables. Six cells pair up on a phone,
 * while five cells leave the first one on its own line. */
export function PreviewTable({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <SimpleTable
        mobileCards
        className="max-sm:[&_tbody_tr]:px-4 sm:[&_td]:px-4 sm:[&_td]:py-3 max-sm:[&_td:first-child:nth-last-child(even)]:col-span-1 sm:[&_th]:px-4"
      >
        {children}
      </SimpleTable>
    </div>
  );
}
