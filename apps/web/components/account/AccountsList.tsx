"use client";

import {
  Eye,
  Lock,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Trash,
  Users,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  AccountBalance,
  unconvertedAccountCurrencies,
} from "@/components/account/AccountBalance";
import AccountDeleteModal from "@/components/account/AccountDeleteModal";
import AccountEditSheet from "@/components/account/AccountEditSheet";
import { AccountMark } from "@/components/account/AccountMark";
import { AccountRecalculateDialog } from "@/components/account/AccountRecalculateDialog";
import AccountSyncBadge from "@/components/account/AccountSyncBadge";
import { MemberBadge } from "@/components/household/MemberBadge";
import { useFormatReportAmount } from "@/components/reports/primitives/useFormatReportAmount";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InspectorDrawer, PropertyList } from "@/components/ui/InspectorDrawer";
import { Colon } from "@/components/ui/Marks";
import { UnconvertedTotalWarning } from "@/components/ui/UnconvertedTotalWarning";
import { usePathname, useRouter } from "@/i18n/navigation";
import { canEditAccount } from "@/lib/account/account-access";
import {
  ACCOUNT_EDIT_PARAM,
  parseAccountEditParam,
} from "@/lib/account/account-edit-link";
import { accountEditSheetProps } from "@/lib/account/account-edit-sheet-props";
import type {
  Account,
  AccountsBalanceCompleteness,
} from "@/lib/api/account/useAccounts";
import { accountFxView } from "@/lib/fx/fx-status";
import { useHouseholdMembers } from "@/lib/household/useHouseholdMembers";
import { CurrencyMismatchError, sumMoney } from "@/lib/utils/money";

import { Amount } from "../ui/Amount";

