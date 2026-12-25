"use client";

import { useTranslations } from "next-intl";

import { Amount } from "@/components/ui/Amount";
import { LeadFigure, LeadStat, PageLead } from "@/components/ui/PageLead";
import type { ExpenseGroup } from "@/lib/api/expense-group/types";
import { balanceStatus, yourTotals } from "@/lib/expense-group/expense-group";

/**
 * Where the viewer stands across `groups`, one of them or all: what they are
 * owed less what they owe. Currencies are never added together, so with
 * several each gets its own figure.
 */
export function YourPositionLead({ groups }: { groups: ExpenseGroup[] }) {
  const t = useTranslations("expenseGroups.your-balance");
  if (!groups.some((group) => group.members.some((member) => member.isYou))) {
    return null;
  }
  const totals = yourTotals(groups);

  if (totals.length > 1) {
    return (
      <PageLead
        figure={<p className="text-foreground text-base">{t("title")}</p>}
        stats={totals.map(({ currencyCode, net }) => {
          const status = balanceStatus(net, currencyCode);
          return (
            <LeadStat
              key={currencyCode}
              label={status === "settled" ? t("settled") : t(`${status}-label`)}
            >
              <Amount value={Math.abs(net)} currency={currencyCode} />
            </LeadStat>
          );
        })}
      />
    );
  }

  const total = totals[0];
  const currency = total?.currencyCode ?? groups[0]?.currencyCode;
  const status = balanceStatus(total?.net ?? 0, currency ?? "");
  // Both sides are worth showing only when the figure is one less the other.
  const bothSides = total && total.owed > 0 && total.owes > 0;

  return (
    <PageLead
      figure={
        <LeadFigure value={Math.abs(total?.net ?? 0)} currency={currency} />
      }
      stats={
        bothSides ? (
          <>
            <LeadStat label={t("owed-label")}>
              <Amount value={total.owed} currency={currency} />
            </LeadStat>
            <LeadStat label={t("owes-label")}>
              <Amount value={total.owes} currency={currency} />
            </LeadStat>
          </>
        ) : undefined
      }
    >
      <p className="text-foreground text-base">
        {status === "settled" ? t("settled") : t(`${status}-label`)}
      </p>
    </PageLead>
  );
}
