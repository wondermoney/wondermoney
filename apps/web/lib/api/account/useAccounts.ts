import { useMutation, useQuery, useQueryClient, type UseQueryOptions } from "@tanstack/react-query";
import type { AxiosInstance } from "axios";

import type { FxStatus } from "@/lib/fx/fx-status";
import { viewerTimeZoneParams } from "@/lib/reports/viewer-timezone";
import type { SupportedCurrencyCodes } from "@/lib/utils/currencySymbol";

import api from "../api";
import { creditCardSummariesRootKey } from "./creditCardSummariesKeys";

export type SyncStaleness = "error" | "fresh" | "stale" | "very_stale";

/**
 * The caller's access to an account: its owner, or a member who may edit it (`write`) or only
 * see it (`read`). A household viewer always reads. `lib/account/account-access.ts` holds the
 * checks the screens use.
 */
export type AccountAccess = "owner" | "read" | "write";

export interface SyncStatus {
  staleness: SyncStaleness;
  lastSyncedAt: string | null;
  hasOpenIncident: boolean;
}

export interface Account {
  accountKey: number;
  accountName: string | null;
  accountFinancialInstitutionKey: {
    displayName: string | null;
    logoUrl: string | null;
  } | null;
  balance: number | null;
  currencyKey: { code: SupportedCurrencyCodes };
  appuserCurrencyBalance: number | null;
  accountOwnerAppuserKey: { currencyKey: { code: string } };
  refreshedAt: string | null;
  /**
   * Set while the balance is derived from the transactions because the bank sent none; the
   * balance is then shown as of `refreshedAt`. Optional so older fixtures still type-check;
   * `normalizeAccount` always fills it.
   */
  balanceDerivedAt?: string | null;
  /**
   * Since when the bank no longer gives access to this account (closed there, or left out of the
   * consent); null while it does. Optional so older fixtures still type-check; `normalizeAccount`
   * always fills it.
   */
  bankUnavailableSince?: string | null;
  source: "manual" | "open_banking";
  /** The account type ('CHECKING', 'SAVINGS', 'INVESTMENT', ...), or null when none was set. */
  accountType?: string | null;
  /**
   * Which file the account's CSV import reads: its bank's statement export ("bank"), or the
   * generic CSV format, for any other bank or an account without one ("generic").
   */
  csvImportFormat: AccountCsvImportFormat;
  // Household sharing and per-account privacy
  isPrivate: boolean;
  isOwnedByViewer: boolean;
  ownerFirstName: string | null;
  /** The caller's access; every edit action is hidden when it is `read`. */
  myAccess: AccountAccess;
  /**
   * A closed account keeps its history but takes no statement import, so the import's account
   * mapping leaves it out. Optional so fixtures written before it still type-check; an API that
   * does not send it reads as open.
   */
  closed?: boolean;
  /**
   * Member attribution (issue #96). Optional so fixtures written before it still type-check;
   * `normalizeAccount` always fills them. A joint account's spending counts as Shared; it does
   * not change who can see the account.
   */
  isJoint?: boolean;
  ownerAppuserKey?: number | null;
  /** Whose money the account is by default: a member, or Shared (`appuserKey` null). */
  attribution?: AccountAttribution;
  /** Current balance net of pending transactions. Null when unknown. */
  availableBalance: number | null;
  appuserCurrencyAvailableBalance: number | null;
  /**
   * The bank's balance plus the entries people typed that the bank has not sent yet; null when it is no
   * different. Shown on the account's own page only: no list, total or chart counts it. Optional so older
   * fixtures still type-check; `normalizeAccount` always fills it.
   */
  expectedBalance?: ExpectedBalance | null;
  /** Sync freshness signal for open-banking accounts. Null for manual/unknown. */
  syncStatus: SyncStatus | null;
  /**
   * How `appuserCurrencyBalance` was converted from the account's currency
   * (`lib/fx/fx-status.ts`); null when the API did not say.
   */
  fxStatus?: FxStatus | null;
  /** The date of the old rate a `provisional` balance was converted at. */
  fxRateDate?: string | null;
  /** The card's cycle and limit, or null when the account is not a credit card. */
  creditCard?: CreditCardSettings | null;
}

export interface ExpectedBalance {
  /** In the account's currency. */
  balance: number;
  /** In the owner's currency, like `appuserCurrencyBalance`; null when a rate is missing. */
  appuserCurrencyBalance: number | null;
  /** Newest first. The bank's balance plus their amounts is `balance`. */
  entries: ExpectedBalanceEntry[];
}

export interface ExpectedBalanceEntry {
  /** What it adds, signed, in the account's currency. */
  amount: number;
  description: string | null;
  merchantName: string | null;
  /** ISO. */
  transactionDate: string;
  transactionKey: number;
}

export type AccountCsvImportFormat = "bank" | "generic";

