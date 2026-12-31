"use client";

import { type ReactNode, useMemo } from "react";

import { Table } from "@/components/ui/Table";
import type { RecurringItem } from "@/lib/api/recurring/useRecurringItems";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";
import { useFormatShortDate } from "@/lib/utils/useFormatShortDate";

import { RecurringAmountDisplay } from "./RecurringAmountDisplay";
import { RecurringItemActions } from "./RecurringItemActions";
import {
  RecurringStatusBadge,
  type RecurringStatusBadgeLabels,
} from "./RecurringStatusBadge";
import { RecurringTile } from "./RecurringTile";

export interface RecurringItemsTableLabels {
  merchant: ReactNode;
  amount: ReactNode;
  nextExpected: ReactNode;
  lastPaid: ReactNode;
  frequency: ReactNode;
  actions: ReactNode;
  confirmAction?: ReactNode;
  dismissAction?: ReactNode;
  markNotRecurringAction?: ReactNode;
  restoreAction?: ReactNode;
  editAction?: ReactNode;
  confirmActionLabel?: (merchant: string) => string;
  dismissActionLabel?: (merchant: string) => string;
  markNotRecurringActionLabel?: (merchant: string) => string;
  restoreActionLabel?: (merchant: string) => string;
  editActionLabel?: (merchant: string) => string;
  typeLabels: Record<RecurringItem["type"], string>;
  cadenceLabels: Record<RecurringItem["cadence"], string>;
  statusLabels: RecurringStatusBadgeLabels;
}

export interface RecurringItemsTableProps {
  items: RecurringItem[];
  getCurrencyCode: (item: RecurringItem) => string | undefined;
  getCategoryLabel: (item: RecurringItem) => string;
  labels: RecurringItemsTableLabels;
  onConfirm?: (recurringSeriesKey: number) => void | Promise<void>;
  onDismiss?: (recurringSeriesKey: number) => void | Promise<void>;
  onRestore?: (recurringSeriesKey: number) => void | Promise<void>;
  onEdit?: (recurringSeriesKey: number) => void;
  /** False on a payment of an account the person can only view: its row offers nothing. */
  canEditItem?: (item: RecurringItem) => boolean;
  isItemPending?: (recurringSeriesKey: number) => boolean;
}

const nextTime = (item: RecurringItem) =>
  item.nextExpectedAt
    ? transactionDisplayDate(item.nextExpectedAt).getTime()
    : Number.POSITIVE_INFINITY;

type CellContext = { row: { original: RecurringItem } };

/**
 * Every bill and subscription, the next one due first. A confirmed one is the
 * rule, so only the other states are named.
 */
