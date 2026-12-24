"use client";

import { useTranslations } from "next-intl";

import { Amount } from "@/components/ui/Amount";
import { LeadProgress } from "@/components/ui/LeadProgress";
import { LeadFigure, LeadStat, PageLead } from "@/components/ui/PageLead";
import type { Goal } from "@/lib/api/goals/types";
import { goalsTotal } from "@/lib/goals/goals-total";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

/**
 * How the goals page opens: the money set aside, against the targets together.
 * Goals in several currencies have no honest sum, so the list opens the page.
 */
export default function GoalsLead({ goals }: { goals: Goal[] }) {
  const t = useTranslations("goals");
  const formatPercentage = useFormatPercentage();
  const total = goalsTotal(goals);
  if (!total) return null;
  const { currency } = total;

  return (
    <PageLead
      figure={<LeadFigure value={total.available} currency={currency} />}
      stats={
        <>
          <LeadStat label={t("assigned-this-month")}>
            <Amount value={total.assignedThisMonth} currency={currency} />
          </LeadStat>
          <LeadStat label={t("needed-this-month")}>
            <Amount value={total.neededThisMonth} currency={currency} />
          </LeadStat>
        </>
      }
      aside={
        <LeadProgress
          value={total.percent}
          start={
            <span className="text-foreground font-mono">
              {formatPercentage(total.percent / 100, {
                maximumFractionDigits: 0,
              })}
            </span>
          }
          end={
            <>
              {t("target")}{" "}
              <Amount
                value={total.target}
                currency={currency}
                className="text-foreground font-mono"
              />
            </>
          }
        />
      }
    >
      <p className="text-muted-foreground text-sm">{t("available")}</p>
    </PageLead>
  );
}
