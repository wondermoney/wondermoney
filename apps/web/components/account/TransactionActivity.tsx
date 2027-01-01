"use client";

import { formatDistanceToNow } from "date-fns";
import {
  ArrowRightLeft,
  Ban,
  CircleAlert,
  Copy,
  Pencil,
  Plus,
  Scale,
  Tag,
  Trash2,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ComponentType } from "react";

import DataLoadError from "@/components/ui/DataLoadError";
import { isTransferType } from "@/lib/account/transaction-transfer";
import useTransactionHistory, {
  type TransactionAuditActorType,
  type TransactionAuditEventType,
  type TransactionHistoryEntry,
} from "@/lib/api/account/useTransactionHistory";
import { getDateFnsLocale } from "@/lib/utils/dateFnsLocale";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";
import { useFormatShortDate } from "@/lib/utils/useFormatShortDate";

const EVENT_CONFIG: Record<
  TransactionAuditEventType,
  { icon: ComponentType<{ className?: string }>; labelKey: string }
> = {
  balance_recalc: { icon: Scale, labelKey: "transaction-activity-balance" },
  categorized: { icon: Tag, labelKey: "transaction-activity-recategorized" },
  created: { icon: Plus, labelKey: "transaction-activity-created" },
  dedup_skipped: { icon: Copy, labelKey: "transaction-activity-deduped" },
  pending_expired: { icon: Ban, labelKey: "transaction-activity-expired" },
  pending_promoted: {
    icon: ArrowRightLeft,
    labelKey: "transaction-activity-promoted",
  },
  soft_deleted: { icon: Trash2, labelKey: "transaction-activity-deleted" },
  system_edit: { icon: Pencil, labelKey: "transaction-activity-updated" },
  // The label names what changed: see `editedLabelKey`.
  user_edit: { icon: Pencil, labelKey: "transaction-activity-updated" },
};

const AMOUNT_FIELDS = ["editedSettlementAmount", "settlementAmount"];

/** The changes that have a name of their own in the log, in the order they win over each other. */
const EDITED_FIELDS: [field: string, labelKey: string][] = [
  ["transferDestination", "transaction-activity-destination"],
  ["splits", "transaction-activity-split"],
  ["tagKeys", "transaction-activity-tags"],
  ["notes", "transaction-activity-note"],
  ["description", "transaction-activity-description"],
  ["attribution", "transaction-activity-spent-by"],
  // Only ever set by hand: a split that takes the mark away is named above.
  ["reviewed", "transaction-activity-reviewed"],
];

/** What a person's edit changed, from the fields stored with it. */
function editedLabelKey({ changes, source }: TransactionHistoryEntry): string {
  const moved = (field: string) => {
    const change = changes?.[field];
    return change !== undefined && change.from !== change.to;
  };
  // An amount that changed rescales the split of its payment, which is logged beside it from the same source.
  if (
    AMOUNT_FIELDS.some(moved) ||
    (source === "transaction-amount-edit" && !changes?.splits)
  )
    return "transaction-activity-edited";
  const type = changes?.transactionTypeKey;
  const isTransfer = (name: unknown) =>
    isTransferType(typeof name === "string" ? name : null);
  if (type && isTransfer(type.from) !== isTransfer(type.to))
    return isTransfer(type.to)
      ? "transaction-activity-transfer"
      : "transaction-activity-not-transfer";
  if (moved("hidden"))
    return changes?.hidden?.to
      ? "transaction-activity-hidden"
      : "transaction-activity-shown";
  return (
    EDITED_FIELDS.find(([field]) => changes?.[field])?.[1] ??
    "transaction-activity-updated"
  );
}

function actorKey(actorType: TransactionAuditActorType): string {
  return actorType === "user"
    ? "transaction-activity-by-you"
    : "transaction-activity-automatic";
}

