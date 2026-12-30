"use client";

import type { Shortfall } from "@wondermoney/shared/account-shortfall";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import {
  ProjectedList,
  projectedRows,
} from "@/components/account/ProjectedTransactions";
import { Amount } from "@/components/ui/Amount";
import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import { useInspection } from "@/lib/analytics/useInspection";
import type { ForecastAccountSeries } from "@/lib/api/account/useAccountForecast";
import { usePrivacyMode } from "@/lib/privacy/usePrivacyMode";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";
import { useFormatShortDate } from "@/lib/utils/useFormatShortDate";

/** Mounted only on this account's detail page, keyed by its current shortfall. */
export function ForecastShortfall({
  series,
  shortfall: { point, expiresAt },
}: {
  series: ForecastAccountSeries;
  shortfall: Shortfall;
}) {
  const t = useTranslations("forecast");
  const formatDate = useFormatShortDate();
  const { hidden } = usePrivacyMode();
  const [dismissed, setDismissed] = useState(false);
  const [expired, setExpired] = useState<number>();
  useEffect(() => {
    const timer = setTimeout(
      () => setExpired(expiresAt),
      expiresAt - Date.now(),
    );
    return () => clearTimeout(timer);
  }, [expiresAt]);
  const visible = !hidden && !dismissed && expired !== expiresAt;
  const { offer, detail, request, close, dismiss: trackDismissal } = useInspection("forecast_shortfall", visible, expiresAt);
  if (!visible) return null;

  const date = formatDate(transactionDisplayDate(point.date), {
    alwaysShowYear: true,
  });
  const rows = projectedRows(
    series.projected,
    series.projectedInstallments,
  ).filter((row) => row.date <= point.date);
  return (
    <div className="mt-3 flex flex-col gap-1 text-sm">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-warning-text font-medium">
          {t("shortfall", { date })}
        </span>
        <Amount currency={series.currency} value={point.balance} />
      </p>
      <p className="text-muted-foreground">{t("estimate")}</p>
      <div ref={offer} className="flex flex-wrap items-center gap-x-2">
        <DrawerDialog
          closable
          onClose={close}
          title={t("through", { date })}
          description={t("notCounted")}
          trigger={
            <Button
              className="h-auto min-h-11 px-0 whitespace-normal"
              type="button"
              variant="link"
              onClick={request}
            >
              {t("review")}
            </Button>
          }
        >
          <ProjectedList rows={rows} listRef={rows.length ? detail : undefined} />
        </DrawerDialog>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            trackDismissal();
            setDismissed(true);
          }}
        >
          {t("dismiss")}
        </Button>
      </div>
    </div>
  );
}
