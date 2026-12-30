import { getTranslations } from "next-intl/server";

import { FirstBudgetNotice } from "@/components/activation/MilestoneNotice";
import { BudgetsSections } from "@/components/budget/BudgetsSections";
import { RecurringReviewLink } from "@/components/budget/RecurringReviewLink";
import { MemberFilterControl } from "@/components/household/MemberFilterSelect";
import { PageHeader } from "@/components/layout/PageHeader";
import { getServerApi } from "@/lib/api/api-server";
import { getBudgetsFull } from "@/lib/api/budget/useBudgetsFull";
import { getHousehold } from "@/lib/api/household/useHousehold";
import {
  MEMBER_FILTER_PARAM,
  memberKeysFor,
  parseMemberFilter,
  resolveMemberFilter,
} from "@/lib/household/member-attribution";

import { CreateBudgetButton } from "./create-budget-button";
import { CreateBudgetEmptyButton } from "./create-budget-empty-button";

export default async function BudgetsOverview({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getTranslations();
  const { locale } = await params;
  const api = await getServerApi(locale);

  // The member filter (`?member=`) narrows each budget's spending to one member's, or Shared.
  // Only a member of the household is sent: a stale link reads as everyone, not a refused request.
  const rawMember = (await searchParams)[MEMBER_FILTER_PARAM];
  const requested = parseMemberFilter(
    Array.isArray(rawMember) ? rawMember[0] : rawMember,
  );
  const member =
    requested === null
      ? null
      : resolveMemberFilter(requested, (await getHousehold(api)).members);
  const { budgets } = await getBudgetsFull(api, {
    memberKeys: memberKeysFor(member),
  });

  const hasBudgets = budgets && budgets.length > 0;

  if (!hasBudgets) {
    return <CreateBudgetEmptyButton />;
  }

  return (
    <div className="flex flex-col gap-8 sm:gap-12">
      <PageHeader
        className="-mb-4 sm:-mb-6"
        title={t("navigation.budgets")}
        actions={
          <>
            <MemberFilterControl className="w-40 sm:w-44" />
            <CreateBudgetButton />
          </>
        }
      />
      <FirstBudgetNotice budgetKeys={budgets.map((budget) => budget.budgetKey)} />
      <BudgetsSections
        budgets={budgets}
        reviewLink={member === null ? <RecurringReviewLink /> : null}
      />
    </div>
  );
}
