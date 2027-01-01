"use client";

import { useTranslations } from "next-intl";

import { MarketPanel } from "@/components/financial-market/MarketPanel";
import { Text } from "@/components/ui/Typography";
import useCompanyInfo from "@/lib/api/financial-markets/useTickerInfo";
import { useFormatNumber } from "@/lib/utils/useFormatNumber";

/** What the company does. Shown only when the server has something to say about it. */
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
      value: company.employees == null ? null : formatNumber(company.employees),
    },
    {
      label: t("company-website"),
      value: company.website?.replace(/^https?:\/\/(www\.)?|\/$/g, ""),
    },
  ].filter(({ value }) => value);
  if (!company.description && facts.length === 0) return null;

  return (
    <MarketPanel title={t("about-the-company")}>
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-3 lg:gap-12">
        {company.description ? (
          // The provider writes it in English, whatever the app's language.
          <p
            lang="en"
            className="text-foreground max-w-prose text-sm leading-relaxed text-pretty lg:col-span-2"
          >
            {company.description}
          </p>
        ) : null}
        {facts.length > 0 ? (
          <dl className="flex flex-col">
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
        ) : null}
      </div>
    </MarketPanel>
  );
};

export default FinancialMarketsTickerProfile;
