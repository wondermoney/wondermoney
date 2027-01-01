"use client";

import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Link } from "@/components/ui/Link";

export function CalculatorHandoffEmptyState({
  target,
}: { readonly target: "budget" | "goal" }) {
  const t = useTranslations();
  const isBudget = target === "budget";

  return (
    <PageShell>
      <PageHeader
        title={t(
          isBudget
            ? "calculatorHandoff.budgetTitle"
            : "calculatorHandoff.goalTitle",
        )}
      />
      <Card className="max-w-2xl">
        <CardContent className="space-y-4 p-6">
          <div className="space-y-2">
            <h2 className="text-foreground text-base font-semibold">
              {t("calculatorHandoff.emptyTitle")}
            </h2>
            <p className="text-muted-foreground text-sm leading-6">
              {t("calculatorHandoff.emptyDescription")}
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              href={isBudget ? "/budgets" : "/goals"}
              className={buttonVariants({ variant: "default" })}
            >
              {t(
                isBudget
                  ? "calculatorHandoff.goToBudgets"
                  : "calculatorHandoff.goToGoals",
              )}
            </Link>
          </div>
        </CardContent>
      </Card>
    </PageShell>
  );
}