/** A member (their key and name), or Shared when `appuserKey` is null. */
export interface AccountAttribution {
  appuserKey: number | null;
  displayName: string | null;
}

/**
 * A credit card's cycle and limit, as the API stores it. Present only on an account the user (or
 * the bank's own cash account type) marked as a card.
 */
export interface CreditCardSettings {
  statementCloseDay: number;
  paymentDueDay: number;
  creditLimit: number | null;
  minimumPaymentPercent: number | null;
}

/** Accounts left out of the viewer-currency total for want of a balance or an exchange rate. */
export interface AccountsBalanceCompleteness {
  currencyCode: string;
  isComplete: boolean;
  unconvertedAccounts: number;
  unconvertedCurrencies: string[];
}

export interface GetAccountsResponse {
  accounts: Account[];
  /** Viewer's currency code for `totalBalance`; absent on payloads from older servers. */
  currencyCode?: string;
  /** Sum of convertible accounts in `currencyCode`, matching the balance chart's point for today. */
  totalBalance?: number | null;
  /** Accounts left out of `totalBalance`, matching the series' today completeness. */
  completeness?: AccountsBalanceCompleteness;
}

export interface AccountWire {
  accountKey: number;
  accountName?: string | null;
  accountFinancialInstitutionKey?: {
    displayName?: string | null;
    logoUrl?: string | null;
  } | null;
  balance?: number | null;
  currencyKey: { code: string };
  appuserCurrencyBalance?: number | null;
  accountOwnerAppuserKey: { currencyKey: { code: string } };
  refreshedAt?: string | null;
  balanceDerivedAt?: string | null;
  bankUnavailableSince?: string | null;
  source?: string | null;
  accountType?: string | null;
  csvImportFormat?: string | null;
  isPrivate?: boolean;
  isOwnedByViewer?: boolean;
  ownerFirstName?: string | null;
  myAccess?: string | null;
  isJoint?: boolean;
  ownerAppuserKey?: number | null;
  attribution?: { appuserKey?: number | null; displayName?: string | null } | null;
}

export interface GetAccountsWireResponse {
  accounts: AccountWire[];
  currencyCode?: string;
  totalBalance?: number | null;
  completeness?: {
    currencyCode?: string;
    isComplete?: boolean;
    unconvertedAccounts?: number;
    unconvertedCurrencies?: string[];
  };
}

const INVALID_ACCOUNTS_RESPONSE = "Invalid accounts response";

function invalidAccountsResponse(): Error {
  return new Error(INVALID_ACCOUNTS_RESPONSE);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeNullableString(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw invalidAccountsResponse();
  return value;
}

function normalizeNullableBalance(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw invalidAccountsResponse();
  }
  return value;
}

function normalizeCurrencyCode(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value)) {
    throw invalidAccountsResponse();
  }
  return value;
}

function normalizeAccountCurrencyCode(value: unknown): SupportedCurrencyCodes {
  return normalizeCurrencyCode(value) as SupportedCurrencyCodes;
}

const VALID_ACCESS = new Set<AccountAccess>(["owner", "read", "write"]);

// Lenient: an API from before per-account sharing sends no `myAccess`, and then every account
// the caller sees is theirs or editable, as it was.
function normalizeAccess(
  value: unknown,
  isOwnedByViewer: boolean,
): AccountAccess {
  if (VALID_ACCESS.has(value as AccountAccess)) return value as AccountAccess;
  return isOwnedByViewer ? "owner" : "write";
}

const VALID_FX_STATUS = new Set<FxStatus>(["exact", "missing", "provisional"]);

const VALID_STALENESS = new Set<SyncStaleness>([
  "error",
  "fresh",
  "stale",
  "very_stale",
]);

// Lenient: these fields are additive, so an old/partial payload degrades to null rather than
// failing the whole accounts response.
function normalizeSyncStatus(value: unknown): SyncStatus | null {  if (!isRecord(value)) return null;
  const staleness = value.staleness;
  if (
    typeof staleness !== "string" ||
    !VALID_STALENESS.has(staleness as SyncStaleness)
  ) {
    return null;
  }
  return {
    staleness: staleness as SyncStaleness,
    lastSyncedAt:
      typeof value.lastSyncedAt === "string" ? value.lastSyncedAt : null,
    hasOpenIncident: value.hasOpenIncident === true,
  };
}

function normalizeMemberKey(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : null;
}

// Lenient, like the sync status: an older API sends no attribution, which reads as Shared.
function normalizeAttribution(value: unknown): AccountAttribution {
  if (!isRecord(value)) return { appuserKey: null, displayName: null };
  return {
    appuserKey: normalizeMemberKey(value.appuserKey),
    displayName:
      typeof value.displayName === "string" ? value.displayName : null,
  };
}

