"use client";

import { useTranslations } from "next-intl";

import { MemberFilterControl } from "@/components/household/MemberFilterSelect";
import { Amount } from "@/components/ui/Amount";
import { CategoryTile } from "@/components/ui/CategoryTile";
import { RowsSkeleton, Section } from "@/components/ui/RuledSection";
import {
  SimpleTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/Table";
import { UnconvertedAmountsNotice } from "@/components/ui/UnconvertedAmountsNotice";
import useTransactionsCategorySpending from "@/lib/api/account/useTransactionsCategorySpending";
import { useMemberFilter } from "@/lib/household/useMemberFilter";
import { getCategoryLabel } from "@/lib/utils/categories";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

interface AccountsCategorySpendingProps {
  fromDate?: Date;
  toDate?: Date;
}

/**
 * The accounts overview's spending by category for the period: the six biggest top-level
 * categories, each with its share of the period's whole spending.
 *
 * It follows the member filter (`?member=`, `lib/household/member-attribution.ts`), whose control
 * sits in the section's head because the rest of the overview (balances, cash flow, the latest
 * transactions) stays the household's. The control, and the filter, are absent in a household of
 * one.
 *
 * Amounts are in the currency the response names (each row's `currency`, else its
 * `completeness`), the viewer's own; a response that names none shows the plain figure.
 */
export default function AccountsCategorySpending({
  fromDate,
  toDate,
}: AccountsCategorySpendingProps) {
  const t = useTranslations();
  const formatPercentage = useFormatPercentage();
  const { memberKeys } = useMemberFilter();

  const { data: categorySpendingData, isLoading: isLoadingCategorySpending } =
    useTransactionsCategorySpending({
      fromDate,
      toDate,
      limit: 6,
      ...(memberKeys ? { memberKeys } : {}),
    });

  const categories = categorySpendingData?.categorySpending ?? [];
  const responseCurrency =
    categorySpendingData?.completeness?.currencyCode ?? null;
  // Shares are of the period's whole spending, which the API sends beside the rows; an API older
  // than that field leaves only the rows shown to divide by.
  const totalSpending =
    categorySpendingData?.totalSpending ??
    categories.reduce((sum, category) => sum + Math.abs(category.amount), 0);

  return (
    <Section
      id="spending-heading"
      title={t("spending-by-category")}
      aside={<MemberFilterControl className="w-40 sm:w-44" />}
    >
      <div>
        {isLoadingCategorySpending ? (
          <RowsSkeleton rows={6} />
        ) : categories.length > 0 ? (
          <SimpleTable>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-0 lg:pl-0">{t("category")}</TableHead>
                <TableHead className="w-2/5 max-sm:sr-only">
                  {t("accounts-overview-lead.share")}
                </TableHead>
                <TableHead className="pr-0 text-right lg:pr-0">
                  {t("accounts-overview-lead.spent")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {categories.map((cat, index) => {
                const share =
                  totalSpending > 0 ? Math.abs(cat.amount) / totalSpending : 0;

                return (
                  <TableRow key={cat.categoryKey} className="last:border-b-0">
                    <TableCell className="py-3 pl-0 max-sm:pr-2 lg:pl-0">
                      <span className="flex items-center gap-3">
                        <CategoryTile category={cat} index={index} />
                        <span className="text-foreground font-medium">
                          {getCategoryLabel(t, cat)}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="py-3 max-sm:px-2">
                      <span className="flex items-center justify-end gap-4">
                        <span
                          aria-hidden="true"
                          className="bg-muted h-1.5 flex-1 overflow-hidden rounded-full max-sm:hidden"
                        >
                          <span
                            className="bg-primary block h-full rounded-full"
                            style={{ width: `${share * 100}%` }}
                          />
                        </span>
                        <span className="text-muted-foreground w-10 shrink-0 text-right font-mono text-sm">
                          {formatPercentage(share)}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell
                      variant="numeric"
                      className="py-3 pr-0 text-right whitespace-nowrap max-sm:pl-2 lg:pr-0"
                    >
                      <Amount
                        value={Math.abs(cat.amount)}
                        currency={cat.currency ?? responseCurrency}
                      />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </SimpleTable>
        ) : (
          <p className="text-muted-foreground text-sm">
            {t("empty-category-spending-description")}
          </p>
        )}
        {!isLoadingCategorySpending && (
          <UnconvertedAmountsNotice
            completeness={categorySpendingData?.completeness}
            className="pt-3"
          />
        )}
      </div>
    </Section>
  );
}
