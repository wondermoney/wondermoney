"use client";

import { CircleAlert, CreditCard } from "lucide-react";
import { useTranslations } from "next-intl";

import { AccountMark } from "@/components/account/AccountMark";
import { Amount } from "@/components/ui/Amount";
import DataLoadError from "@/components/ui/DataLoadError";
import { Link } from "@/components/ui/Link";
import { RowsSkeleton, Section } from "@/components/ui/RuledSection";
import useAccounts from "@/lib/api/account/useAccounts";
import useCreditCardSummaries, {
  type CreditCardSummary,
} from "@/lib/api/account/useCreditCardSummaries";
import type { MemberFilter } from "@/lib/household/member-attribution";
import { useFormatShortDate } from "@/lib/utils/useFormatShortDate";

/** A statement date is a calendar day; read it as one, not as UTC midnight. */
const calendarDay = (iso: string) => {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, day);
};

/** The card's page, opened on its statements tab. */
const statementsHref = (accountKey: number) =>
  `/accounts/${accountKey}?tab=statements`;

function CardRow({
  card,
  logoUrl,
  institutionName,
}: {
  card: CreditCardSummary;
  logoUrl?: string | null;
  institutionName?: string | null;
}) {
  const t = useTranslations("homeOverview.creditCards");
  const formatShortDate = useFormatShortDate();
  const name = card.accountName ?? t("unnamed");
  const { openStatement, installments, unpaidStatement } = card;
  const date = (iso: string) => formatShortDate(calendarDay(iso));

  return (
    <li className="border-border grid grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1 border-b py-3">
      <AccountMark
        className="size-6 self-center rounded-md"
        logoUrl={logoUrl}
        label={institutionName ?? name}
        fallbackIcon={CreditCard}
      />
      <Link
        href={statementsHref(card.accountKey)}
        aria-label={t("view", { name })}
        className="text-foreground truncate text-sm font-medium hover:underline"
      >
        {name}
      </Link>
      <Amount
        value={openStatement.balance}
        currency={card.currency}
        className="font-mono text-sm"
      />
      <span className="text-muted-foreground col-start-2 col-end-4 text-sm">
        {t("open", {
          close: date(openStatement.periodEnd),
          due: date(openStatement.dueDate),
        })}
      </span>
      {installments.count > 0 ? (
        <span className="text-muted-foreground col-start-2 col-end-4 text-sm">
          {t.rich("installments", {
            count: installments.count,
            amount: () => (
              <Amount
                value={installments.amount}
                currency={card.currency}
                className="font-mono"
              />
            ),
          })}
        </span>
      ) : null}
      {unpaidStatement ? (
        <span
          className={
            unpaidStatement.status === "overdue"
              ? "text-destructive-text col-start-2 col-end-4 flex items-baseline gap-1 text-sm"
              : "text-muted-foreground col-start-2 col-end-4 text-sm"
          }
        >
          {unpaidStatement.status === "overdue" ? (
            <CircleAlert
              className="size-3.5 shrink-0 self-center"
              aria-hidden="true"
            />
          ) : null}
          <span>
            {t.rich(
              unpaidStatement.status === "overdue"
                ? "last-overdue"
                : "last-unpaid",
              {
                due: date(unpaidStatement.dueDate),
                amount: () => (
                  <Amount
                    value={unpaidStatement.balance}
                    currency={card.currency}
                    className="font-mono"
                  />
                ),
              },
            )}
          </span>
        </span>
      ) : null}
    </li>
  );
}

/**
 * Each credit card's month at a glance: what its open statement owes so far, when it closes and
 * is due, the installments in it, and the last statement while it is unpaid (overdue once past
 * its due date). Every card links to its statements tab.
 *
 * Renders nothing for a household with no card the viewer can see, so there is no empty section
 * to dismiss. `member` narrows it to the cards that member holds a part of, as the balance sheet
 * does; a statement's figures are never split.
 */
export function CreditCardsSection({
  member = null,
}: {
  /** One member's cards, or Shared's; null for every card the viewer sees. */
  member?: MemberFilter;
} = {}) {
  const t = useTranslations("homeOverview.creditCards");
  const { data: accountsData } = useAccounts();
  const accounts = accountsData?.accounts;
  // The accounts list (which Home loads anyway) says whether there is a card at all; without
  // one, Home asks nothing more and shows nothing.
  const hasCard = Boolean(
    accounts?.some((account) => account.creditCard && !account.closed),
  );
  const { data, isPending, error, refetch } = useCreditCardSummaries(member, {
    enabled: hasCard,
  });

  if (!hasCard) return null;

  if (isPending) {
    return (
      <Section id="credit-cards-heading" title={t("title")} busy>
        <RowsSkeleton rows={2} />
      </Section>
    );
  }

  if (error) {
    return (
      <Section id="credit-cards-heading" title={t("title")}>
        <DataLoadError error={error} onRetry={() => void refetch()} />
      </Section>
    );
  }

  if (data.creditCards.length === 0) return null;

  const byKey = new Map(
    (accounts ?? []).map((account) => [account.accountKey, account]),
  );

  return (
    <Section id="credit-cards-heading" title={t("title")}>
      <ul>
        {data.creditCards.map((card) => {
          const institution = byKey.get(card.accountKey)
            ?.accountFinancialInstitutionKey;
          return (
            <CardRow
              key={card.accountKey}
              card={card}
              logoUrl={institution?.logoUrl}
              institutionName={institution?.displayName}
            />
          );
        })}
      </ul>
    </Section>
  );
}
