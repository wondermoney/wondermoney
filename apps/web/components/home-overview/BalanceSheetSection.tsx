"use client";

import {
  Briefcase,
  Building2,
  ChevronRight,
  Landmark,
  type LucideIcon,
  ReceiptText,
  Wallet,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { AccountMark } from "@/components/account/AccountMark";
import { Amount } from "@/components/ui/Amount";
import DataLoadError from "@/components/ui/DataLoadError";
import { IconTile } from "@/components/ui/IconTile";
import { RowsSkeleton, Section } from "@/components/ui/RuledSection";
import { UnconvertedTotalWarning } from "@/components/ui/UnconvertedTotalWarning";
import useAccounts from "@/lib/api/account/useAccounts";
import useNetWorth, { type NetWorth } from "@/lib/api/net-worth/useNetWorth";
import {
  type BalanceSheet,
  balanceSheet,
  type BalanceSheetGroup,
  type BalanceSheetRow,
  type BalanceSheetType,
} from "@/lib/home/month-overview";
import type { MemberFilter } from "@/lib/household/member-attribution";

import { PortfolioLinkSuggestion } from "./PortfolioLinkSuggestion";

const GROUP_ICON: Record<BalanceSheetType, LucideIcon> = {
  accounts: Landmark,
  portfolios: Briefcase,
  manualAssets: Building2,
  loans: ReceiptText,
  other: Wallet,
};

type MarkFor = (type: BalanceSheetType, row: BalanceSheetRow) => ReactNode;
/** The name of the account a portfolio row is already counted in. */
type CountedInName = (accountKey: number) => string | undefined;

function GroupTile({ type }: { type: BalanceSheetType }) {
  return <IconTile icon={GROUP_ICON[type]} />;
}

function Side({
  id,
  title,
  groups,
  total,
  currency,
  markFor,
  countedInName,
}: {
  id: string;
  title: string;
  groups: BalanceSheetGroup[];
  total: number | null;
  currency: string;
  markFor: MarkFor;
  countedInName: CountedInName;
}) {
  const t = useTranslations("homeOverview.sheet");
  const format = useFormatter();

  return (
    <section aria-labelledby={id} className="min-w-0">
      <div className="text-foreground mb-3 flex items-baseline justify-between gap-4 text-base font-semibold">
        <h3 id={id}>{title}</h3>
        <Amount value={total} currency={currency} className="font-mono" />
      </div>
      {groups.length === 0 ? (
        // With an unknown total there is something here, only without a value.
        total === null ? null : (
          <p className="text-muted-foreground py-2 text-sm">
            {t("side-empty")}
          </p>
        )
      ) : (
        groups.map((group) => (
          <details key={group.type} className="group border-border border-b">
            <summary className="flex cursor-pointer list-none items-center gap-3 py-3 text-sm [&::-webkit-details-marker]:hidden">
              <GroupTile type={group.type} />
              <span className="text-foreground flex min-w-0 flex-1 items-center gap-1 font-medium">
                {t(`groups.${group.type}`)}
                <ChevronRight
                  aria-hidden="true"
                  className="text-muted-foreground size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none"
                />
              </span>
              <Amount
                value={group.total}
                currency={currency}
                className="font-mono"
              />
            </summary>
            <dl className="pb-2 pl-12">
              {group.rows.map((row) => (
                <div
                  key={row.key}
                  className="flex justify-between gap-4 py-2 text-sm"
                >
                  <dt className="flex min-w-0 items-center gap-3">
                    {markFor(group.type, row)}
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{row.label}</span>
                      {row.sharePercent !== undefined ? (
                        <span className="text-muted-foreground truncate text-xs">
                          {t("share-of-account", {
                            percent: format.number(row.sharePercent / 100, {
                              maximumFractionDigits: 2,
                              style: "percent",
                            }),
                          })}
                        </span>
                      ) : null}
                      {row.countedInAccountId !== undefined ? (
                        <span className="text-muted-foreground truncate text-xs">
                          {t("counted-in", {
                            account:
                              countedInName(row.countedInAccountId) ?? "",
                          })}
                        </span>
                      ) : null}
                    </span>
                  </dt>
                  <dd>
                    {/* Already inside the account's balance: shown, not added. */}
                    <Amount
                      value={row.amount}
                      currency={currency}
                      className={
                        row.countedInAccountId !== undefined
                          ? "text-muted-foreground font-mono"
                          : "font-mono"
                      }
                    />
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        ))
      )}
    </section>
  );
}

/**
 * The two sides of a balance sheet, with nothing on them but figures to open: what is owned and
 * what is owed. `logoFor` gives an account's bank; without it every account has the wallet.
 */
export function BalanceSheetSides({
  netWorth,
  sheet,
  logoFor,
}: {
  netWorth: NetWorth;
  sheet: BalanceSheet;
  logoFor?: (
    accountKey: number,
  ) =>
    { displayName?: string | null; logoUrl?: string | null } | null | undefined;
}) {
  const t = useTranslations("homeOverview.sheet");
  const currency = netWorth.currencyCode ?? "EUR";
  // Each row's mark: the bank's logo for an account (a wallet without one),
  // a briefcase for a portfolio, a building for a manually valued asset and a
  // receipt for a loan.
  const markFor: MarkFor = (type, row) => {
    const bank =
      type === "accounts" && row.recordId !== undefined
        ? logoFor?.(row.recordId)
        : undefined;
    return (
      <AccountMark
        className="size-6 rounded-md"
        logoUrl={bank?.logoUrl}
        label={bank?.displayName ?? row.label}
        fallbackIcon={
          type === "portfolios"
            ? Briefcase
            : type === "manualAssets"
              ? Building2
              : type === "loans"
                ? ReceiptText
                : undefined
        }
      />
    );
  };

  const countedInName: CountedInName = (accountKey) =>
    netWorth.rows?.find(
      (row) => row.key.startsWith("accounts:") && row.recordId === accountKey,
    )?.label;

  return (
    <div className="grid gap-12 lg:grid-cols-2 lg:gap-16">
      <Side
        id="sheet-own"
        title={t("own")}
        groups={sheet.own}
        total={sheet.ownTotal}
        currency={currency}
        markFor={markFor}
        countedInName={countedInName}
      />
      <Side
        id="sheet-owe"
        title={t("owe")}
        groups={sheet.owe}
        total={sheet.oweTotal}
        currency={currency}
        markFor={markFor}
        countedInName={countedInName}
      />
    </div>
  );
}

/**
 * What makes up net worth: each side of the balance sheet by kind, with its
 * total; a kind opens to the accounts, assets or loans in it.
 */
export function BalanceSheetSection({
  member = null,
}: {
  /** One member's balance sheet, or Shared's; null for the household's. */
  member?: MemberFilter;
} = {}) {
  const t = useTranslations("homeOverview.sheet");
  const { data, isPending, error, refetch } = useNetWorth(undefined, member);
  const { data: accountsData } = useAccounts();

  if (isPending) {
    return (
      <Section id="sheet-heading" title={t("title")} busy>
        <RowsSkeleton rows={6} />
      </Section>
    );
  }

  if (error) {
    return (
      <Section id="sheet-heading" title={t("title")}>
        <DataLoadError error={error} onRetry={() => void refetch()} />
      </Section>
    );
  }

  const netWorth = data.netWorth;
  const currency = netWorth.currencyCode ?? "EUR";
  const sheet = balanceSheet(
    netWorth,
    (accountsData?.accounts ?? []).map((account) => account.accountKey),
  );
  const accountsByKey = new Map(
    (accountsData?.accounts ?? []).map((account) => [
      account.accountKey,
      account,
    ]),
  );

  // The net worth hero carries the empty state and its action.
  if (sheet.own.length === 0 && sheet.owe.length === 0) return null;

  return (
    <Section id="sheet-heading" title={t("title")}>
      <PortfolioLinkSuggestion
        suggested={netWorth.suggestPortfolioLink === true}
      />
      {/* What could not be valued has no row here, so the sheet says so. */}
      <UnconvertedTotalWarning
        unconverted={netWorth.unconverted}
        currency={currency}
        variant="note"
        className="mb-4"
      />
      <BalanceSheetSides
        netWorth={netWorth}
        sheet={sheet}
        logoFor={(accountKey) =>
          accountsByKey.get(accountKey)?.accountFinancialInstitutionKey
        }
      />
    </Section>
  );
}
