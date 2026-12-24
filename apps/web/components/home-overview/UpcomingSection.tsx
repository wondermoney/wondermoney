"use client";

import { CreditCard, Landmark, ReceiptText } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import { DateBlock } from "@/components/ui/DateBlock";
import { Link } from "@/components/ui/Link";
import { RowsSkeleton, Section } from "@/components/ui/RuledSection";
import type { UpcomingPayment } from "@/lib/home/timeline";

const SHOWN = 6;

const ICON = {
  bill: ReceiptText,
  card: CreditCard,
  installment: CreditCard,
  loan: Landmark,
};

/** The next payments, soonest first: the day, what it is and how much. */
export function UpcomingSection({
  payments,
  busy,
  failed,
}: {
  payments: UpcomingPayment[];
  busy: boolean;
  /** A source did not load, so the list may be missing payments. */
  failed: boolean;
}) {
  const t = useTranslations("homeOverview.timeline");
  const [showAll, setShowAll] = useState(false);
  const more = payments.length - SHOWN;

  return (
    <Section
      id="upcoming-heading"
      title={t("next")}
      busy={busy}
      aside={<Link href="/accounts/recurring">{t("all-bills")}</Link>}
    >
      {busy ? (
        <RowsSkeleton rows={3} />
      ) : payments.length === 0 && !failed ? (
        <p className="text-muted-foreground text-sm">{t("next-empty")}</p>
      ) : (
        <ul className="divide-border divide-y">
          {(showAll ? payments : payments.slice(0, SHOWN)).map((payment) => {
            const Icon = ICON[payment.kind];
            const [year, month, day] = payment.day.split("-").map(Number);
            return (
              <li
                key={payment.key}
                className="flex items-center gap-3 py-3 first:pt-0"
              >
                <DateBlock
                  date={new Date(year, month - 1, day)}
                  tone={payment.overdue ? "overdue" : "default"}
                />
                <span
                  aria-hidden="true"
                  className="bg-primary/10 text-primary flex size-9 shrink-0 items-center justify-center rounded-lg"
                >
                  <Icon className="size-4.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <Link
                    href={payment.href}
                    className="text-foreground block truncate text-sm font-medium hover:underline"
                  >
                    {payment.name || t("kind.card")}
                  </Link>
                  <p className="text-muted-foreground truncate text-xs">
                    {t(`kind.${payment.kind}`)}
                    {payment.overdue ? (
                      <span className="text-destructive-text">
                        , {t("overdue")}
                      </span>
                    ) : null}
                  </p>
                </div>
                {payment.amount === null ? (
                  <span className="text-muted-foreground shrink-0 text-xs">
                    {t("amount-unknown")}
                  </span>
                ) : (
                  <Amount
                    value={payment.amount}
                    currency={payment.currency ?? undefined}
                    className="shrink-0 font-mono text-sm"
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!busy && more > 0 ? (
        <Button
          type="button"
          variant="link"
          className="mt-3 h-auto p-0 max-sm:min-h-11"
          aria-expanded={showAll}
          onClick={() => setShowAll((shown) => !shown)}
        >
          {showAll ? t("show-less") : t("show-more", { count: more })}
        </Button>
      ) : null}
      {failed ? (
        <p role="note" className="text-muted-foreground mt-3 text-sm">
          {t("next-partial")}
        </p>
      ) : null}
    </Section>
  );
}
