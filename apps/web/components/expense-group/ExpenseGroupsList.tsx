"use client";

import { Plus, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { PageHeader } from "@/components/layout/PageHeader";
import { Amount } from "@/components/ui/Amount";
import { Badge } from "@/components/ui/badge";
import DataLoadError from "@/components/ui/DataLoadError";
import { IconTile } from "@/components/ui/IconTile";
import { Link } from "@/components/ui/Link";
import { PageLeadSkeleton } from "@/components/ui/PageLead";
import {
  RowsSkeleton,
  Section,
  SectionEmpty,
} from "@/components/ui/RuledSection";
import { ToolbarAction } from "@/components/ui/ToolbarAction";
import type { ExpenseGroup } from "@/lib/api/expense-group/types";
import { useExpenseGroups } from "@/lib/api/expense-group/useExpenseGroups";
import {
  balanceStatus,
  nonZeroBalances,
  partitionGroups,
} from "@/lib/expense-group/expense-group";
import { useIsHouseholdViewer } from "@/lib/household/useIsHouseholdViewer";

import { CreateExpenseGroupDialog } from "./CreateExpenseGroupDialog";
import { YourPositionLead } from "./YourPositionLead";

/** "You owe €12.00" / "You are owed $5.00" per currency, or "Settled up". */
export function YourBalances({ group }: { group: ExpenseGroup }) {
  const t = useTranslations("expenseGroups.your-balance");
  const inGroup = group.members.some((member) => member.isYou);
  if (!inGroup) {
    return <span className="text-muted-foreground">{t("not-in-group")}</span>;
  }
  const balances = nonZeroBalances(group.yourBalances);
  if (balances.length === 0) {
    return <span className="text-muted-foreground">{t("settled")}</span>;
  }
  return (
    <span className="flex flex-col items-end gap-0.5">
      {balances.map((balance) => {
        const status = balanceStatus(balance.amount, balance.currencyCode);
        const amount = (
          <Amount
            value={Math.abs(balance.amount)}
            currency={balance.currencyCode}
            className="font-mono"
          />
        );
        return (
          <span key={balance.currencyCode}>
            {t.rich(status === "owed" ? "owed" : "owes", {
              amount: () => amount,
            })}
          </span>
        );
      })}
    </span>
  );
}

function GroupRows({ groups }: { groups: ExpenseGroup[] }) {
  const t = useTranslations("expenseGroups");
  return (
    <ul className="border-border divide-border divide-y border-y">
      {groups.map((group) => (
        <li key={group.expenseGroupKey}>
          <Link
            href={`/groups/${group.expenseGroupKey}`}
            className="hover:bg-accent flex items-center gap-3 rounded-none py-3 text-sm transition-colors"
          >
            <IconTile icon={Users} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="text-foreground min-w-0 font-medium [overflow-wrap:anywhere]">
                  {group.name}
                </span>
                {group.archived ? (
                  <Badge variant="muted" className="font-normal">
                    {t("archived-badge")}
                  </Badge>
                ) : null}
              </span>
              <span className="text-muted-foreground block truncate text-xs">
                {t("people-count", { count: group.members.length })}
              </span>
            </span>
            {/* On a phone the amount goes under its words, so the name keeps the room. */}
            <span className="shrink-0 text-right max-sm:w-min max-sm:min-w-24">
              <YourBalances group={group} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The Groups page: the household's groups, active first, archived ones apart. */
export function ExpenseGroupsList() {
  const t = useTranslations("expenseGroups");
  const readOnly = useIsHouseholdViewer();
  const query = useExpenseGroups();
  const [creating, setCreating] = useState(false);
  const { active, archived } = partitionGroups(query.data ?? []);

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      <div className="flex flex-col gap-4 sm:gap-6">
        <PageHeader
          title={t("page.title")}
          actions={
            readOnly ? null : (
              <ToolbarAction
                label={t("new")}
                icon={<Plus aria-hidden />}
                onClick={() => setCreating(true)}
              />
            )
          }
        />
        {query.isPending ? (
          <PageLeadSkeleton withAside={false} />
        ) : query.isError ? (
          <DataLoadError onRetry={() => void query.refetch()} />
        ) : active.length === 0 && archived.length === 0 ? (
          <SectionEmpty
            title={t("empty.title")}
            body={t("empty.description")}
          />
        ) : (
          <YourPositionLead groups={query.data} />
        )}
      </div>

      {query.isPending ? <RowsSkeleton rows={3} /> : null}
      {active.length > 0 ? <GroupRows groups={active} /> : null}
      {archived.length > 0 ? (
        <Section id="archived-groups" title={t("archived-heading")}>
          <GroupRows groups={archived} />
        </Section>
      ) : null}

      <CreateExpenseGroupDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