export function RecurringItemsTable({
  items,
  getCurrencyCode,
  getCategoryLabel,
  labels,
  onConfirm,
  onDismiss,
  onRestore,
  onEdit,
  canEditItem = () => true,
  isItemPending,
}: RecurringItemsTableProps) {
  const formatShortDate = useFormatShortDate();
  const orderedItems = useMemo(
    () => [...items].sort((left, right) => nextTime(left) - nextTime(right)),
    [items],
  );

  // A date-only booking shows on its own date, anything else on its local day.
  const dateOf = (value: string | null | undefined) => {
    const date = value ? transactionDisplayDate(value) : null;
    return date && !Number.isNaN(date.getTime()) ? formatShortDate(date) : "—";
  };
  const kindOf = (item: RecurringItem) =>
    `${labels.typeLabels[item.type]}, ${getCategoryLabel(item)}`;
  const nameOf = (item: RecurringItem) => (
    <span className="flex min-w-0 items-center gap-2">
      <span className="text-foreground truncate text-sm font-medium">
        {item.displayName}
      </span>
      {item.status === "confirmed" ? null : (
        <RecurringStatusBadge
          status={item.status}
          confidenceScore={item.confidenceScore}
          labels={labels.statusLabels}
          className="shrink-0"
        />
      )}
    </span>
  );
  const actionsOf = (item: RecurringItem) =>
    canEditItem(item) ? (
      <RecurringItemActions
        status={item.status}
        recurringSeriesKey={item.recurringSeriesKey}
        pending={isItemPending?.(item.recurringSeriesKey) ?? false}
        confirmLabel={labels.confirmAction}
        dismissLabel={labels.dismissAction}
        markNotRecurringLabel={labels.markNotRecurringAction}
        restoreLabel={labels.restoreAction}
        confirmAriaLabel={labels.confirmActionLabel?.(item.displayName)}
        dismissAriaLabel={labels.dismissActionLabel?.(item.displayName)}
        markNotRecurringAriaLabel={labels.markNotRecurringActionLabel?.(
          item.displayName,
        )}
        restoreAriaLabel={labels.restoreActionLabel?.(item.displayName)}
        editLabel={labels.editAction}
        editAriaLabel={labels.editActionLabel?.(item.displayName)}
        onConfirm={onConfirm}
        onDismiss={onDismiss}
        onRestore={onRestore}
        onEdit={onEdit}
      />
    ) : null;
  const hasActions =
    Boolean(onConfirm || onDismiss || onRestore || onEdit) &&
    items.some(canEditItem);

  const columns = [
    {
      accessorKey: "displayName",
      header: () => labels.merchant,
      cell: ({ row: { original } }: CellContext) => (
        <div className="flex min-w-48 items-center gap-3">
          <RecurringTile item={original} />
          <div className="min-w-0">
            {nameOf(original)}
            <div className="text-muted-foreground truncate text-xs">
              {kindOf(original)}
            </div>
          </div>
        </div>
      ),
    },
    {
      accessorKey: "cadence",
      header: () => labels.frequency,
      cell: ({ row: { original } }: CellContext) =>
        labels.cadenceLabels[original.cadence],
    },
    {
      accessorKey: "lastSeenAt",
      header: () => labels.lastPaid,
      cell: ({ row: { original } }: CellContext) => (
        <span className="whitespace-nowrap">{dateOf(original.lastSeenAt)}</span>
      ),
    },
    {
      accessorKey: "nextExpectedAt",
      header: () => labels.nextExpected,
      cell: ({ row: { original } }: CellContext) => (
        <span className="whitespace-nowrap">
          {dateOf(original.nextExpectedAt)}
        </span>
      ),
    },
    {
      id: "amount",
      header: () => <div className="text-right">{labels.amount}</div>,
      cell: ({ row: { original } }: CellContext) => (
        <div className="text-right whitespace-nowrap">
          <RecurringAmountDisplay
            item={original}
            currencyCode={getCurrencyCode(original)}
          />
        </div>
      ),
    },
    ...(hasActions
      ? [
          {
            id: "actions",
            header: () => <span className="sr-only">{labels.actions}</span>,
            cell: ({ row: { original } }: CellContext) => (
              <div className="flex justify-end gap-2">
                {actionsOf(original)}
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <ul className="border-border divide-border divide-y border-y lg:hidden">
        {orderedItems.map((item) => (
          <li
            key={item.recurringSeriesKey}
            className="flex flex-col gap-3 py-4"
          >
            <div className="flex items-center gap-3">
              <RecurringTile item={item} />
              <div className="min-w-0 flex-1">
                {nameOf(item)}
                <p className="text-muted-foreground truncate text-xs">
                  {kindOf(item)}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <RecurringAmountDisplay
                  item={item}
                  currencyCode={getCurrencyCode(item)}
                  className="text-sm"
                />
                <p className="text-muted-foreground text-xs">
                  {labels.cadenceLabels[item.cadence]}
                </p>
              </div>
            </div>
            <dl className="text-muted-foreground flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs">
              <div className="flex gap-1">
                <dt>{labels.lastPaid}</dt>
                <dd className="text-foreground">{dateOf(item.lastSeenAt)}</dd>
              </div>
              <div className="flex gap-1">
                <dt>{labels.nextExpected}</dt>
                <dd className="text-foreground">
                  {dateOf(item.nextExpectedAt)}
                </dd>
              </div>
            </dl>
            {hasActions ? (
              <div className="flex flex-wrap gap-2 empty:hidden">
                {actionsOf(item)}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="max-lg:hidden">
        <Table
          // The shared table types its columns loosely; every caller casts.
          columns={columns as never}
          data={orderedItems}
          variant="ledger"
          withScrollAffordance
        />
      </div>
    </>
  );
}
