"use client";

import { AlertCircle } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { z } from "zod";

import { Link } from "@/components/ui/Link";
import { cn } from "@/lib/utils";

const unavailableDate = z.iso.datetime();

export function AccountBankUnavailable({
  bankUnavailableSince,
  canReview = false,
  className,
}: {
  canReview?: boolean;
  bankUnavailableSince?: string | null;
  className?: string;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const since = unavailableDate.safeParse(bankUnavailableSince);
  if (!since.success) return null;
  return (
    <p
      className={cn(
        "text-warning-text flex items-start gap-1 text-xs font-medium",
        className,
      )}
      data-testid="account-bank-unavailable"
    >
      <AlertCircle className="mt-px size-3 shrink-0" aria-hidden />
      <span className="flex min-w-0 flex-col items-start gap-1">
        {t("account-bank-unavailable", {
          date: format.dateTime(new Date(since.data), { dateStyle: "medium" }),
        })}
        {canReview ? (
          <Link
            href="/settings?tab=connections"
            prefetch={false}
            className="text-primary inline-flex min-h-11 items-center text-sm underline-offset-4 hover:underline"
          >
            {t("review-bank-connections")}
          </Link>
        ) : (
          <span>{t("account-bank-unavailable-help")}</span>
        )}
      </span>
    </p>
  );
}

export default AccountBankUnavailable;