/** "by you", "automatically", or, for a change a household rule made, which rule. */
function actorLabel(
  entry: TransactionHistoryEntry,
  t: ReturnType<typeof useTranslations>,
  locale: string,
): string {
  if (entry.source !== "rule") return t(actorKey(entry.actorType));
  const names = (entry.rules ?? []).map((rule) => rule.name);
  if (names.length === 0) return t("transaction-activity-by-a-rule");
  return t("transaction-activity-by-rule", {
    count: names.length,
    names: new Intl.ListFormat(locale, { type: "conjunction" }).format(names),
  });
}

/**
 * Per-transaction activity log — the antidote to "my edits disappeared". Shows created /
 * recategorized / edited / promoted-from-pending / expired, with who and when.
 */
export default function TransactionActivity({
  transactionId,
}: {
  transactionId: number;
}) {
  const t = useTranslations();
  const { data, error, isLoading, isError, refetch } =
    useTransactionHistory(transactionId);

  return (
    <section aria-label={t("transaction-activity-title")} className="mt-2">
      <h3 className="text-muted-foreground mb-2 text-xs font-medium">
        {t("transaction-activity-title")}
      </h3>
      {isLoading ? (
        <div
          className="space-y-2"
          aria-busy="true"
          aria-label={t("transaction-activity-title")}
        >
          {Array.from({ length: 2 }).map((_, index) => (
            <div key={index} className="bg-muted h-6 animate-pulse rounded motion-reduce:animate-none" />
          ))}
        </div>
      ) : isError ? (
        <DataLoadError
          description={t("server-error")}
          error={error}
          onRetry={() => void refetch()}
        />
      ) : !data || data.history.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          {t("transaction-activity-empty")}
        </p>
      ) : (
        <ol role="list" className="space-y-3">
          {data.history.map((entry) => (
            <ActivityRow key={entry.transactionAuditLogKey} entry={entry} />
          ))}
        </ol>
      )}
    </section>
  );
}

function ActivityRow({ entry }: { entry: TransactionHistoryEntry }) {
  const t = useTranslations();
  const locale = useLocale();
  const formatShortDate = useFormatShortDate();
  const config = EVENT_CONFIG[entry.eventType];
  const Icon = config?.icon ?? CircleAlert;
  const matched = entry.source === "transaction-match";
  const { bankTransactionDate, transactionDate } = entry.changes ?? {};
  const dated =
    entry.source === "transaction-date-edit" &&
    (transactionDate !== undefined || bankTransactionDate !== undefined);
  const label = matched
    ? t("transactionMatch.activity")
    : dated
      ? t("transaction-activity-dated")
      : config
        ? t(
            entry.eventType === "user_edit"
              ? editedLabelKey(entry)
              : config.labelKey,
          )
        : entry.eventType;
  // The date typed by hand, unless it stayed: the bank's is then kept beside it.
  const keptDate =
    bankTransactionDate?.to != null &&
    transactionDate?.from === transactionDate?.to;
  const enteredDate = matched && !keptDate && transactionDate?.from;

  return (
    <li className="flex items-start gap-3 text-sm">
      <span className="bg-muted text-muted-foreground mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full">
        <Icon className="size-3" aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="text-foreground leading-tight">
          {label}{" "}
          <span className="text-muted-foreground">
            {actorLabel(entry, t, locale)}
          </span>
        </p>
        {typeof enteredDate === "string" ? (
          <p className="text-muted-foreground text-xs">
            {t("transactionMatch.activity-date", {
              date: formatShortDate(transactionDisplayDate(enteredDate), {
                alwaysShowYear: true,
              }),
            })}
          </p>
        ) : null}
        <time
          dateTime={entry.createdAt}
          className="text-muted-foreground text-xs"
        >
          {formatDistanceToNow(new Date(entry.createdAt), {
            addSuffix: true,
            locale: getDateFnsLocale(locale),
          })}
        </time>
      </div>
    </li>
  );
}