export default function AccountsList({
  accounts,
  totalBalance: serverTotalBalance,
  currencyCode: serverCurrencyCode,
  completeness: serverCompleteness,
  showTotal = true,
}: {
  accounts: Account[];
  /** Viewer-currency total from `GET /v1/account`, when available. */
  totalBalance?: number | null;
  /** Viewer's currency code for `totalBalance`. */
  currencyCode?: string;
  /** Completeness of `totalBalance`, naming any accounts left out. */
  completeness?: AccountsBalanceCompleteness;
  /** Off where the page already leads with the total. */
  showTotal?: boolean;
}) {
  const t = useTranslations();
  const formatAmount = useFormatReportAmount();
  const router = useRouter();
  // Whose each account is, shown only when there is more than one person to tell apart.
  const showMembers = useHouseholdMembers().members.length > 1;

  const [accountData, setAccountData] = useState<Account | null>(null);
  const [editAccModalIsOpen, setEditAccModalIsOpen] = useState(false);
  const [deleteAccModalIsOpen, setDeleteAccModalIsOpen] = useState(false);
  const [recalculating, setRecalculating] = useState<{
    key: number;
    name: string;
  } | null>(null);
  const closeRecalculate = useCallback(() => setRecalculating(null), []);

  const editAccOpenModal = useCallback((account: Account) => {
    setAccountData(account);
    setEditAccModalIsOpen(true);
  }, []);

  // `?edit=<accountKey>` (the link in the email that tells an owner someone new sees their
  // account) opens that account's sheet once, then leaves the URL, so a refresh does not reopen it.
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const editLinkHandled = useRef(false);
  useEffect(() => {
    if (editLinkHandled.current) return;
    const key = parseAccountEditParam(searchParams.get(ACCOUNT_EDIT_PARAM));
    if (key === null) return;
    const account = accounts.find((candidate) => candidate.accountKey === key);
    if (!account) return;
    editLinkHandled.current = true;
    // Opened once from the URL, after the accounts arrive; the param leaves the URL just after.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- see above
    editAccOpenModal(account);
    const remaining = new URLSearchParams(searchParams.toString());
    remaining.delete(ACCOUNT_EDIT_PARAM);
    const query = remaining.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
  }, [accounts, editAccOpenModal, pathname, router, searchParams]);

  const deleteAccOpenModal = useCallback((account: Account) => {
    setAccountData(account);
    setDeleteAccModalIsOpen(true);
  }, []);

  /*
   * Each balance is in its owner's currency, and household members can keep
   * different ones. Prefer the viewer-currency total converted by the API,
   * labelled with the currency it names; without it (standalone list or older
   * API), sum the balances only when they share one owner currency, and label
   * the sum with it. Never the first account's currency: it may be another
   * member's, and the figure is not in it.
   */
  const ownerCurrencies = new Set(
    accounts.map((account) => account.accountOwnerAppuserKey.currencyKey.code),
  );
  const userCurrency: string | null =
    serverCurrencyCode ??
    (ownerCurrencies.size === 1 ? [...ownerCurrencies][0] : null);
  const useServerTotal =
    serverTotalBalance !== undefined && serverCurrencyCode !== undefined;
  const total: AccountsTotal = useServerTotal
    ? serverTotalBalance === null
      ? { kind: "incomplete" }
      : { amount: serverTotalBalance, kind: "total" }
    : userCurrency === null
      ? accounts.length > 0
        ? { kind: "mixed-currencies" }
        : { amount: 0, kind: "total" }
      : totalInCurrency(accounts, userCurrency);
  const totalBalance = total.kind === "total" ? total.amount : null;
  const totalUnconverted = useServerTotal
    ? serverCompleteness && !serverCompleteness.isComplete
      ? {
          count: serverCompleteness.unconvertedAccounts,
          currencies: serverCompleteness.unconvertedCurrencies,
        }
      : undefined
    : total.kind === "incomplete"
      ? {
          count: 0,
          currencies: unconvertedAccountCurrencies(accounts),
        }
      : undefined;

  /*
   * § 9 `InspectorDrawer` (D1) — inspect a row without leaving the list.
   *
   * Clicking an account does not push `/accounts/{id}` immediately: that is the
   * pattern the archetype exists to replace, a full navigation to answer "what
   * is the IBAN on this one again?". The drawer answers that in place.
   *
   * Navigation is kept, not removed — unlike transactions, an account has a real
   * detail route with charts and its own transaction list, so the drawer carries
   * a primary action through to it rather than pretending to be it.
   */
  const [inspectedAccount, setInspectedAccount] = useState<Account | null>(
    null,
  );

  const renderRow = (account: Account) => {
    const name = account.accountName ?? t("unknown");
    return (
      <div
        key={account.accountKey}
        onClick={() => setInspectedAccount(account)}
        className="hover:bg-muted/50 -mx-2 flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-3 transition-colors"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
          <AccountMark account={account} label={name} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-foreground min-w-0 text-sm font-medium">
                {name}
              </p>
              {showMembers && account.attribution ? (
                <MemberBadge
                  appuserKey={account.attribution.appuserKey}
                  displayName={account.attribution.displayName}
                />
              ) : null}
              {account.isPrivate && (
                <Lock
                  className="text-muted-foreground size-3"
                  aria-label={t("account-private")}
                />
              )}
              {!canEditAccount(account) && (
                <Eye
                  className="text-muted-foreground size-3"
                  aria-label={t("accountSharing.view-only")}
                />
              )}
            </div>
            <div className="text-muted-foreground flex min-w-0 items-center gap-2 text-xs">
              {!account.isOwnedByViewer && account.ownerFirstName && (
                <span className="flex items-center gap-1">
                  <Users className="h-2.5 w-2.5" />
                  {t("shared-by", { name: account.ownerFirstName })}
                </span>
              )}
              {!account.isOwnedByViewer &&
                account.ownerFirstName &&
                account.accountFinancialInstitutionKey?.displayName && (
                  <span
                    aria-hidden="true"
                    className="bg-border h-3 w-px shrink-0"
                  />
                )}
              {account.accountFinancialInstitutionKey?.displayName && (
                <span className="min-w-0 truncate">
                  {account.accountFinancialInstitutionKey.displayName}
                </span>
              )}
              {/* A connection up to date says nothing here: the page's lead dates
                  the total, and the drawer dates each account. */}
              {account.source === "open_banking" &&
                (Boolean(account.bankUnavailableSince) ||
                  (account.syncStatus?.staleness ?? "fresh") !== "fresh") && (
                  <>
                    {account.accountFinancialInstitutionKey?.displayName && (
                      <span
                        aria-hidden="true"
                        className="bg-border h-3 w-px shrink-0"
                      />
                    )}
                    <AccountSyncBadge
                      syncStatus={account.syncStatus}
                      refreshedAt={account.refreshedAt}
                      bankUnavailableSince={account.bankUnavailableSince}
                      className="min-w-0"
                    />
                  </>
                )}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div className="shrink-0 text-right">
            {/* A balance is a level: not coloured by its sign, and a
                missing one is an em-dash rather than a sentence in the
                column the eye scans. DESIGN.md § 9 rules 1–3. */}
            <AccountBalance
              account={account}
              className="font-mono text-sm font-medium"
            />
            {account.accountOwnerAppuserKey.currencyKey.code !==
              account.currencyKey.code &&
              accountFxView(account).status !== "missing" && (
                <p className="text-muted-foreground font-mono text-xs">
                  <Amount
                    value={account.balance}
                    currency={account.currencyKey.code}
                    className="font-mono text-xs"
                  />
                </p>
              )}
            {account.appuserCurrencyAvailableBalance !== null &&
              account.appuserCurrencyBalance !== null &&
              account.appuserCurrencyAvailableBalance !==
                account.appuserCurrencyBalance && (
                <p className="text-muted-foreground text-xs">
                  {t("available")}
                  <Colon />{" "}
                  <span className="font-mono">
                    <Amount
                      value={account.appuserCurrencyAvailableBalance}
                      currency={account.accountOwnerAppuserKey.currencyKey.code}
                    />
                  </span>
                </p>
              )}
          </div>
          {canEditAccount(account) ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  className="size-8 shrink-0 p-0 max-sm:size-11"
                  data-testid={`account-menu-${account.accountKey}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="sr-only">{t("open-menu")}</span>
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  data-testid="account-edit"
                  className="flex items-center gap-2"
                  onClick={(e) => {
                    e.stopPropagation();
                    editAccOpenModal(account);
                  }}
                >
                  <Pencil className="size-4" /> {t("edit")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="flex items-center gap-2"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRecalculating({
                      key: account.accountKey,
                      name: account.accountName ?? t("unknown"),
                    });
                  }}
                >
                  <RefreshCw className="size-4" />{" "}
                  {t("accountRecalculate.menu-item")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="text-destructive-text flex items-center gap-2"
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteAccOpenModal(account);
                  }}
                >
                  <Trash className="size-4" /> {t("delete")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            // A view-only account has nothing to edit, delete or recalculate; the gap keeps the
            // balances in line with the rows that have a menu.
            <span
              aria-hidden="true"
              className="size-8 shrink-0 max-sm:size-11"
            />
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <div className="divide-border divide-y">{accounts.map(renderRow)}</div>
      {showTotal ? (
        <div className="border-border flex items-center justify-between border-t py-3">
          <span className="text-muted-foreground text-sm font-medium">
            {t("total")}
          </span>
          <span className="text-foreground flex items-center gap-2 font-mono text-sm font-semibold">
            {totalBalance !== null
              ? formatAmount(totalBalance, userCurrency ?? undefined)
              : total.kind === "mixed-currencies"
                ? t("total-balance-mixed-currencies")
                : t("total-balance-incomplete")}
            {/* A balance with no exchange rate is why a total is partial or missing. */}
            {totalUnconverted && userCurrency ? (
              <UnconvertedTotalWarning
                unconverted={totalUnconverted}
                currency={userCurrency}
              />
            ) : null}
          </span>
        </div>
      ) : null}

      <InspectorDrawer
        open={inspectedAccount !== null}
        onOpenChange={(open) => {
          if (!open) setInspectedAccount(null);
        }}
        objectType={t("account")}
        title={inspectedAccount?.accountName ?? t("unknown")}
        subtitle={
          inspectedAccount?.accountFinancialInstitutionKey?.displayName ??
          undefined
        }
        badges={
          <>
            {inspectedAccount?.isPrivate ? (
              <Badge variant="secondary">{t("private-account")}</Badge>
            ) : null}
            {inspectedAccount && !canEditAccount(inspectedAccount) ? (
              <Badge variant="secondary">{t("accountSharing.view-only")}</Badge>
            ) : null}
            {inspectedAccount &&
            (inspectedAccount.syncStatus || inspectedAccount.refreshedAt) ? (
              <AccountSyncBadge
                syncStatus={inspectedAccount.syncStatus}
                refreshedAt={inspectedAccount.refreshedAt}
                bankUnavailableSince={inspectedAccount.bankUnavailableSince}
              />
            ) : null}
          </>
        }
        actions={
          inspectedAccount ? (
            <Button
              onClick={() => {
                const key = inspectedAccount.accountKey;
                setInspectedAccount(null);
                router.push(`/accounts/${key}`);
              }}
            >
              {t("account-details")}
            </Button>
          ) : null
        }
      >
        {inspectedAccount ? (
          <PropertyList
            items={[
              {
                key: "balance",
                label: t("balance"),
                value: <AccountBalance account={inspectedAccount} />,
              },
              {
                key: "available",
                label: t("available"),
                value: (
                  <Amount
                    value={inspectedAccount.appuserCurrencyAvailableBalance}
                    currency={
                      inspectedAccount.accountOwnerAppuserKey?.currencyKey
                        ?.code ?? userCurrency
                    }
                  />
                ),
              },
            ]}
          />
        ) : null}
      </InspectorDrawer>

      {recalculating && (
        <AccountRecalculateDialog
          accountKey={recalculating.key}
          accountName={recalculating.name}
          onClose={closeRecalculate}
        />
      )}

      {/* Edit / Delete modals */}
      {accountData && (
        <>
          <AccountEditSheet
            {...accountEditSheetProps(accountData)}
            isOpen={editAccModalIsOpen}
            onOpenChange={(open) => {
              if (!open) {
                setEditAccModalIsOpen(false);
                setAccountData(null);
              }
            }}
          />
          <AccountDeleteModal
            isOpen={deleteAccModalIsOpen}
            closeModal={() => {
              setDeleteAccModalIsOpen(false);
              setAccountData(null);
            }}
            accountName={accountData.accountName ?? t("unknown")}
            accountKey={accountData.accountKey.toString()}
          />
        </>
      )}
    </>
  );
}

type AccountsTotal =
  | { amount: number; kind: "total" }
  | { kind: "incomplete" }
  | { kind: "mixed-currencies" };

function totalInCurrency(accounts: Account[], currency: string): AccountsTotal {
  try {
    const amount = sumMoney(
      accounts.map((account) => ({
        amount: account.appuserCurrencyBalance,
        currency: account.accountOwnerAppuserKey.currencyKey.code,
      })),
      currency,
    );
    return amount === null ? { kind: "incomplete" } : { amount, kind: "total" };
  } catch (error) {
    if (error instanceof CurrencyMismatchError) {
      return { kind: "mixed-currencies" };
    }
    throw error;
  }
}