function normalizeCreditCardSettings(
  value: unknown,
): CreditCardSettings | null {
  if (!isRecord(value)) return null;
  const close = value.statementCloseDay;
  const due = value.paymentDueDay;
  if (
    typeof close !== "number" ||
    !Number.isInteger(close) ||
    close < 1 ||
    close > 31 ||
    typeof due !== "number" ||
    !Number.isInteger(due) ||
    due < 1 ||
    due > 31
  ) {
    return null;
  }
  return {
    statementCloseDay: close,
    paymentDueDay: due,
    creditLimit:
      typeof value.creditLimit === "number" &&
      Number.isFinite(value.creditLimit)
        ? value.creditLimit
        : null,
    minimumPaymentPercent:
      typeof value.minimumPaymentPercent === "number" &&
      Number.isFinite(value.minimumPaymentPercent)
        ? value.minimumPaymentPercent
        : null,
  };
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const textOrNull = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

// Lenient: an older API sends none. A figure whose entries can't all be read is left out, since it
// would not add up to what the list under it says.
function normalizeExpectedBalance(value: unknown): ExpectedBalance | null {
  if (!isRecord(value) || !isFiniteNumber(value.balance)) return null;
  if (!Array.isArray(value.entries) || value.entries.length === 0) return null;
  const entries: ExpectedBalanceEntry[] = [];
  for (const entry of value.entries as unknown[]) {
    if (
      !isRecord(entry) ||
      !isFiniteNumber(entry.amount) ||
      !isFiniteNumber(entry.transactionKey) ||
      typeof entry.transactionDate !== "string"
    ) {
      return null;
    }
    entries.push({
      amount: entry.amount,
      description: textOrNull(entry.description),
      merchantName: textOrNull(entry.merchantName),
      transactionDate: entry.transactionDate,
      transactionKey: entry.transactionKey,
    });
  }
  return {
    balance: value.balance,
    appuserCurrencyBalance: isFiniteNumber(value.appuserCurrencyBalance)
      ? value.appuserCurrencyBalance
      : null,
    entries,
  };
}

function normalizeAccount(account: unknown): Account {
  if (!isRecord(account)) throw invalidAccountsResponse();

  const accountKey = account.accountKey;
  if (
    typeof accountKey !== "number" ||
    !Number.isFinite(accountKey) ||
    !Number.isInteger(accountKey) ||
    accountKey <= 0
  ) {
    throw invalidAccountsResponse();
  }

  const currencyKey = account.currencyKey;
  const owner = account.accountOwnerAppuserKey;
  if (
    !isRecord(currencyKey) ||
    !isRecord(owner) ||
    !isRecord(owner.currencyKey)
  ) {
    throw invalidAccountsResponse();
  }

  const institution = account.accountFinancialInstitutionKey;
  if (
    institution !== undefined &&
    institution !== null &&
    !isRecord(institution)
  ) {
    throw invalidAccountsResponse();
  }

  const refreshedAt = normalizeNullableString(account.refreshedAt);
  if (refreshedAt !== null && !Number.isFinite(Date.parse(refreshedAt))) {
    throw invalidAccountsResponse();
  }

  let source: Account["source"];
  if (account.source === undefined || account.source === null) {
    source = refreshedAt ? "open_banking" : "manual";
  } else if (account.source === "manual" || account.source === "open_banking") {
    source = account.source;
  } else {
    throw invalidAccountsResponse();
  }

  return {
    accountKey,
    accountName: normalizeNullableString(account.accountName),
    accountFinancialInstitutionKey:
      institution === undefined || institution === null
        ? null
        : {
            displayName: normalizeNullableString(institution.displayName),
            logoUrl: normalizeNullableString(institution.logoUrl),
          },
    balance: normalizeNullableBalance(account.balance),
    currencyKey: {
      code: normalizeAccountCurrencyCode(currencyKey.code),
    },
    appuserCurrencyBalance: normalizeNullableBalance(
      account.appuserCurrencyBalance,
    ),
    accountOwnerAppuserKey: {
      currencyKey: {
        code: normalizeCurrencyCode(owner.currencyKey.code),
      },
    },
    refreshedAt,
    // Lenient: an API from before derived balances sends none, and an unreadable date says nothing.
    balanceDerivedAt:
      typeof account.balanceDerivedAt === "string" &&
      Number.isFinite(Date.parse(account.balanceDerivedAt))
        ? account.balanceDerivedAt
        : null,
    // Lenient in the same way: an API from before this field sends none.
    bankUnavailableSince:
      typeof account.bankUnavailableSince === "string" &&
      Number.isFinite(Date.parse(account.bankUnavailableSince))
        ? account.bankUnavailableSince
        : null,
    // Transitional compatibility for payloads deployed before `source` existed.
    source,
    accountType:
      typeof account.accountType === "string" ? account.accountType : null,
    // Lenient: a missing or unknown value reads as the generic format.
    csvImportFormat: account.csvImportFormat === "bank" ? "bank" : "generic",
    // Household fields default off for payloads deployed before these existed.
    isPrivate: account.isPrivate === true,
    isOwnedByViewer: account.isOwnedByViewer === true,
    ownerFirstName: normalizeNullableString(account.ownerFirstName),
    myAccess: normalizeAccess(
      account.myAccess,
      account.isOwnedByViewer === true,
    ),
    closed: account.closed === true,
    isJoint: account.isJoint === true,
    ownerAppuserKey: normalizeMemberKey(account.ownerAppuserKey),
    attribution: normalizeAttribution(account.attribution),
    availableBalance: normalizeNullableBalance(account.availableBalance),
    appuserCurrencyAvailableBalance: normalizeNullableBalance(
      account.appuserCurrencyAvailableBalance,
    ),
    expectedBalance: normalizeExpectedBalance(account.expectedBalance),
    syncStatus: normalizeSyncStatus(account.syncStatus),
    // Lenient: an unknown or absent status reads as "not said".
    fxStatus: VALID_FX_STATUS.has(account.fxStatus as FxStatus)
      ? (account.fxStatus as FxStatus)
      : null,
    fxRateDate:
      typeof account.fxRateDate === "string" ? account.fxRateDate : null,
    creditCard: normalizeCreditCardSettings(account.creditCard),
  };
}

function normalizeAccountsCompleteness(
  value: unknown,
): AccountsBalanceCompleteness | undefined {
  if (!isRecord(value)) return undefined;
  const currencyCode = value.currencyCode;
  const isComplete = value.isComplete;
  const unconvertedAccounts = value.unconvertedAccounts;
  const unconvertedCurrencies = value.unconvertedCurrencies;
  if (
    typeof currencyCode !== "string" ||
    !/^[A-Z]{3}$/.test(currencyCode) ||
    typeof isComplete !== "boolean" ||
    typeof unconvertedAccounts !== "number" ||
    !Number.isInteger(unconvertedAccounts) ||
    unconvertedAccounts < 0 ||
    !Array.isArray(unconvertedCurrencies) ||
    !unconvertedCurrencies.every((code) => typeof code === "string")
  ) {
    return undefined;
  }
  return {
    currencyCode,
    isComplete,
    unconvertedAccounts,
    unconvertedCurrencies: unconvertedCurrencies as string[],
  };
}

export function normalizeAccountsResponse(
  response: unknown,
): GetAccountsResponse {
  if (!isRecord(response) || !Array.isArray(response.accounts)) {
    throw invalidAccountsResponse();
  }

  const normalized: GetAccountsResponse = {
    accounts: response.accounts.map(normalizeAccount),
  };

  if (
    typeof response.currencyCode === "string" &&
    /^[A-Z]{3}$/.test(response.currencyCode)
  ) {
    normalized.currencyCode = response.currencyCode;
  }
  if (
    response.totalBalance === null ||
    (typeof response.totalBalance === "number" &&
      Number.isFinite(response.totalBalance))
  ) {
    normalized.totalBalance = response.totalBalance;
  }
  const completeness = normalizeAccountsCompleteness(response.completeness);
  if (completeness) {
    normalized.completeness = completeness;
  }

  return normalized;
}

/**
 * Fetches all accounts from the API.
 * Can be used in both Server Components and Client Components.
 *
 * @param apiClient - Optional Axios instance. Defaults to client-side API.
 * @example
 * ```tsx
 * // Server Component
 * const api = await getServerApi(locale)
 * const data = await getAccounts(api)
 *
 * // Client Component
 * const { data } = useAccounts()
 * ```
 */
export async function getAccounts(
  apiClient: AxiosInstance = api,
): Promise<GetAccountsResponse> {
  const response = await apiClient.get<GetAccountsWireResponse>("/v1/account", {
    params: viewerTimeZoneParams(),
  });
  return normalizeAccountsResponse(response?.data);
}

export default function useAccounts<R = GetAccountsResponse>(
  options?: Omit<
    UseQueryOptions<GetAccountsResponse, Error, R>,
    "queryKey" | "queryFn"
  >,
) {
  return useQuery({
    queryKey: ["accounts"],
    queryFn: () => getAccounts(),
    ...options,
  });
}

/**
 * Saves this member's account order. The order is per member, so it never changes what the
 * other household member sees. The list is refetched because the API sorts unordered accounts
 * after the placed ones by name.
 */
export function useReorderAccounts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (accountIds: number[]) => {
      await api.put("/v1/account/order", { accountIds });
    },
    // Only the order moves: no balance, list or total changes. Home lists the cards in it too.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["accounts"] }),
        queryClient.invalidateQueries({ queryKey: creditCardSummariesRootKey }),
      ]),
  });
}
