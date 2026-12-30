"use client";

import { chargeReviews } from "@wondermoney/shared/recurring-review";
import { useTranslations } from "next-intl";

import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import { Section } from "@/components/ui/RuledSection";
import { useInspection } from "@/lib/analytics/useInspection";
import type { Account } from "@/lib/api/account/useAccounts";
import type { RecurringItem } from "@/lib/api/recurring/useRecurringItems";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";
import { useDismissibleActivation } from "@/lib/utils/useDismissibleActivation";
import { useFormatShortDate } from "@/lib/utils/useFormatShortDate";
import { useHydrated } from "@/lib/utils/useHydrated";

import { RecurringAmountDisplay } from "./RecurringAmountDisplay";
import { RecurringTile } from "./RecurringTile";

export function RecurringChargeReviews({
  items,
  accounts,
}: {
  items: RecurringItem[];
  accounts: Account[];
}) {
  const { hidden } = usePrivacyMode();
  const hydrated = useHydrated();
  if (hidden || !hydrated) return null;
  const reviews = chargeReviews(items, accounts);
  return reviews.reduceRight<React.ReactNode>(
    (next, review) => (
      <Review key={review.change.id} review={review}>
        {next}
      </Review>
    ),
    null,
  );
}

function Review({
  review,
  children,
}: {
  review: ReturnType<typeof chargeReviews<RecurringItem>>[number];
  children: React.ReactNode;
}) {
  const { accountName, change, item } = review;
  const { isDismissed, dismiss } = useDismissibleActivation(
    `charge-change.${change.id}`,
    Number.MAX_SAFE_INTEGER,
  );
  const t = useTranslations("recurring");
  const formatDate = useFormatShortDate();
  const { offer, detail, request, close, dismiss: trackDismissal } = useInspection("recurring_change", !isDismissed);
  if (isDismissed) return children;

  const date = (value: string) =>
    formatDate(transactionDisplayDate(value), { alwaysShowYear: true });
  const payments = (
    <dl className="grid gap-2 text-sm">
      {(
        [
          ["latestCharge", change.latest],
          ["previousCharge", change.previous],
        ] as const
      ).map(([label, payment]) => (
        <div
          key={label}
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1"
        >
          <dt>
            {t(label)}{" "}
            <time
              className="text-muted-foreground block font-mono text-xs"
              dateTime={payment.date}
            >
              {date(payment.date)}
            </time>
          </dt>
          <dd>
            <Amount value={payment.amount} currency={change.currency} />
          </dd>
        </div>
      ))}
    </dl>
  );
  return (
    <Section id="recurring-change" title={t("chargeChanged")}>
      <div className="grid max-w-lg gap-4 text-sm">
        <div className="flex items-center gap-3">
          <RecurringTile item={item} />
          <p className="min-w-0 font-medium wrap-anywhere">
            {item.displayName}
          </p>
        </div>
        {payments}
        <div ref={offer} className="flex flex-wrap items-center gap-2">
          <DrawerDialog
            closable
            onClose={close}
            contentClassName="wrap-anywhere md:max-w-lg"
            title={item.displayName}
            description={[accountName, t(item.type), t(item.cadence)]
              .filter(Boolean)
              .join(" · ")}
            trigger={
              <Button type="button" className="px-0" variant="link" onClick={request}>
                {t("viewSeries")}
              </Button>
            }
          >
            <div className="grid gap-4 text-sm">
              {payments}
              <dl ref={detail} className="grid gap-2 border-t pt-4">
                <div className="flex flex-wrap justify-between gap-2">
                  <dt>{t("expectedCharge")}</dt>
                  <dd>
                    <RecurringAmountDisplay
                      item={item}
                      currencyCode={item.currency?.code}
                    />
                  </dd>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <dt>{t("nextExpected")}</dt>
                  <dd className="font-mono">
                    {item.nextExpectedAt ? date(item.nextExpectedAt) : "—"}
                  </dd>
                </div>
              </dl>
            </div>
          </DrawerDialog>
          <Button type="button" variant="ghost" onClick={() => {
            trackDismissal();
            dismiss();
          }}>
            {t("dismissChange")}
          </Button>
        </div>
      </div>
    </Section>
  );
}
