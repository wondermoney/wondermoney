"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { WritersOnly } from "@/components/household/WritersOnly";
import { PageHeader } from "@/components/layout/PageHeader";
import LoanFormDrawer from "@/components/loan/LoanFormDrawer";
import LoansLead from "@/components/loan/LoansLead";
import LoansTable from "@/components/loan/LoansTable";
import { PreviewCard } from "@/components/preview/PreviewCard";
import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import DataLoadError from "@/components/ui/DataLoadError";
import { PageLeadSkeleton } from "@/components/ui/PageLead";
import { ToolbarAction } from "@/components/ui/ToolbarAction";
import { useRouter } from "@/i18n/navigation";
import useLoanOverview from "@/lib/api/loan/useLoanOverview";
import useLoans from "@/lib/api/loan/useLoans";

import LoansSkeleton from "./loading";

export default function LoansClient() {
  const t = useTranslations("loans");
  const router = useRouter();
  const overviewQuery = useLoanOverview();
  const loansQuery = useLoans();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const loans = loansQuery.data?.loans ?? [];
  const overview = overviewQuery.data?.overview;
  const drawer = (
    <LoanFormDrawer open={drawerOpen} onOpenChange={setDrawerOpen} />
  );

  if (loansQuery.isLoading) return <LoansSkeleton />;

  // A failed request is not an empty list.
  if (loansQuery.isError && !loansQuery.data) {
    return (
      <DataLoadError
        error={loansQuery.error}
        onRetry={() => void loansQuery.refetch()}
      />
    );
  }

  if (loans.length === 0) {
    return (
      <div className="flex flex-col gap-4 sm:gap-6">
        <PageHeader
          title={t("empty.title")}
          description={t("empty.description")}
        />
        <WritersOnly>
          <Button
            className="w-fit max-sm:min-h-11"
            onClick={() => setDrawerOpen(true)}
          >
            <Plus className="icon-control" />
            {t("actions.add")}
          </Button>
        </WritersOnly>
        <PreviewCard title={t("emptyPreview.subtitle")}>
          <div className="space-y-4 p-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-medium">
                  {t("emptyPreview.sampleName")}
                </div>
                <div className="text-muted-foreground text-sm">
                  {t("emptyPreview.sampleProvider")}
                </div>
              </div>
              <div className="text-muted-foreground text-sm">
                {t("emptyPreview.sampleStatus")}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <div className="text-muted-foreground">
                  {t("table.outstanding")}
                </div>
                <div className="mt-1 font-mono">
                  <Amount value={0} currency={overview?.currency ?? "EUR"} />
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">{t("table.term")}</div>
                <div className="mt-1 font-mono">
                  {t("emptyPreview.sampleTerm")}
                </div>
              </div>
            </div>
          </div>
        </PreviewCard>
        {drawer}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      <div className="flex flex-col gap-4 sm:gap-6">
        <PageHeader
          title={t("page.title")}
          actions={
            <WritersOnly>
              <ToolbarAction
                label={t("actions.add")}
                icon={<Plus aria-hidden />}
                onClick={() => setDrawerOpen(true)}
              />
            </WritersOnly>
          }
        />
        {overview ? (
          <LoansLead overview={overview} loans={loans} />
        ) : overviewQuery.isError ? (
          <DataLoadError
            error={overviewQuery.error}
            onRetry={() => void overviewQuery.refetch()}
          />
        ) : (
          <PageLeadSkeleton />
        )}
      </div>
      <LoansTable
        loans={loans}
        onRowClick={(loanKey) => router.push(`/loans/${loanKey}`)}
      />
      {drawer}
    </div>
  );
}
