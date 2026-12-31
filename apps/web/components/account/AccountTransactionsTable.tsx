"use client";
import {
  Copy,
  Filter,
  Info,
  Landmark,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Split,
  Trash2,
  X,
} from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import React, {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { DateRange } from "react-day-picker";
import { toast } from "sonner";

import { MemberBadge } from "@/components/household/MemberBadge";
import { useRuleSuggestionPrompt } from "@/components/rules/useRuleSuggestionPrompt";
import { CategoryTile } from "@/components/ui/CategoryTile";
import DatePickerRange from "@/components/ui/DatePickerRange";
import { IconTile } from "@/components/ui/IconTile";
import { Colon } from "@/components/ui/Marks";
import { Table } from "@/components/ui/Table";
import {
  type ColumnDef,
  createColumnHelper,
  type Row,
  type Table as TableType,
} from "@/components/ui/Table/features";
import { useRouter } from "@/i18n/navigation";
import { accountAccessErrorKey } from "@/lib/account/access-error-messages";
import { bankWaitAnswer } from "@/lib/account/bank-wait";
import { dayBreaks, distinctMerchant, monthBreaks } from "@/lib/account/ledger";
import { isOpeningBalance } from "@/lib/account/real-transactions";
import { needsReview } from "@/lib/account/transaction-match";
import { effectiveAmount } from "@/lib/account/transaction-reimbursement";
import { transactionTitle, transferTitle } from "@/lib/account/transaction-title";
import {
  isTransferType,
  transferDestinationName,
} from "@/lib/account/transaction-transfer";
import {
  MERCHANT_FILTER_MAX_LENGTH,
  type MerchantFilter,
  useMerchantFilterText,
} from "@/lib/account/useMerchantFilter";
import { track } from "@/lib/analytics/track";
import { useEditTransactionCategory } from "@/lib/api/account/useEditTransaction";
import { useSetOpeningBalance } from "@/lib/api/account/useSetOpeningBalance";
import {
  type Transaction,
  type TransactionListFilter,
  transactionSelectionFilter,
} from "@/lib/api/account/useTransactions";
import { isSplitTransaction } from "@/lib/api/account/useTransactionSplits";
import type { Category } from "@/lib/api/category/useCategories";
import {
  isDemoReadOnlyError,
  isHouseholdReadOnlyError,
} from "@/lib/api/errors";
import useTags from "@/lib/api/tag/useTags";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import { transactionFxView } from "@/lib/fx/fx-status";
import { useHouseholdMembers } from "@/lib/household/useHouseholdMembers";
import { cn } from "@/lib/utils";
import { transactionDisplayDate } from "@/lib/utils/transaction-date";
import { useFormatShortDate } from "@/lib/utils/useFormatShortDate";
import { useBreakpoint } from "@/lib/utils/useTailwindBreakpoints";

import {
  getAllCategories,
  getCategoryTranslationKey,
} from "../../lib/utils/categories";
import CategorySelect, { CategoryCellContent } from "../CategorySelect";
import { TransactionSharedBadge } from "../expense-group/TransactionSharedBadge";
import FundTransactionFromGoalDialog from "../goals/FundTransactionFromGoalDialog";
import { InstallmentBadge } from "../installments/InstallmentBadge";
import { TransactionInstallmentLinkAction } from "../installments/TransactionInstallmentLink";
import { MerchantAvatar } from "../merchant/MerchantAvatar";
import { MerchantDetails } from "../merchant/MerchantDetails";
import { TagChipList } from "../tags/TagChip";
import { Amount } from "../ui/Amount";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { ComboBoxMulti } from "../ui/combobox-multi";
import { DrawerDialog } from "../ui/dialog-responsive";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { FilterChip, FilterChipBar } from "../ui/FilterChip";
import { Input } from "../ui/input";
import { InspectorDrawer, PropertyList } from "../ui/InspectorDrawer";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "../ui/sheet";
import { Switch } from "../ui/switch";
import CellNumeric from "../ui/Table/Cell/CellNumeric";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../ui/tooltip";
import AccountTransactionDeleteModal from "./AccountTransactionDeleteModal";
import {
  AccountTransactionEditSheet,
  type FundGoalTransactionRequest,
} from "./AccountTransactionEditSheet";
import {
  bankWaitAnswerKey,
  BankWaitBadge,
  BankWaitMenuItem,
  BankWaitStatus,
  useBankWaitAnswer,
} from "./BankWait";
import { LedgerDateCell, LedgerMonthLabel } from "./LedgerCells";
import { OpeningBalanceDetails } from "./OpeningBalanceDetails";
import { ReviewCategoryPicker } from "./ReviewCategoryPicker";
import { TransactionAmount, transactionDisplayAmount } from "./TransactionAmount";
import { TransactionLoanRepaymentInfo } from "./TransactionLoanRepaymentInfo";
import { TransactionMatchBadge } from "./TransactionMatchBadge";
import { TransactionMatchDialog } from "./TransactionMatchDialog";
import {
  TransactionReimbursementBadge,
  TransactionReimbursementLinksList,
} from "./TransactionReimbursementBadge";
import TransactionReviewControl from "./TransactionReviewControl";
import {
  TransactionSplitLinesList,
  TransactionSplitSummary,
  useSplitCategoryLabel,
  useSplitSummaryLabel,
} from "./TransactionSplitLines";

interface AccountTransactionTableProps {
  transactions: Transaction[];
  categories: Category[];
  /**
   * Every account the account filter offers. The filter is applied by the server over the
   * whole range, so the choices must not be only the accounts on the loaded rows.
   */
  accountChoices?: { accountKey: number; accountName: string | null }[];
  /** Every transaction type (`TransactionType.name`) the type filter offers, for the same reason. */
  transactionTypeChoices?: string[];
  showUnreviewedOnly?: boolean;
  showHiddenTransactions?: boolean;
  onShowHiddenTransactionsChange?: (value: boolean) => void;
  transactionDateRange?: DateRange;
  setTransactionDateRange?: (dataRange?: DateRange) => void;
  withAccountFilter?: boolean;
  /** False where every row is of the one account the page is about. */
  withAccountName?: boolean;
  withFilters?: boolean;
  spendingReview?: boolean;
  withPagination?: boolean;
  paginationBoundsKnown?: boolean;
  paginationDataReady?: boolean;
  withSelectRow?: boolean;
  withMultiSelectRow?: boolean;
  withRowActions?: boolean;
  footerActions?: React.ReactNode;
  sticky?: boolean;
  /**
   * `ledger` is the Direction A transactions page: a date column that marks
   * each month's first row, the merchant folded into the description's second
   * line, a "Needs review" word on unreviewed rows, and each account's running
   * balance beside its figures when the page is about one account. Filters, selection, review,
   * editing and row actions are the same in both layouts.
   */
  layout?: "default" | "ledger";
  /**
   * `total` from the transactions endpoint: rows matching the filters
   * the *server* applied, before its `limit`.
   *
   * Counting the rows the footer holds would make a 500-row page of an 8,623
   * row range say "500 results". Trustworthy only when the server applied every
   * active filter — see `onServerFiltersChange`.
   */
  serverTotal?: number;
  /**
   * Opt into server-side filtering.
   *
   * Filtering account, type, category and needs-review here, in the browser, over the rows
   * already loaded means filtering a year by one category filters whichever page came back —
   * silently, with no way for the user to tell "nothing matched" from "not in this page".
   *
   * Supplying this callback means the parent forwards these to `useTransactions`, so the table
   * stops filtering them locally and lets the refetch do it. Omit it and the table keeps filtering
   * in the browser, which is still correct for a caller whose data source has no such parameters —
   * the per-account page uses `/v1/account/:accountId/transaction`, which does not take them.
   */
  onServerFiltersChange?: (filters: {
    accountKeys: string[];
    categoryKeys: string[];
    needsReview: boolean;
    tagKeys: string[];
    transactionTypes: string[];
  }) => void;
  /**
   * The merchant filter, kept by a page that sends it to the endpoint (`useMerchantFilter`).
   * Without it the table offers none: the loaded rows alone would not answer it.
   */
  merchantFilter?: MerchantFilter;
  /**
   * The list request's own filters, when the server applied every one of them
   * (`onServerFiltersChange`). With it, selecting a whole page offers "Select
   * all N matching", whose bulk actions send these filters instead of ids.
   */
  selectionFilter?: TransactionListFilter;
  /**
   * Accounts the person can only view (`myAccess: "read"`), by `accountKey`. Their rows keep
   * every fact but lose the edit actions: no menu, no category picker, no edit in the
   * inspector, and they cannot be selected for a bulk change.
   */
  readOnlyAccountKeys?: ReadonlySet<number>;
  /** Every row the page loaded, when the table lists only some: their details can be opened too. */
  loadedTransactions?: Transaction[];
  /**
   * The transaction whose details are open, for a page that opens one from elsewhere on it. Without
   * it the table keeps this itself.
   */
  inspectedTransaction?: Transaction | null;
  /** That page's state setter. One that changes between renders would rebuild every row. */
  onInspectedTransactionChange?: Dispatch<SetStateAction<Transaction | null>>;
}

/** Money in is green, beside its plus; money out, and an opening balance, stay plain. */
const moneyInClass = (transaction: Transaction) =>
  !isOpeningBalance(transaction) &&
  (transactionDisplayAmount(transaction).value ?? 0) > 0
    ? "text-success-text"
    : "text-foreground";

const NO_READ_ONLY_ACCOUNTS: ReadonlySet<number> = new Set();

const AccountTransactionsTable: React.FC<AccountTransactionTableProps> =
  React.memo(
    ({
      transactions,
      categories,
      showUnreviewedOnly = false,
      showHiddenTransactions = false,
      onShowHiddenTransactionsChange,
      transactionDateRange,
      setTransactionDateRange,
      withAccountFilter = true,
      withAccountName = true,
      accountChoices,
      transactionTypeChoices,
      withFilters = true,
      spendingReview = false,
      withPagination = true,
      paginationBoundsKnown = true,
      paginationDataReady = true,
      withSelectRow = false,
      withMultiSelectRow = false,
      withRowActions = true,
      footerActions,
      sticky = true,
      layout = "default",
      serverTotal,
      onServerFiltersChange,
      merchantFilter,
      selectionFilter,
      readOnlyAccountKeys = NO_READ_ONLY_ACCOUNTS,
      loadedTransactions = transactions,
      inspectedTransaction: inspectedTransactionProp,
      onInspectedTransactionChange,
    }) => {
      const t = useTranslations();
      const formatShortDate = useFormatShortDate();
      const splitSummaryLabel = useSplitSummaryLabel();
      const splitCategoryLabel = useSplitCategoryLabel();
      const notifyIfRateLimited = useRateLimitToast();
      const router = useRouter();
      const [resetPagination, setResetPagination] = useState(false);
      const isDesktop = useBreakpoint("md");
      const isLedger = layout === "ledger";
      // A row on an account shared to view only is shown, never changed; an opening balance is not
      // a transaction, and has its own details.
      const canEditRow = useCallback(
        (transaction: Transaction) =>
          !isOpeningBalance(transaction) &&
          !readOnlyAccountKeys.has(transaction.accountKey.accountKey),
        [readOnlyAccountKeys],
      );
      // Whose spending each row is, shown only when there is more than one person to tell apart.
      const showMembers = useHouseholdMembers().members.length > 1;

      // Edit transaction modal
      const [transactionData, setTransactionData] =
        useState<Transaction | null>(null);
      const [editTransactionModalIsOpen, setEditTransactionModalIsOpen] =
        useState(false);
      const [fundGoalTransaction, setFundGoalTransaction] =
        useState<FundGoalTransactionRequest | null>(null);
      const openEditTransactionModal = useCallback(
        (transaction: Transaction) => {
          setTransactionData(transaction);
          setEditTransactionModalIsOpen(true);
        },
        [],
      );
      const closeEditTransactionModal = () => {
        setEditTransactionModalIsOpen(false);
        setTransactionData(null);
      };

      // Delete transaction modal
      const [deleteTransactionModalIsOpen, setDeleteTransactionModalIsOpen] =
        useState(false);
      const openDeleteTransactionModal = useCallback(
        (transaction: Transaction) => {
          setTransactionData(transaction);
          setDeleteTransactionModalIsOpen(true);
        },
        [],
      );
      const closeDeleteTransactionModal = () => {
        setDeleteTransactionModalIsOpen(false);
        setTransactionData(null);
      };

      // An entry beside the bank's transaction: its suggestion, or one chosen by hand.
      const [matching, setMatching] = useState<{
        mode: "choose" | "compare";
        transaction: Transaction;
      } | null>(null);
      const openMatch = useCallback(
        (transaction: Transaction) =>
          setMatching({
            mode: transaction.matchSuggestion ? "compare" : "choose",
            transaction,
          }),
        [],
      );

      // Account filter
      const [accountKeysFilter, setAccountKeysFilter] = useState<string[]>([]);

      // Transaction type filter
      const [transactionTypeFilter, setTransactionTypeFilter] = useState<
        string[]
      >([]);

      // Transaction categories filter
      const [transactionCategoryKeysFilter, setTransactionCategoryKeysFilter] =
        useState<string[]>([]);
      const [
        isTransactionCategoryFilterDirty,
        setIsTransactionCategoryFilterDirty,
      ] = useState(false);
      const [needsReviewFilter, setNeedsReviewFilter] = useState(false);

      // Tag filter: any-of, like the category filter. Options are the
      // household's tags, not only those on loaded rows, because the server
      // filters the whole range.
      const [tagKeysFilter, setTagKeysFilter] = useState<string[]>([]);
      const { data: tagsData } = useTags({ enabled: withFilters });

      // Merchant filter: part of a name, typed. The page keeps it in its address.
      const merchantFieldId = useId();
      const merchantSearch = merchantFilter?.value ?? "";
      const {
        text: merchantText,
        type: typeMerchant,
        clear: clearMerchant,
      } = useMerchantFilterText(merchantFilter);

      /*
       * When the parent forwards filters to the endpoint, the rows arriving here are
       * already filtered across the whole range. Re-applying the same predicates would be
       * harmless but pointless; skipping them is what makes `serverTotal` describe the list.
       */
      const filtersAppliedByServer = onServerFiltersChange !== undefined;

      useEffect(() => {
        onServerFiltersChange?.({
          accountKeys: accountKeysFilter,
          categoryKeys: transactionCategoryKeysFilter,
          needsReview: needsReviewFilter,
          tagKeys: tagKeysFilter,
          transactionTypes: transactionTypeFilter,
        });
      }, [
        onServerFiltersChange,
        accountKeysFilter,
        transactionCategoryKeysFilter,
        needsReviewFilter,
        tagKeysFilter,
        transactionTypeFilter,
      ]);

      // Filter transactions data
      const filteredTransactions = useMemo(() => {
        let _filteredTransactions = transactions;
        if (filtersAppliedByServer) return _filteredTransactions;
        // Filter by account
        if (accountKeysFilter.length > 0) {
          _filteredTransactions = _filteredTransactions.filter((transaction) =>
            accountKeysFilter.includes(
              transaction.accountKey.accountKey.toString(),
            ),
          );
        }
        // Filter by transaction type
        if (transactionTypeFilter.length > 0) {
          _filteredTransactions = _filteredTransactions.filter(
            (transaction) =>
              transaction.transactionTypeKey &&
              transactionTypeFilter.includes(
                transaction.transactionTypeKey.name,
              ),
          );
        }
        // Filter by transaction categories
        if (showUnreviewedOnly && !isTransactionCategoryFilterDirty) {
          _filteredTransactions = _filteredTransactions.filter(
            needsReview,
          );
        } else if (transactionCategoryKeysFilter.length > 0) {
          _filteredTransactions = _filteredTransactions.filter(
            (transaction) => {
              // A split transaction matches through any of its lines, as the API's filter
              // does: an uncategorized line matches "Uncategorized".
              const splits = transaction.splits ?? [];
              const isUncategorizedMatch =
                transactionCategoryKeysFilter.includes("__uncategorized__") &&
                (splits.length > 0
                  ? splits.some((line) => line.category === null)
                  : transaction.appuserTransactionCategories.length === 0);

              // Check if transaction matches any of the selected category keys (excluding "Uncategorized")
              const categoryKeysFilter = transactionCategoryKeysFilter.filter(
                (key) => key !== "__uncategorized__",
              );
              const transactionCategoryKeys =
                splits.length > 0
                  ? splits.flatMap((line) =>
                      line.category
                        ? [line.category.categoryKey.toString()]
                        : [],
                    )
                  : transaction.appuserTransactionCategories.map((category) =>
                      category.categoryKey.toString(),
                    );
              const isCategoryMatch =
                categoryKeysFilter.length > 0 &&
                transactionCategoryKeys.some((categoryKey) =>
                  categoryKeysFilter.includes(categoryKey),
                );

              // Return true if either uncategorized match OR category match
              return isUncategorizedMatch || isCategoryMatch;
            },
          );
        }
        if (needsReviewFilter) {
          _filteredTransactions = _filteredTransactions.filter(
            needsReview,
          );
        }
        if (tagKeysFilter.length > 0) {
          _filteredTransactions = _filteredTransactions.filter((transaction) =>
            (transaction.tags ?? []).some((tag) =>
              tagKeysFilter.includes(tag.tagKey.toString()),
            ),
          );
        }
        return _filteredTransactions;
      }, [
        filtersAppliedByServer,
        accountKeysFilter,
        tagKeysFilter,
        transactionCategoryKeysFilter,
        transactionTypeFilter,
        transactions,
        showUnreviewedOnly,
        isTransactionCategoryFilterDirty,
        needsReviewFilter,
      ]);

      const onTransactionTypeFilterChange = useCallback(
        (transactionTypes: string[]) => {
          setTransactionTypeFilter(transactionTypes);
          setResetPagination(true);
        },
        [],
      );

      const onAccountKeyFilterChange = useCallback((accountKeys: string[]) => {
        setAccountKeysFilter(accountKeys);
        setResetPagination(true);
      }, []);

      const onCategoryKeyFilterChange = useCallback(
        (categoryKeys: string[]) => {
          setTransactionCategoryKeysFilter(categoryKeys);
          setIsTransactionCategoryFilterDirty(true);
          setResetPagination(true);
        },
        [],
      );

      const onTagKeyFilterChange = useCallback((tagKeys: string[]) => {
        setTagKeysFilter(tagKeys);
        setResetPagination(true);
      }, []);

      /*
       * The row being inspected. § 9 InspectorDrawer.
       *
       * The drawer is where everything the row knows (balance after,
       * settlement currency, notes, review state, its audit trail) is
       * shown. It opens over the list, so
       * the table keeps its scroll position, its filters and its page.
       */
      const [ownInspectedTransaction, setOwnInspectedTransaction] =
        useState<Transaction | null>(null);
      const inspectedTransaction =
        inspectedTransactionProp === undefined
          ? ownInspectedTransaction
          : inspectedTransactionProp;
      // Must keep its identity (so not useControllableState): the columns depend on it, and new
      // columns remount every cell, taking the focus from the badge that opened the drawer.
      const setInspectedTransaction =
        onInspectedTransactionChange ?? setOwnInspectedTransaction;
      const inspectsOpeningBalance =
        inspectedTransaction !== null && isOpeningBalance(inspectedTransaction);

      const { mutateAsync: setOpeningBalance } = useSetOpeningBalance({
        onRebuildFailed: useCallback(
          () => toast.error(t("accountRecalculate.failed")),
          [t],
        ),
      });
      const saveOpeningBalance = async (
        accountKey: number,
        openingBalance: number,
      ) => {
        try {
          await setOpeningBalance({ accountKey, openingBalance });
        } catch (error) {
          if (isDemoReadOnlyError(error)) {
            toast.error(t("demo-read-only-title"), {
              description: t("demo-read-only-description"),
            });
          } else if (
            // A viewer's or a view-only member's refusal has its own toast (HouseholdReadOnlyNotifier).
            !accountAccessErrorKey(error) &&
            !isHouseholdReadOnlyError(error)
          ) {
            toast.error(t("openingBalance.save-error"));
          }
          throw error;
        }
        toast.success(t("openingBalance.saved"));
        setInspectedTransaction(null);
      };

      /*
       * A reimbursement badge opens the transaction at the other end of its link, in the same
       * inspector. The list holds only the rows it loaded, so one on another page or outside
       * the filters cannot open; the badge then opens its own row, whose inspector lists the
       * link.
       */
      const loadedTransaction = useCallback(
        (transactionKey: number) =>
          loadedTransactions.find(
            (tx) => tx.transactionKey === transactionKey,
          ) ?? null,
        [loadedTransactions],
      );
      // The drawer holds a snapshot of the row. How an entry stands with the bank, and the balance
      // that follows from it, are the refetched row's, so an answer given here shows here.
      const inspectedRow =
        inspectedTransaction &&
        (loadedTransaction(inspectedTransaction.transactionKey) ??
          inspectedTransaction);
      const openLinkedTransaction = useCallback(
        (from: Transaction, transactionKey: number) =>
          setInspectedTransaction(loadedTransaction(transactionKey) ?? from),
        [loadedTransaction, setInspectedTransaction],
      );

      const onDateRangeFilterChange = useCallback(
        (dateRange: DateRange | undefined) => {
          setTransactionDateRange?.(dateRange);
          setResetPagination(true);
        },
        [setTransactionDateRange],
      );

      const { answer: answerBankWait, isPending: isAnsweringBankWait } =
        useBankWaitAnswer();
      const inspectedBankWaitAnswer =
        inspectedRow && bankWaitAnswer(inspectedRow);

      const onNeedsReviewFilterChange = useCallback(() => {
        setNeedsReviewFilter((value) => !value);
        setResetPagination(true);
      }, []);

      const {
        mutate: editTransactionMutation,
        isPending: isPendingEditTransaction,
        variables: editTransactionVariables,
      } = useEditTransactionCategory();
      const offerRuleSuggestion = useRuleSuggestionPrompt();
      const onChangeCategory = useCallback(
        (transactionKey: number, categoryKey: string) => {
          editTransactionMutation(
            { transactionKey, categoryKey },
            {
              // The hook refetches the lists (the row may leave a category
              // filter) and every total the category moves.
              onSuccess: (response) => {
                if (spendingReview) track("in_app_nudge_interacted", { nudge: "first_spending", action: "completed" });
                offerRuleSuggestion(response.data);
              },
              onError: (error) => {
                if (notifyIfRateLimited(error)) return;
                if (isDemoReadOnlyError(error)) {
                  toast.error(t("demo-read-only-title"), {
                    description: t("demo-read-only-description"),
                  });
                  return;
                }

                toast.error(t("toast-edit-transaction-error"), {
                  duration: 9000,
                });
              },
            },
          );
        },
        [editTransactionMutation, notifyIfRateLimited, offerRuleSuggestion, spendingReview, t],
      );

      const reviewPicker = useCallback(
        (row: Transaction) => (
          <ReviewCategoryPicker
            categories={categories}
            description={transactionTitle(row, t) ?? t("transaction")}
            loading={isPendingEditTransaction}
            onApply={(value) => onChangeCategory(row.transactionKey, value)}
          />
        ),
        [categories, isPendingEditTransaction, onChangeCategory, t],
      );

      const TransactionActionsMenu = useCallback(
        ({
          transaction,
          triggerClassName = "ml-auto flex size-8 p-0",
        }: {
          transaction: Transaction;
          triggerClassName?: string;
        }) => (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className={triggerClassName} data-testid={`transaction-menu-${transaction.transactionKey}`}>
                <span className="sr-only">{t("open-menu")}</span>
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                data-testid="transaction-edit"
                className="flex items-center gap-2"
                onClick={(e) => {
                  e.stopPropagation();
                  openEditTransactionModal(transaction);
                }}
              >
                <Pencil className="text-muted-foreground size-4" /> {t("edit")}
              </DropdownMenuItem>
              {transaction.bankMatchable ? (
                <DropdownMenuItem
                  className="flex items-center gap-2"
                  onClick={(e) => {
                    e.stopPropagation();
                    openMatch(transaction);
                  }}
                >
                  <Copy className="text-muted-foreground size-4" />{" "}
                  {t("transactionMatch.action")}
                </DropdownMenuItem>
              ) : null}
              <BankWaitMenuItem transaction={transaction} />
              <DropdownMenuItem
                className="text-destructive-text flex items-center gap-2"
                onClick={(e) => {
                  e.stopPropagation();
                  openDeleteTransactionModal(transaction);
                }}
              >
                <Trash2 className="size-4" /> {t("transactionBulk.delete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ),
        [t, openEditTransactionModal, openDeleteTransactionModal, openMatch],
      );

      // Called, not rendered as a component: declared here, it would be a new one on every render and
      // rebuild the list, taking the focus from the row that opened the drawer.
      const mobileTransactionsList = () => {
        const dates = mobileTransactions.map((transaction) =>
          transactionDisplayDate(transaction.transactionDate),
        );
        const monthStarts = monthBreaks(dates);
        const dayStarts = dayBreaks(dates);
        return (
          <div className="md:hidden">
            <div
              className={cn(
                "divide-border divide-y",
                isLedger
                  ? "border-border border-b"
                  : "border-border bg-card rounded-md",
              )}
            >
              {mobileTransactions.length === 0 ? (
                <div className="flex min-h-32 items-center justify-center p-4">
                  <p className="text-muted-foreground text-sm">
                    {t("table-empty-state")}
                  </p>
                </div>
              ) : null}
              {mobileTransactions.map((transaction, index) => {
                const firstCategory =
                  transaction.appuserTransactionCategories[0];
                // A split row says so, with how many categories, instead of one category.
                const categoryLabel = isSplitTransaction(transaction)
                  ? splitSummaryLabel(transaction.splits ?? [])
                  : firstCategory
                    ? firstCategory.isSystemCategory
                      ? t(getCategoryTranslationKey(firstCategory.name))
                      : firstCategory.name
                    : null;

                return (
                  <div
                    key={transaction.transactionKey}
                    className={cn(isLedger ? "py-3" : "p-4", {
                      "opacity-50": transaction.hidden,
                    })}
                  >
                    {isLedger && monthStarts[index] ? (
                      <p className="text-foreground -mt-1 mb-2 text-sm font-semibold">
                        <LedgerMonthLabel date={transaction.transactionDate} />
                      </p>
                    ) : null}
                    {/* § 9 rules 10 and 11: the row stacks several facts with
                      the figure on the primary line, rather than pushing the
                      most important fact to a third line of its own. The
                      amount was also `break-all` — which splits -€33.85 mid
                      number, the exact opposite of the never-wrap rule — and
                      hand-rolled its own sign colouring, which a transaction
                      amount does not get: it is a level, not a delta. */}
                    <div className="flex items-start gap-3">
                      {isLedger ? (
                        <div className="shrink-0">
                          <LedgerDateCell
                            date={transaction.transactionDate}
                            isMonthStart={false}
                            isDayStart={dayStarts[index] ?? true}
                          />
                        </div>
                      ) : null}
                      {isLedger ? (
                        isSplitTransaction(transaction) ? (
                          <IconTile icon={Split} />
                        ) : isOpeningBalance(transaction) ? (
                          // The account itself, as on mobile: not an uncategorized row.
                          <IconTile icon={Landmark} />
                        ) : (
                          <CategoryTile category={firstCategory} />
                        )
                      ) : null}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            {!isLedger &&
                            transaction.transactionMerchantKey?.name.trim() ? (
                              <MerchantAvatar
                                merchant={transaction.transactionMerchantKey}
                              />
                            ) : null}
                            <p className="text-foreground min-w-0 truncate text-sm font-medium">
                              {isOpeningBalance(transaction)
                                ? t("initial-balance")
                                : (transactionTitle(transaction, t) ?? "—")}
                            </p>
                            <InstallmentBadge
                              installment={transaction.installment}
                            />
                          </div>
                          <TransactionAmount
                            transaction={transaction}
                            signed={isLedger && !isOpeningBalance(transaction)}
                            className={cn(
                              "shrink-0 font-mono text-sm leading-tight",
                              isLedger
                                ? moneyInClass(transaction)
                                : "font-semibold",
                            )}
                          />
                          {withRowActions && canEditRow(transaction) && (
                            <TransactionActionsMenu
                              transaction={transaction}
                              triggerClassName="relative -mt-1 flex size-8 shrink-0 p-0 after:absolute after:-inset-2 after:content-['']"
                            />
                          )}
                          {isOpeningBalance(transaction) ? (
                            <Button
                              variant="ghost"
                              aria-label={t("openingBalance.details")}
                              className="relative -mt-1 flex size-8 shrink-0 p-0 after:absolute after:-inset-2 after:content-['']"
                              onClick={() =>
                                setInspectedTransaction(transaction)
                              }
                            >
                              <Info className="size-4" aria-hidden="true" />
                            </Button>
                          ) : null}
                        </div>

                        <div className="min-w-0">
                          <p className="text-muted-foreground flex min-w-0 items-center gap-1 text-xs">
                            {showMembers && transaction.attribution ? (
                              <MemberBadge
                                appuserKey={transaction.attribution.appuserKey}
                                displayName={
                                  transaction.attribution.displayName
                                }
                              />
                            ) : null}
                            <span className="truncate">
                              {withAccountName
                                ? (transaction.accountKey.accountName ??
                                  t("unknown"))
                                : null}
                              {!isLedger
                                ? ` · ${formatShortDate(
                                    transactionDisplayDate(
                                      transaction.transactionDate,
                                    ),
                                  )}`
                                : null}
                            </span>
                          </p>
                          {spendingReview && canEditRow(transaction) && !isSplitTransaction(transaction)
                            ? reviewPicker(transaction)
                            : null}
                          {categoryLabel ? (
                            <p className="text-muted-foreground truncate text-xs">
                              {categoryLabel}
                            </p>
                          ) : null}
                          <TagChipList
                            tags={transaction.tags}
                            className="mt-1"
                          />
                          <BankWaitBadge
                            transaction={transaction}
                            // A 20px chip with a 44px hit area, the touch floor.
                            className="relative mt-1 mr-1 after:absolute after:-inset-3 after:content-['']"
                            onOpen={() => setInspectedTransaction(transaction)}
                          />
                          <TransactionMatchBadge
                            transaction={transaction}
                            // A 20px chip with a 44px hit area, the touch floor.
                            className="relative mt-1 mr-1 after:absolute after:-inset-3 after:content-['']"
                            onCompare={() => openMatch(transaction)}
                          />
                          <TransactionReimbursementBadge
                            transaction={transaction}
                            // A 20px chip with a 44px hit area, the touch floor.
                            className="relative mt-1 after:absolute after:-inset-3 after:content-['']"
                            onOpenLinked={(transactionKey) =>
                              openLinkedTransaction(transaction, transactionKey)
                            }
                            onShowLinks={() =>
                              setInspectedTransaction(transaction)
                            }
                          />
                          <TransactionSharedBadge
                            transaction={transaction}
                            // A 20px chip with a 44px hit area, the touch floor.
                            className="relative mt-1 after:absolute after:-inset-3 after:content-['']"
                          />
                          {isLedger && transaction.reviewed === false ? (
                            <p className="text-warning-text text-xs font-medium">
                              {t("transaction-review-filter")}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
              {withPagination && mobilePageCount > 1 ? (
                <div className="bg-muted/50 flex items-center justify-between gap-3 p-2">
                  <span className="text-muted-foreground px-2 text-sm">
                    {t("page")} {safeMobilePageIndex + 1} {t("of")}{" "}
                    {mobilePageCount}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={t("go-to-previous-page")}
                      disabled={safeMobilePageIndex === 0}
                      onClick={() =>
                        setMobilePageIndex((pageIndex) =>
                          Math.max(0, pageIndex - 1),
                        )
                      }
                    >
                      {t("previous")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={t("go-to-next-page")}
                      disabled={safeMobilePageIndex >= mobilePageCount - 1}
                      onClick={() =>
                        setMobilePageIndex((pageIndex) =>
                          Math.min(mobilePageCount - 1, pageIndex + 1),
                        )
                      }
                    >
                      {t("next")}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        );
      };

      const columnHelper = useMemo(() => createColumnHelper<Transaction>(), []);
      // Memoize columns to prevent unnecessary table re-renders
      // https://github.com/TanStack/table/issues/4382#issuecomment-1801830220
      const desktopColumns: ColumnDef<Transaction, any>[] = useMemo(
        () => [
          ...(withRowActions
            ? [
                columnHelper.display({
                  id: "actions",
                  size: 48,
                  cell: ({ row }) =>
                    canEditRow(row.original) ? (
                      <TransactionActionsMenu transaction={row.original} />
                    ) : null,
                }),
              ]
            : []),
        ],
        [withRowActions, columnHelper, TransactionActionsMenu, canEditRow],
      );
      const columns: ColumnDef<Transaction, any>[] = useMemo(
        () => [
          ...(isLedger
            ? [
                columnHelper.accessor("transactionDate", {
                  id: "ledgerDate",
                  header: t("date"),
                  size: 64,
                  cell: (info) => {
                    const pageRows = info.table.getRowModel().rows;
                    const position = pageRows.findIndex(
                      (row) => row.id === info.row.id,
                    );
                    const dates = pageRows.map((row) =>
                      transactionDisplayDate(row.original.transactionDate),
                    );
                    return (
                      <LedgerDateCell
                        date={info.getValue()}
                        isMonthStart={monthBreaks(dates)[position] ?? false}
                        isDayStart={dayBreaks(dates)[position] ?? true}
                      />
                    );
                  },
                }),
              ]
            : []),
          columnHelper.accessor("description", {
            // The ledger row leads with the merchant; the default layout
            // keeps a Merchant column of its own.
            header: isLedger ? t("merchant") : t("description"),
            cell: (info) => {
              const description = isOpeningBalance(info.row.original)
                ? t("initial-balance")
                : info.getValue();
              const recurringSeries = info.row.original.recurringSeries;
              const recurringBadge =
                recurringSeries &&
                (recurringSeries.type === "subscription" ||
                  recurringSeries.type === "bill") &&
                [
                  "confirmed",
                  "candidate",
                  "paused",
                  "dismissed",
                  "ended",
                ].includes(recurringSeries.status)
                  ? t("recurring.seriesBadge", {
                      type: recurringSeries.type,
                      status:
                        recurringSeries.status === "candidate"
                          ? "detected"
                          : recurringSeries.status,
                    })
                  : null;
              // A transfer is left out of spending; say so, and where it went.
              const transferDestination = info.row.original.transferDestination;
              const transferBadge = isTransferType(
                info.row.original.transactionTypeKey?.name,
              )
                ? transferDestination
                  ? t("transferEdit.badge-to", {
                      name: transferDestinationName(
                        transferDestination,
                        t("transferEdit.destination-unnamed-account"),
                      ),
                    })
                  : t("transferEdit.badge")
                : null;
              const account = info.row.original.accountKey;
              const logoUrl =
                account.accountFinancialInstitutionKey?.logoUrl ?? null;
              const merchantRecord = info.row.original.transactionMerchantKey;
              const merchant = merchantRecord?.name;
              /*
               * The ledger leads with the merchant, as the mobile list does:
               * who was paid is what the eye looks for. The description
               * moves to the muted line only when it says something else.
               */
              const ownTitle = isLedger
                ? merchant || description
                : description || merchant;
              const title = ownTitle || transferTitle(info.row.original, t);
              const detail = isLedger
                ? [
                    distinctMerchant(info.row.original) ? description : null,
                    withAccountName ? (account.accountName ?? t("unknown")) : null,
                  ]
                    .filter(Boolean)
                    .join(", ")
                : null;

              /*
               * § 9 rule 10 — one row, several facts, no wrapping.
               *
               * Date and account are not columns of their own but
               * a muted second line beneath the title: the eye scans a
               * tight primary column and picks up the supporting facts only when
               * it stops. Category and amount stay as their own columns because
               * they carry interactive controls, not just facts.
               */
              return (
                <div className="flex min-w-36 items-center justify-between gap-2">
                  {/* Who was paid, at a glance: the merchant's logo or initial.
                      A row with no merchant keeps the plain title. */}
                  <div className="flex min-w-0 items-center gap-3">
                    {merchantRecord?.name.trim() ? (
                      <MerchantAvatar merchant={merchantRecord} />
                    ) : null}
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <div className="flex min-w-0 items-center gap-2">
                        {/* § 9 rule 3: an absent title is an em-dash, not
                          an empty cell. Returning null here would blank the
                          whole row, taking the account and date with it. */}
                        <span
                          className={cn(
                            "truncate text-sm font-medium",
                            title ? "text-foreground" : "text-muted-foreground",
                          )}
                        >
                          {title || "—"}
                        </span>
                        {/* § 9 rule 8: the badge sits inline with the title, not
                          in a trailing column of its own. */}
                        {recurringBadge ? (
                          <Badge
                            variant="secondary"
                            className="text-muted-foreground h-5 shrink-0 rounded-full px-2 text-xs font-normal"
                          >
                            {recurringBadge}
                          </Badge>
                        ) : null}
                        {/* A title made from the transfer says it already. */}
                        {transferBadge && ownTitle ? (
                          <Badge
                            variant="secondary"
                            className="text-muted-foreground h-5 shrink-0 rounded-full px-2 text-xs font-normal"
                          >
                            {transferBadge}
                          </Badge>
                        ) : null}
                        {/* One installment of a card plan: "3/12", linking to the plan. */}
                        <InstallmentBadge
                          installment={info.row.original.installment}
                        />
                        {/* Typed here and not sent by the bank yet: opens what that means. */}
                        <BankWaitBadge
                          transaction={info.row.original}
                          onOpen={() =>
                            setInspectedTransaction(info.row.original)
                          }
                        />
                        {/* Maybe entered twice, by hand and by the bank: opens the two side by side. */}
                        <TransactionMatchBadge
                          transaction={info.row.original}
                          onCompare={() => openMatch(info.row.original)}
                        />
                        {/* Reimbursed, or a reimbursement: opens the other side. */}
                        <TransactionReimbursementBadge
                          transaction={info.row.original}
                          onOpenLinked={(transactionKey) =>
                            openLinkedTransaction(
                              info.row.original,
                              transactionKey,
                            )
                          }
                          onShowLinks={() =>
                            setInspectedTransaction(info.row.original)
                          }
                        />
                        {/* Shared in an expense group: opens the group. */}
                        <TransactionSharedBadge
                          transaction={info.row.original}
                        />
                        {/* A receipt or invoice is attached: the row says so without opening it. */}
                        {(info.row.original.attachmentCount ?? 0) > 0 ? (
                          <span
                            aria-label={t("transactionAttachments.count", {
                              count: info.row.original.attachmentCount ?? 0,
                            })}
                            className="text-muted-foreground inline-flex shrink-0 items-center gap-0.5"
                            role="img"
                            title={t("transactionAttachments.count", {
                              count: info.row.original.attachmentCount ?? 0,
                            })}
                          >
                            <Paperclip className="size-3" aria-hidden="true" />
                            <span className="text-xs">
                              {info.row.original.attachmentCount}
                            </span>
                          </span>
                        ) : null}
                      </div>
                      <div className="text-muted-foreground flex min-w-0 items-center gap-1 text-xs">
                        {/* Whose spending it is, in a household of more than one. */}
                        {showMembers && info.row.original.attribution ? (
                          <MemberBadge
                            appuserKey={
                              info.row.original.attribution.appuserKey
                            }
                            displayName={
                              info.row.original.attribution.displayName
                            }
                          />
                        ) : null}
                        {/* The account is supporting context: a small, desaturated
                          logo so the bank's colours don't outshine the merchant. */}
                        {logoUrl && withAccountName ? (
                          <Image
                            src={logoUrl}
                            height={12}
                            width={12}
                            alt=""
                            className="shrink-0 rounded-[2px] opacity-70 grayscale"
                          />
                        ) : null}
                        {isLedger ? (
                          <span className="truncate">{detail}</span>
                        ) : (
                          <>
                            <span className="truncate">
                              {account.accountName ?? t("unknown")}
                            </span>
                            <span aria-hidden>·</span>
                            <span className="shrink-0">
                              {formatShortDate(
                                transactionDisplayDate(
                                  info.row.original.transactionDate,
                                ),
                              )}
                            </span>
                          </>
                        )}
                      </div>
                      {isLedger && info.row.original.reviewed === false ? (
                        <span className="text-warning-text text-xs font-medium">
                          {t("transaction-review-filter")}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  {/* The ledger leaves it to the inspector. */}
                  {isLedger ? null : (
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger
                        aria-label={t("original-description")}
                        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring rounded-sm transition-colors focus-visible:ring-2 focus-visible:outline-none"
                      >
                        <Info className="size-4" aria-hidden="true" />
                      </TooltipTrigger>
                      <TooltipContent>
                        {info.row.original.descriptionDirty}
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                  )}
                </div>
              );
            },
          }),
          ...(isLedger
            ? []
            : [
                columnHelper.accessor(
                  (row) => row.transactionMerchantKey?.name ?? null,
                  {
                    id: "transactionMerchant",
                    header: t("merchant"),
                    cell: (info) => {
                      const merchantName = info.getValue();
                      /*
                       * § 9 rule 10 — one row, several facts. Not the same fact twice.
                       *
                       * The merchant is often byte-identical to the description
                       * ("Spotify" / "Spotify"), so the column echoed the primary line
                       * and bought nothing on those rows. It now renders only when it
                       * adds something.
                       *
                       * Measured on production, 21,012 transactions: 41.7% of rows
                       * have a merchant that differs from the description and is worth
                       * the column — "Purchase Betano PT Lisboa" → "Betano PT",
                       * "Transfer P2P Coinbase Irel" → "Coinbase". 20% echo it, 15%
                       * have no merchant at all.
                       *
                       * Do not delete this column based on local data: the seeded
                       * dataset is 100% echo, so it renders as a full column of
                       * em-dashes there and looks dead. It is not.
                       *
                       * § 9 rule 3 supplies the rest: an absence — real or redundant —
                       * is an em-dash, not "Not applicable", which was two words of
                       * noise saying no more than the dash does.
                       */
                      const description = info.row.original.description?.trim();
                      const isEcho =
                        merchantName != null &&
                        description != null &&
                        merchantName.trim().toLowerCase() ===
                          description.toLowerCase();
                      if (!merchantName || isEcho) {
                        return (
                          <span className="text-muted-foreground text-sm whitespace-nowrap">
                            —
                          </span>
                        );
                      }
                      return (
                        <TooltipProvider>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="text-foreground max-w-[12ch] truncate text-sm">
                                {merchantName}
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>{merchantName}</TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      );
                    },
                  },
                ),
              ]),
          columnHelper.accessor("appuserTransactionCategories", {
            header: t("category"),
            cell: (info) =>
              info.row.original.transactionKey > 0 &&
              isSplitTransaction(info.row.original) ? (
                // A split row shows its lines on demand rather than a picker: picking one
                // category here would remove the split. Splits are edited in the edit sheet.
                <div className="flex min-w-0 flex-col gap-1">
                  <TransactionSplitSummary transaction={info.row.original} />
                  <TagChipList tags={info.row.original.tags} />
                </div>
              ) : info.row.original.transactionKey > 0 &&
                canEditRow(info.row.original) ? (
                <div className="flex min-w-0 flex-col gap-1">
                  {spendingReview ? reviewPicker(info.row.original) : <CategorySelect
                    categories={categories}
                    initialValue={info
                      .getValue()
                      .at(0)
                      ?.categoryKey?.toString()}
                    onChange={(value) => {
                      onChangeCategory(info.row.original.transactionKey, value);
                    }}
                    loading={
                      isPendingEditTransaction &&
                      editTransactionVariables?.transactionKey ===
                        info.row.original.transactionKey
                    }
                  />}
                  {/* Tags sit small, after the category they qualify. */}
                  <TagChipList tags={info.row.original.tags} />
                </div>
              ) : info.row.original.transactionKey > 0 ? (
                // A view-only row names its category without offering to change it.
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex items-center text-sm">
                    <CategoryCellContent
                      category={info.getValue().at(0)}
                      label={(() => {
                        const category = info.getValue().at(0);
                        if (!category) return "—";
                        return category.isSystemCategory
                          ? t(getCategoryTranslationKey(category.name))
                          : category.name;
                      })()}
                    />
                  </div>
                  <TagChipList tags={info.row.original.tags} />
                </div>
              ) : (
                // An opening balance has no category to give it, so there is no
                // "uncategorized" mark. The empty slot keeps the column's left edge.
                <div className="text-muted-foreground flex items-center gap-2 text-sm">
                  <span aria-hidden className="size-6 shrink-0" />—
                </div>
              ),
          }),
          columnHelper.accessor("appuserSettlementAmount", {
            header: () => <div className="text-right">{t("amount")}</div>,
            cell: (info) => (
              <CellNumeric className="flex flex-col items-end justify-center gap-2">
                <TooltipProvider>
                  <div className="flex items-center gap-2">
                    {info.row.original.uneditedSettlementAmount != null && (
                      <Tooltip>
                        <TooltipTrigger
                          aria-label={t("original-amount")}
                          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring rounded-sm transition-colors focus-visible:ring-2 focus-visible:outline-none"
                        >
                          <Info className="size-4" aria-hidden="true" />
                        </TooltipTrigger>
                        <TooltipContent>
                          {t("original-amount")}<Colon />{" "}
                          <Amount
                            value={info.row.original.uneditedSettlementAmount}
                            currency={info.row.original.settlementCurrencyKey.code}
                          />
                        </TooltipContent>
                      </Tooltip>
                    )}
                    <TransactionAmount
                      transaction={info.row.original}
                      signed={isLedger && !isOpeningBalance(info.row.original)}
                      className={cn(
                        "font-mono text-sm whitespace-nowrap",
                        isLedger
                          ? moneyInClass(info.row.original)
                          : "text-foreground font-semibold",
                      )}
                    />
                    <TransactionLoanRepaymentInfo
                      transaction={info.row.original}
                    />
                  </div>
                </TooltipProvider>
                {/* The settlement amount, under the converted one; a row with
                    no conversion already shows it as its figure. */}
                {info.row.original.appuserCurrencyKey.code !==
                  info.row.original.settlementCurrencyKey.code &&
                transactionFxView(info.row.original).status !== "missing" ? (
                  <span className="text-muted-foreground font-mono text-xs">
                    <Amount
                      value={effectiveAmount(info.row.original)}
                      currency={info.row.original.settlementCurrencyKey.code}
                    />
                  </span>
                ) : null}
              </CellNumeric>
            ),
          }),
          // A running balance only reads down one account's rows; across
          // several the inspector has each one.
          ...(isLedger && withAccountFilter
            ? []
            : [
          columnHelper.accessor("appuserCurrencyBalance", {
            header: () => <div className="text-right">{t("balance")}</div>,
            cell: (info) => (
              <CellNumeric className="flex flex-col items-end justify-center gap-2 text-right">
                <span
                  className={cn(
                    "font-mono text-sm whitespace-nowrap",
                    isLedger ? "text-muted-foreground" : "text-foreground",
                  )}
                >
                  <Amount
                    value={info.getValue()}
                    currency={info.row.original.appuserCurrencyKey.code}
                  />
                </span>
                {info.row.original.appuserCurrencyKey.code !==
                info.row.original.settlementCurrencyKey.code ? (
                  <span className="text-muted-foreground font-mono text-xs">
                    <Amount
                      value={info.row.original.balance}
                      currency={info.row.original.settlementCurrencyKey.code}
                    />
                  </span>
                ) : null}
              </CellNumeric>
            ),
          }),
              ]),
          ...(isDesktop ? desktopColumns : []),
        ],
        [
          columnHelper,
          formatShortDate,
          t,
          categories,
          onChangeCategory,
          spendingReview,
          reviewPicker,
          isPendingEditTransaction,
          editTransactionVariables,
          isDesktop,
          desktopColumns,
          isLedger,
          withAccountFilter,
          withAccountName,
          openLinkedTransaction,
          openMatch,
          setInspectedTransaction,
          canEditRow,
          showMembers,
        ],
      );

      const columnsWithSelect: ColumnDef<Transaction, any>[] = useMemo(() => {
        if (withSelectRow || withMultiSelectRow) {
          return [
            columnHelper.display({
              id: "select",
              header: ({ table }) =>
                withMultiSelectRow ? (
                  <div className="px-1">
                    <Checkbox
                      aria-label={t("transactionBulk.select-page")}
                      checked={
                        table.getIsAllPageRowsSelected()
                          ? true
                          : table.getIsSomePageRowsSelected()
                            ? "indeterminate"
                            : false
                      }
                      onCheckedChange={(value) =>
                        table.toggleAllPageRowsSelected(value === true)
                      }
                    />
                  </div>
                ) : null,
              cell: ({ row }) => {
                return (
                  <div className="px-1">
                    <Checkbox
                      aria-label={t("transactionBulk.select-row")}
                      checked={row.getIsSelected()}
                      disabled={!row.getCanSelect()}
                      // Radix passes the new state, not an event: TanStack's
                      // getToggleSelectedHandler() would read event.target.
                      onCheckedChange={(value) =>
                        row.toggleSelected(value === true)
                      }
                    />
                  </div>
                );
              },
            }),
            ...columns,
          ];
        }
        return columns;
      }, [columnHelper, withSelectRow, withMultiSelectRow, columns, t]);

      // Every category, not only those on the loaded rows: the filter is applied by the server
      // over the whole range, so a category whose rows are on a later page must be choosable.
      const transactionsCategories = useMemo(
        () =>
          getAllCategories(categories).filter(
            // Skip the artificial "Uncategorized" category; it is offered below.
            (category) => category.name !== "Uncategorized",
          ),
        [categories],
      );
      const transactionsCategoryOptions = useMemo(() => {
        const categoryOptions = transactionsCategories
          .map((category) => ({
            label: category.isSystemCategory
              ? t(getCategoryTranslationKey(category.name))
              : category.name,
            value: category.key.toString(),
          }))
          .toSorted((a, b) => a.label.localeCompare(b.label));

        // Always offered: uncategorized rows may all be on pages not loaded yet.
        categoryOptions.unshift({
          label: t("uncategorized"),
          value: "__uncategorized__",
        });

        return categoryOptions;
      }, [t, transactionsCategories]);
      const tagOptions = useMemo(
        () =>
          (tagsData?.tags ?? []).map((tag) => ({
            label: tag.name,
            value: tag.tagKey.toString(),
          })),
        [tagsData],
      );
      // Memoize expensive reduce operation
      const uniqueAccounts = useMemo(
        () =>
          Object.values(
            transactions.reduce<
              Record<
                Transaction["accountKey"]["accountKey"],
                Transaction["accountKey"]
              >
            >(
              (acc, { accountKey }) => ({
                ...acc,
                [accountKey.accountKey]: accountKey,
              }),
              {},
            ),
          ),
        [transactions],
      );
      // Every account when the page passes them, not only those on the loaded rows.
      const transactionsAccountsOptions = useMemo(
        () =>
          (accountChoices ?? uniqueAccounts).map((account) => ({
            label: account.accountName ?? t("unknown"),
            value: account.accountKey.toString(),
          })),
        [accountChoices, uniqueAccounts, t],
      );
      const transactionAccountDefaultOption = useMemo(
        () => (withAccountFilter ? undefined : transactionsAccountsOptions[0]),
        [withAccountFilter, transactionsAccountsOptions],
      );

      // Every type when the page passes them, not only those on the loaded rows.
      const transactionTypes = useMemo(
        () =>
          transactionTypeChoices ?? [
            ...new Set(
              transactions
                .filter((t) => t.transactionTypeKey)
                .map((t) => t.transactionTypeKey!.name),
            ),
          ],
        [transactionTypeChoices, transactions],
      );
      const transactionTypesOptions = useMemo(
        () =>
          transactionTypes.map((transactionType) => ({
            label: t(`transaction-type-${transactionType}` as any),
            value: transactionType,
          })),
        [t, transactionTypes],
      );

      // Which rows open a month, in list order, for the ledger's heavier rule.
      // The first row never takes it: the header rule is already above it.
      const ledgerMonthStarts = useMemo(() => {
        if (!isLedger) return new Set<number>();
        const breaks = monthBreaks(
          filteredTransactions.map((tx) =>
            transactionDisplayDate(tx.transactionDate),
          ),
        );
        return new Set(
          filteredTransactions
            .filter((_, index) => index > 0 && breaks[index])
            .map((tx) => tx.transactionKey),
        );
      }, [isLedger, filteredTransactions]);
      const isLedgerMonthStart = (transaction: Transaction) =>
        ledgerMonthStarts.has(transaction.transactionKey);

      const [selectedTransactions, setSelectedTransactions] = useState<
        Transaction[]
      >([]);
      const tableRef = useRef<TableType<Transaction>>(null);
      const mobilePageSize = 10;
      const [mobilePageIndex, setMobilePageIndex] = useState(0);

      useEffect(() => {
        setMobilePageIndex(0);
        if (resetPagination) {
          setResetPagination(false);
        }
      }, [filteredTransactions.length, resetPagination]);

      const mobilePageCount = withPagination
        ? Math.max(1, Math.ceil(filteredTransactions.length / mobilePageSize))
        : 1;
      const safeMobilePageIndex = Math.min(
        mobilePageIndex,
        mobilePageCount - 1,
      );
      const mobileTransactions = withPagination
        ? filteredTransactions.slice(
            safeMobilePageIndex * mobilePageSize,
            safeMobilePageIndex * mobilePageSize + mobilePageSize,
          )
        : filteredTransactions;

      // Every row on the table's page is selected: the moment "Select all N
      // matching" is offered. Read from the table when it reports a change.
      const [pageFullySelected, setPageFullySelected] = useState(false);
      // The selection is every row the filters match, not only the loaded ones.
      const [allMatchingSelected, setAllMatchingSelected] = useState(false);

      const onRowSelect = useCallback(
        (rows: Row<Transaction>[]) => {
          setSelectedTransactions(rows.map((row) => row.original));
          setPageFullySelected(
            rows.length > 0 &&
              tableRef.current?.getIsAllPageRowsSelected() === true,
          );
          setAllMatchingSelected(false);
        },
        [setSelectedTransactions],
      );

      const resetRowSelection = useCallback(() => {
        setSelectedTransactions([]);
        setPageFullySelected(false);
        setAllMatchingSelected(false);
        if (tableRef.current) {
          tableRef.current.resetRowSelection();
        }
      }, []);

      // A selection belongs to the rows it was made over: new filters start again.
      const selectionFilterKey = JSON.stringify(
        selectionFilter ? transactionSelectionFilter(selectionFilter) : null,
      );
      const lastSelectionFilterKey = useRef(selectionFilterKey);
      useEffect(() => {
        if (lastSelectionFilterKey.current === selectionFilterKey) return;
        lastSelectionFilterKey.current = selectionFilterKey;
        resetRowSelection();
      }, [selectionFilterKey, resetRowSelection]);

      // Count active filters
      const activeFiltersCount = useMemo(() => {
        let count = 0;
        if (transactionTypeFilter.length > 0) count++;
        if (accountKeysFilter.length > 0) count++;
        if (transactionCategoryKeysFilter.length > 0) count++;
        if (tagKeysFilter.length > 0) count++;
        if (needsReviewFilter) count++;
        if (merchantSearch) count++;
        return count;
      }, [
        merchantSearch,
        transactionTypeFilter,
        accountKeysFilter,
        transactionCategoryKeysFilter,
        tagKeysFilter,
        needsReviewFilter,
      ]);

      /*
       * The server's count, trusted whenever the server applied the filters: then the total
       * describes exactly the list underneath it.
       *
       * Withheld in browser-filtering mode with any filter active: pairing the endpoint's
       * unfiltered 8,623 with a browser-narrowed eight rows would read as "8 of 8,623".
       */
      const serverTotalForFooter = filtersAppliedByServer
        ? serverTotal
        : activeFiltersCount === 0
          ? serverTotal
          : undefined;
      const paginationResetKey = JSON.stringify({
        selectionFilter,
        transactionDateRange: [
          transactionDateRange?.from?.getTime(),
          transactionDateRange?.to?.getTime(),
        ],
        accountKeysFilter,
        transactionTypeFilter,
        transactionCategoryKeysFilter,
        tagKeysFilter,
        needsReviewFilter,
        merchantSearch,
        showHiddenTransactions,
      });

      /*
       * The applied filters, one per selected value.
       *
       * These already existed but rendered as a bare `secondary` badge with
       * only the value on it — "Poupança", with nothing saying whether that
       * was an account, a merchant or a category. Each now carries its
       * dimension, and both render sites go through the shared FilterChip so
       * desktop and mobile stop drifting apart. § 9 FilterChip.
       */
      const activeFilterTags = useMemo(() => {
        const tags: Array<{
          dimension: string;
          label: string;
          onRemove: () => void;
          type: string;
        }> = [];

        // Transaction type filters
        transactionTypeFilter.forEach((typeValue) => {
          const option = transactionTypesOptions.find(
            (opt) => opt.value === typeValue,
          );
          if (option) {
            tags.push({
              label: option.label,
              onRemove: () =>
                onTransactionTypeFilterChange(
                  transactionTypeFilter.filter((t) => t !== typeValue),
                ),
              dimension: t("transaction-type"),
              type: "transaction-type",
            });
          }
        });

        // Account filters
        accountKeysFilter.forEach((accountValue) => {
          const option = transactionsAccountsOptions.find(
            (opt) => opt.value === accountValue,
          );
          if (option) {
            tags.push({
              label: option.label,
              onRemove: () =>
                onAccountKeyFilterChange(
                  accountKeysFilter.filter((a) => a !== accountValue),
                ),
              dimension: t("account"),
              type: "account",
            });
          }
        });

        // Category filters
        transactionCategoryKeysFilter.forEach((categoryValue) => {
          const option = transactionsCategoryOptions.find(
            (opt) => opt.value === categoryValue,
          );
          if (option) {
            tags.push({
              label: option.label,
              onRemove: () =>
                onCategoryKeyFilterChange(
                  transactionCategoryKeysFilter.filter(
                    (c) => c !== categoryValue,
                  ),
                ),
              dimension: t("category"),
              type: "category",
            });
          }
        });

        if (merchantSearch) {
          tags.push({
            dimension: t("merchant"),
            label: merchantSearch,
            onRemove: () => {
              clearMerchant();
              setResetPagination(true);
            },
            type: "merchant",
          });
        }

        // Tag filters. A tag deleted meanwhile has no option and no chip.
        tagKeysFilter.forEach((tagValue) => {
          const option = tagOptions.find((opt) => opt.value === tagValue);
          if (option) {
            tags.push({
              label: option.label,
              onRemove: () =>
                onTagKeyFilterChange(
                  tagKeysFilter.filter((key) => key !== tagValue),
                ),
              dimension: t("transactionTags.label"),
              type: "tag",
            });
          }
        });

        if (needsReviewFilter) {
          tags.push({
            dimension: t("filters"),
            label: t("transaction-review-filter"),
            onRemove: () => {
              setNeedsReviewFilter(false);
              setResetPagination(true);
            },
            type: "needs-review",
          });
        }

        return tags;
      }, [
        transactionTypeFilter,
        accountKeysFilter,
        transactionCategoryKeysFilter,
        transactionTypesOptions,
        transactionsAccountsOptions,
        transactionsCategoryOptions,
        onTransactionTypeFilterChange,
        onAccountKeyFilterChange,
        onCategoryKeyFilterChange,
        tagKeysFilter,
        tagOptions,
        onTagKeyFilterChange,
        needsReviewFilter,
        merchantSearch,
        clearMerchant,
        t,
      ]);

      // Clear all filters
      const clearAllFilters = useCallback(() => {
        onTransactionTypeFilterChange([]);
        onAccountKeyFilterChange([]);
        onCategoryKeyFilterChange([]);
        onTagKeyFilterChange([]);
        setNeedsReviewFilter(false);
        clearMerchant();
        onShowHiddenTransactionsChange?.(false);
        setResetPagination(true);
      }, [
        onTransactionTypeFilterChange,
        onAccountKeyFilterChange,
        onCategoryKeyFilterChange,
        onTagKeyFilterChange,
        clearMerchant,
        onShowHiddenTransactionsChange,
      ]);

      const renderFilterControls = () => (
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">
              {t("transaction-review-filter")}
            </span>
            <Switch
              checked={needsReviewFilter}
              onCheckedChange={onNeedsReviewFilterChange}
            />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">
              {t("transaction-show-hidden-filter")}
            </span>
            <Switch
              checked={showHiddenTransactions}
              onCheckedChange={onShowHiddenTransactionsChange}
            />
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-muted-foreground text-sm font-medium">
              {t("transaction-type")}
            </span>
            <ComboBoxMulti
              className="w-full"
              key={`transaction-type-${transactionTypeFilter.join(",")}`}
              onSelect={(options) => {
                onTransactionTypeFilterChange(
                  options ? options.map((o) => o.value) : [],
                );
              }}
              defaultValue={transactionTypeFilter}
              options={transactionTypesOptions}
              withSearch={false}
              closeOnSelect={false}
              placeholder={t("select-transaction-type")}
            />
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-muted-foreground text-sm font-medium">
              {t("account")}
            </span>
            <ComboBoxMulti
              className="w-full"
              key={`account-${accountKeysFilter.join(",")}`}
              onSelect={(options) => {
                onAccountKeyFilterChange(
                  options ? options.map((o) => o.value) : [],
                );
              }}
              defaultValue={
                accountKeysFilter.length > 0
                  ? accountKeysFilter
                  : transactionAccountDefaultOption
                    ? [transactionAccountDefaultOption.value]
                    : undefined
              }
              options={transactionsAccountsOptions}
              withSearch={false}
              closeOnSelect={false}
              placeholder={t("select-account")}
            />
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-muted-foreground text-sm font-medium">
              {t("category")}
            </span>
            <ComboBoxMulti
              className="w-full"
              key={`category-${transactionCategoryKeysFilter.join(",")}`}
              onSelect={(options) => {
                onCategoryKeyFilterChange(
                  options ? options.map((o) => o.value) : [],
                );
              }}
              defaultValue={transactionCategoryKeysFilter}
              options={transactionsCategoryOptions}
              withSearch={false}
              closeOnSelect={false}
              placeholder={t("select-category")}
            />
          </div>

          {merchantFilter ? (
            <div className="flex flex-col gap-2">
              <label
                htmlFor={merchantFieldId}
                className="text-muted-foreground text-sm font-medium"
              >
                {t("merchant")}
              </label>
              <Input
                id={merchantFieldId}
                autoComplete="off"
                maxLength={MERCHANT_FILTER_MAX_LENGTH}
                placeholder={t("transaction-merchant-filter-placeholder")}
                value={merchantText}
                onChange={(event) => typeMerchant(event.target.value)}
              />
            </div>
          ) : null}

          {/* Next to the category filter; hidden until the household has a tag. */}
          {tagOptions.length > 0 || tagKeysFilter.length > 0 ? (
            <div className="flex flex-col gap-2">
              <span className="text-muted-foreground text-sm font-medium">
                {t("transactionTags.label")}
              </span>
              <ComboBoxMulti
                className="w-full"
                key={`tag-${tagKeysFilter.join(",")}`}
                onSelect={(options) => {
                  onTagKeyFilterChange(
                    options ? options.map((o) => o.value) : [],
                  );
                }}
                defaultValue={tagKeysFilter}
                options={tagOptions}
                withSearch={tagOptions.length > 8}
                closeOnSelect={false}
                placeholder={t("transactionTags.filter-placeholder")}
              />
            </div>
          ) : null}
        </div>
      );

      const renderFilterTrigger = (compact = false) => (
        <Button
          variant="secondary"
          aria-label={t("filters")}
          title={t("filters")}
          className={cn("shrink-0", compact && "relative size-11 px-0")}
        >
          <Filter className="size-4" />
          <span className={compact ? "sr-only" : undefined}>
            {t("filters")}
          </span>
          {activeFiltersCount > 0 && (
            <Badge
              variant="secondary"
              className={cn(
                "h-5 min-w-5 rounded-full px-1.5 text-xs",
                compact && "absolute -top-1 -right-1",
              )}
            >
              {activeFiltersCount}
            </Badge>
          )}
        </Button>
      );

      return (
        <>
          {withFilters && (
            <>
              {/* Desktop filters */}
              <div
                className={cn(
                  "my-2 hidden flex-col gap-2 md:flex",
                  isLedger && "border-border my-0 border-t pt-3 pb-1",
                )}
              >
                <div className="flex items-center justify-between gap-3">
                  {transactionDateRange && onDateRangeFilterChange && (
                    <DatePickerRange
                      onSelect={onDateRangeFilterChange}
                      value={transactionDateRange}
                    />
                  )}

                  <Sheet>
                    <SheetTrigger asChild>{renderFilterTrigger()}</SheetTrigger>
                    <SheetContent
                      side="right"
                      className="flex w-full flex-col sm:max-w-md"
                    >
                      <SheetHeader>
                        <SheetTitle>{t("filters")}</SheetTitle>
                      </SheetHeader>
                      <div className="flex-1 overflow-y-auto py-2">
                        {renderFilterControls()}
                      </div>
                      {activeFiltersCount > 0 && (
                        <SheetFooter className="pt-4">
                          <Button
                            variant="outline"
                            onClick={clearAllFilters}
                            className="w-full"
                          >
                            {t("clear-all")}
                          </Button>
                        </SheetFooter>
                      )}
                    </SheetContent>
                  </Sheet>
                </div>

                {activeFiltersCount > 0 && activeFilterTags.length > 0 && (
                  <FilterChipBar>
                    {activeFilterTags.map((tag, index) => (
                      <FilterChip
                        key={`${tag.type}-${index}`}
                        label={tag.dimension}
                        value={tag.label}
                        onRemove={tag.onRemove}
                        removeLabel={t("filters-remove", {
                          name: tag.dimension,
                        })}
                      />
                    ))}
                  </FilterChipBar>
                )}
              </div>

              {/* Mobile filters */}
              <div
                className={cn(
                  "flex flex-col gap-2 md:hidden",
                  isLedger && "border-border border-t pt-3",
                )}
              >
                <div className="flex flex-row items-center gap-2">
                  {transactionDateRange && onDateRangeFilterChange && (
                    <DatePickerRange
                      compactOnMobile
                      onSelect={onDateRangeFilterChange}
                      value={transactionDateRange}
                    />
                  )}

                  <DrawerDialog
                    title={t("filters")}
                    trigger={renderFilterTrigger(true)}
                    footer={
                      activeFiltersCount > 0 ? (
                        <Button
                          variant="outline"
                          onClick={clearAllFilters}
                          className="w-full"
                        >
                          {t("clear-all")}
                        </Button>
                      ) : undefined
                    }
                  >
                    {renderFilterControls()}
                  </DrawerDialog>
                </div>

                {activeFilterTags.length > 0 && (
                  <FilterChipBar>
                    {activeFilterTags.map((tag, index) => (
                      <FilterChip
                        key={`${tag.type}-${index}`}
                        label={tag.dimension}
                        value={tag.label}
                        onRemove={tag.onRemove}
                        removeLabel={t("filters-remove", {
                          name: tag.dimension,
                        })}
                      />
                    ))}
                  </FilterChipBar>
                )}
              </div>
            </>
          )}
          <div className="hidden md:block">
            <Table
              columns={columnsWithSelect}
              data={filteredTransactions}
              withPagination={withPagination}
              paginationResetKey={paginationResetKey}
              paginationBoundsKnown={paginationBoundsKnown}
              paginationDataReady={paginationDataReady}
              withSelectRow={withSelectRow}
              withMultiSelectRow={withMultiSelectRow}
              onRowSelectionChange={onRowSelect}
              canSelectRow={canEditRow}
              sticky={sticky}
              footerActions={footerActions}
              serverTotal={serverTotalForFooter}
              tableRef={tableRef}
              onRowClick={(row) => setInspectedTransaction(row.original)}
              variant={isLedger ? "ledger" : "default"}
              meta={{
                getRowClasses: (row) => ({
                  "opacity-50": row.original.hidden,
                  // A month's first row (after the first) opens on a heavier rule.
                  "border-t-foreground/40 border-t-2":
                    isLedger && isLedgerMonthStart(row.original),
                }),
              }}
            />
          </div>

          <InspectorDrawer
            open={inspectedTransaction !== null}
            onOpenChange={(open) => {
              if (!open) setInspectedTransaction(null);
            }}
            objectType={t(
              inspectsOpeningBalance ? "initial-balance" : "transaction",
            )}
            // A transaction has no name, so its amount is its identity — the
            // one place § 9's value-as-title genuinely applies.
            title={
              inspectedTransaction ? (
                <TransactionAmount
                  transaction={inspectedTransaction}
                  className="font-mono"
                />
              ) : null
            }
            badges={
              inspectedTransaction?.hidden ? (
                <Badge variant="secondary">{t("transaction-hidden")}</Badge>
              ) : null
            }
            subtitle={
              inspectedTransaction?.transactionMerchantKey?.name.trim() ? (
                <span className="flex min-w-0 items-center gap-3">
                  <MerchantAvatar
                    merchant={inspectedTransaction.transactionMerchantKey}
                    size="md"
                  />
                  <span className="text-foreground min-w-0 truncate font-medium">
                    {inspectedTransaction.transactionMerchantKey.name}
                  </span>
                </span>
              ) : inspectsOpeningBalance ? (
                (inspectedTransaction?.accountKey.accountName ?? t("unknown"))
              ) : (
                (inspectedTransaction &&
                  transactionTitle(inspectedTransaction, t)) ??
                undefined
              )
            }
            actions={
              inspectedTransaction && canEditRow(inspectedTransaction) ? (
                <>
                  <Button
                    size="sm"
                    onClick={() => {
                      openEditTransactionModal(inspectedTransaction);
                      setInspectedTransaction(null);
                    }}
                  >
                    <Pencil className="icon-control" />
                    {t("edit")}
                  </Button>
                  {inspectedTransaction.bankMatchable ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        openMatch(inspectedTransaction);
                        setInspectedTransaction(null);
                      }}
                    >
                      <Copy className="icon-control" />
                      {t("transactionMatch.action")}
                    </Button>
                  ) : null}
                  {inspectedBankWaitAnswer !== null ? (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={isAnsweringBankWait}
                      onClick={() =>
                        void answerBankWait(
                          inspectedTransaction.transactionKey,
                          inspectedBankWaitAnswer,
                        )
                      }
                    >
                      <Landmark className="icon-control" />
                      {t(
                        `bankWait.${bankWaitAnswerKey(inspectedBankWaitAnswer)}`,
                      )}
                    </Button>
                  ) : null}
                  {/* A charge on a card with plans that pays no installment yet. */}
                  <TransactionInstallmentLinkAction
                    key={inspectedTransaction.transactionKey}
                    transaction={inspectedTransaction}
                    onLinked={(installment) =>
                      setInspectedTransaction((current) =>
                        current ? { ...current, installment } : current,
                      )
                    }
                  />
                </>
              ) : null
            }
          >
            {inspectedTransaction && inspectsOpeningBalance ? (
              <OpeningBalanceDetails
                transaction={inspectedTransaction}
                // Only what the API says no bank decides; an older one says nothing.
                canEdit={
                  inspectedTransaction.bankSynced === false &&
                  !readOnlyAccountKeys.has(
                    inspectedTransaction.accountKey.accountKey,
                  )
                }
                onSave={(openingBalance) =>
                  saveOpeningBalance(
                    inspectedTransaction.accountKey.accountKey,
                    openingBalance,
                  )
                }
              />
            ) : null}
            {inspectedRow ? <BankWaitStatus transaction={inspectedRow} /> : null}
            {inspectedTransaction && !inspectsOpeningBalance ? (
              <PropertyList
                items={[
                  {
                    key: "date",
                    label: t("date"),
                    // The inspector is a detail surface, not a scanned column,
                    // so the year is always worth its characters here.
                    value: formatShortDate(
                      transactionDisplayDate(
                        inspectedTransaction.transactionDate,
                      ),
                      {
                        alwaysShowYear: true,
                      },
                    ),
                  },
                  {
                    key: "account",
                    label: t("account"),
                    value:
                      inspectedTransaction.accountKey.accountName ??
                      t("unknown"),
                  },
                  {
                    key: "description",
                    label: t("description"),
                    value: inspectedTransaction.description || "—",
                  },
                  ...(inspectedTransaction.descriptionDirty &&
                  inspectedTransaction.descriptionDirty !==
                    inspectedTransaction.description
                    ? [
                        {
                          key: "original-description",
                          label: t("original-description"),
                          value: inspectedTransaction.descriptionDirty,
                        },
                      ]
                    : []),
                  {
                    key: "category",
                    label: t("category"),
                    value: isSplitTransaction(inspectedTransaction)
                      ? splitSummaryLabel(inspectedTransaction.splits ?? [])
                      : inspectedTransaction.appuserTransactionCategories[0]
                        ? splitCategoryLabel(
                            inspectedTransaction
                              .appuserTransactionCategories[0],
                          )
                        : "—",
                  },
                  ...(inspectedTransaction.installment
                    ? [
                        {
                          key: "installment",
                          label: t("installments.title"),
                          value: (
                            <InstallmentBadge
                              installment={inspectedTransaction.installment}
                            />
                          ),
                        },
                      ]
                    : []),
                  {
                    key: "tags",
                    label: t("transactionTags.label"),
                    value:
                      inspectedTransaction.tags &&
                      inspectedTransaction.tags.length > 0 ? (
                        <TagChipList
                          tags={inspectedTransaction.tags}
                          max={50}
                        />
                      ) : (
                        "—"
                      ),
                  },
                  {
                    key: "balance",
                    label: t("balance"),
                    value: (
                      <Amount
                        value={
                          (inspectedRow ?? inspectedTransaction)
                            .appuserCurrencyBalance
                        }
                        currency={inspectedTransaction.appuserCurrencyKey.code}
                        className="font-mono"
                      />
                    ),
                  },
                ]}
              />
            ) : null}
            {inspectedTransaction &&
            isSplitTransaction(inspectedTransaction) ? (
              <section className="border-border mt-2 border-t pt-3">
                <h3 className="text-muted-foreground text-sm">
                  {t("transactionSplit.lines")}
                </h3>
                <TransactionSplitLinesList transaction={inspectedTransaction} />
              </section>
            ) : null}
            {inspectedTransaction ? (
              <TransactionReimbursementLinksList
                transaction={inspectedTransaction}
                canOpen={(transactionKey) =>
                  loadedTransaction(transactionKey) !== null
                }
                onOpenLinked={(transactionKey) =>
                  openLinkedTransaction(inspectedTransaction, transactionKey)
                }
              />
            ) : null}
            {inspectedTransaction?.transactionMerchantKey ? (
              <MerchantDetails
                // A fresh form per merchant, never one prefilled from the last row.
                key={
                  inspectedTransaction.transactionMerchantKey
                    .transactionMerchantKey
                }
                merchant={inspectedTransaction.transactionMerchantKey}
                // The drawer holds a snapshot of the row; show the saved merchant
                // now rather than after the list refetches.
                onSaved={(merchant) =>
                  setInspectedTransaction((current) =>
                    current?.transactionMerchantKey?.transactionMerchantKey ===
                    merchant.transactionMerchantKey
                      ? { ...current, transactionMerchantKey: merchant }
                      : current,
                  )
                }
              />
            ) : null}
          </InspectorDrawer>

          {mobileTransactionsList()}
          {!!withMultiSelectRow && (
            <TransactionReviewControl
              transactions={selectedTransactions}
              onResetSelection={resetRowSelection}
              selectAllMatching={
                selectionFilter &&
                filtersAppliedByServer &&
                selectAllMatchingIsWritable(
                  selectionFilter,
                  readOnlyAccountKeys,
                ) &&
                pageFullySelected &&
                serverTotal != null &&
                serverTotal > selectedTransactions.length
                  ? {
                      total: serverTotal,
                      filter: transactionSelectionFilter(selectionFilter),
                      includesHidden: selectionFilter.includeHidden === true,
                      selected: allMatchingSelected,
                      onSelect: () => setAllMatchingSelected(true),
                    }
                  : undefined
              }
            />
          )}
          {transactionData && (
            <>
              <AccountTransactionEditSheet
                transaction={transactionData}
                categories={categories}
                isOpen={editTransactionModalIsOpen}
                onFundGoal={(request) => {
                  setFundGoalTransaction(request);
                  closeEditTransactionModal();
                }}
                onOpenChange={(open) => {
                  if (!open) {
                    closeEditTransactionModal();
                  }
                }}
              />
              <AccountTransactionDeleteModal
                isOpen={deleteTransactionModalIsOpen}
                transaction={transactionData}
                closeModal={closeDeleteTransactionModal}
              />
            </>
          )}
          <TransactionMatchDialog
            transaction={matching?.transaction ?? null}
            mode={matching?.mode ?? "compare"}
            onClose={() => setMatching(null)}
          />
          {fundGoalTransaction && (
            <FundTransactionFromGoalDialog
              currencyCode={fundGoalTransaction.currencyCode}
              isOpen
              maxAmount={fundGoalTransaction.maxAmount}
              onOpenChange={(open) => {
                if (!open) setFundGoalTransaction(null);
              }}
              transactionKey={fundGoalTransaction.transactionKey}
            />
          )}
        </>
      );
    },
  );

AccountTransactionsTable.displayName = "AccountTransactionsTable";

export default AccountTransactionsTable;

/**
 * "Select all N matching" sends the list's filter, so the server would act on rows the page
 * never loaded. It is offered only when no view-only account can be among them: the person has
 * none, or the account filter names only accounts they may change.
 */
function selectAllMatchingIsWritable(
  filter: TransactionListFilter,
  readOnlyAccountKeys: ReadonlySet<number>,
): boolean {
  if (readOnlyAccountKeys.size === 0) return true;
  const accountKeys = filter.accountKeys ?? [];
  return (
    accountKeys.length > 0 &&
    accountKeys.every((key) => !readOnlyAccountKeys.has(Number(key)))
  );
}
