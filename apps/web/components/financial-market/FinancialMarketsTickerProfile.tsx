"use client";

import { useTranslations } from "next-intl";

import { MarketPanel } from "@/components/financial-market/MarketPanel";
import { Text } from "@/components/ui/Typography";
import useCompanyInfo from "@/lib/api/financial-markets/useTickerInfo";
import { useFormatNumber } from "@/lib/utils/useFormatNumber";

/** Plain facts about the company. Shown only when the server has any. */
const FinancialMarketsTickerProfile: React.FC<{ ticker: string }> = ({
  ticker,
}) => {
  const t = useTranslations();
  const formatNumber = useFormatNumber();
  const { data } = useCompanyInfo(ticker);
  const company = data?.companyInformation;
  if (!company) return null;

  const facts = [
    { label: t("sector"), value: company.sector },
    { label: t("industry"), value: company.industry },
    {
      label: t("employees"),
      // In full: the formatter shortens to "21K" by default.
      value:
        company.employees == null
          ? null
          : formatNumber(company.employees, { notation: "standard" }),
    },
    {
      label: t("company-website"),
      value: company.website?.replace(/^https?:\/\/(www\.)?|\/$/g, ""),
    },
  ].filter(({ value }) => value);
  if (facts.length === 0) return null;

  return (
    <MarketPanel title={t("about-the-company")}>
      <dl className="grid grid-cols-1 lg:grid-cols-2 lg:gap-x-12">
        {facts.map(({ label, value }) => (
          <div
            key={label}
            className="border-border flex items-baseline justify-between gap-4 border-b py-3"
          >
            <dt>
              <Text variant="smallText" className="text-muted-foreground">
                {label}
              </Text>
            </dt>
            <dd className="text-foreground min-w-0 text-right text-sm break-words">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </MarketPanel>
  );
};

export default FinancialMarketsTickerProfile;
