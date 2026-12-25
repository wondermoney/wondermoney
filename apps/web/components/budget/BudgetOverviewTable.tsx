"use client";

import { zeroIfUnshown } from "@wondermoney/shared/budget-recurrence";
import { useTranslations } from "next-intl";

import { REPORT_TABLE_CLASS } from "@/components/reports/primitives/ReportCard";
import { Amount } from "@/components/ui/Amount";
import {
  SimpleTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/Table";
import { useFormatPercentage } from "@/lib/utils/useFormatPercentage";

import { SupportedCurrencyCodes } from "../../lib/utils/currencySymbol";

export type OverviewRow = {
  name: string;
  spent: number;
  budgeted: number;
  remaining: number;
  /** Null when there is no plan to measure against: the amount shows alone. */
  remainingPercentage: number | null;
};

interface BudgetOverviewTableProps {
  data: OverviewRow[];
  currency: SupportedCurrencyCodes;
}

const BudgetOverviewTable: React.FC<BudgetOverviewTableProps> = ({
  data,
  currency,
}) => {
  const t = useTranslations();
  const formatPercentage = useFormatPercentage();

  return (
    <SimpleTable mobileCards className={REPORT_TABLE_CLASS}>
      <TableHeader>
        <TableRow>
          <TableHead>{t("overview")}</TableHead>
          <TableHead className="text-right">{t("spent")}</TableHead>
          <TableHead className="text-right">{t("budgeted")}</TableHead>
          <TableHead className="text-right">{t("remaining")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {data.map((row) => (
          <TableRow key={row.name} className="sm:h-16">
            <TableCell className="font-semibold">{row.name}</TableCell>
            <TableCell
              variant="numeric"
              className="text-right"
              mobileLabel={t("spent")}
            >
              <Amount value={row.spent} currency={currency} />
            </TableCell>
            <TableCell
              variant="numeric"
              className="text-right"
              mobileLabel={t("budgeted")}
            >
              <Amount value={row.budgeted} currency={currency} />
            </TableCell>
            <TableCell
              variant="numeric"
              className="text-right"
              mobileLabel={t("remaining")}
              mobilePriority
            >
              <Amount value={row.remaining} currency={currency} />
              {row.remainingPercentage === null
                ? null
                : ` (${formatPercentage(
                    zeroIfUnshown(row.remaining, currency) === 0
                      ? 0
                      : row.remainingPercentage,
                  )})`}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </SimpleTable>
  );
};

export default BudgetOverviewTable;
