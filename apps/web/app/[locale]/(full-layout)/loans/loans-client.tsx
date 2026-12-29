"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import LoanFormDrawer from "@/components/loan/LoanFormDrawer";
import LoansLead from "@/components/loan/LoansLead";
import LoansTable from "@/components/loan/LoansTable";
import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import DataLoadError from "@/components/ui/DataLoadError";
import { PageLeadSkeleton } from "@/components/ui/PageLead";
import { PreviewBadge } from "@/components/ui/PreviewBadge";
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
      <Card className="border-border p-6">
        <div className="space-y-4">
          <div>
            <h1 className="text-foreground text-xl font-semibold tracking-tight">
              {t("empty.title")}
            </h1>
            <p className="text-muted-foreground text-sm">
              {t("empty.description")}
            </p>
          </div>
          {/* Background-step, not a second border — the outer Card already
              has one (No-Nesting rule). */}
          <div className="bg-muted/30 rounded-lg p-4">
            <div className="border-border/70 flex items-center justify-between gap-3 border-b pb-3 text-sm">
              <PreviewBadge />
              <span className="text-muted-foreground">
                {t("emptyPreview.subtitle")}
              </span>
            </div>
            <div className="mt-4 space-y-3">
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
                <div className="bg-background rounded-md p-3">
                  <div className="text-muted-foreground">
                    {t("table.outstanding")}
                  </div>
                  <div className="mt-1 font-mono">
                    <Amount value={0} currency={overview?.currency ?? "EUR"} />
                  </div>
                </div>
                <div className="bg-background rounded-md p-3">
                  <div className="text-muted-foreground">{t("table.term")}</div>
                  <div className="mt-1 font-mono">
                    {t("emptyPreview.sampleTerm")}
                  </div>
                </div>
              </div>
            </div>
          </div>
          <Button onClick={() => setDrawerOpen(true)}>
            <Plus className="mr-2 size-4" />
            {t("actions.add")}
          </Button>
        </div>
        {drawer}
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      <div className="flex flex-col gap-6">
        <div className="flex min-h-11 items-center justify-between gap-4">
          <h1 className="text-foreground text-base font-medium">
            {t("page.title")}
          </h1>
          <ToolbarAction
            label={t("actions.add")}
            icon={<Plus className="size-4" aria-hidden="true" />}
            onClick={() => setDrawerOpen(true)}
          />
        </div>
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
