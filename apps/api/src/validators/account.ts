import { Buffer } from 'buffer';

import { z } from 'zod';

import { CategorizationConfidence } from '@entity/Transaction';
import { statementMappingSchema } from '@service/account/account-statement-mapping.schema';
import { MEMBER_FILTER_VALUE, parseMemberFilter, SHARED_MEMBER } from '@service/household/member-attribution';
import { TRANSFER_DESTINATION_TYPES, USER_SETTABLE_TYPES } from '@service/transaction/transaction-transfer.service';
import { bytesMatchContentType } from '@utils/file-signature';
import { memberQuery } from '@validators/net-worth';
import { boundedLimit, finiteAmount, importFileNameInput, positiveIntId, validDate, viewerTimeZone } from '@validators/shared';
import { tagIdList } from '@validators/tag';

function magicByteMatches(buffer: unknown, mimetype: string): boolean {
  if (!Buffer.isBuffer(buffer)) return false;
  return bytesMatchContentType(buffer, mimetype);
}

export const updateTransactionRequestSchema = z.object({
  body: z.object({
    categoryKey: z.string().optional().transform((val) => (val ? positiveIntId.parse(val) : undefined)),
    /** The editable description. The original bank description is preserved. */
    description: z.string().trim().max(255).optional(),
    /** The transaction's note; null or an empty string clears it. */
    notes: z.string().max(1000).nullable().optional(),
    /** "Mark as transfer" and its undo; see `transaction-transfer.service.ts`. */
    transactionType: z.enum(USER_SETTABLE_TYPES).optional(),
    /** Explicitly link or add the corresponding manual deposit. An amount is in the receiving currency. */
    transferIncoming: z.object({ amount: finiteAmount.optional() }).optional(),
    /**
     * Whether the client can ask what becomes of the entry added with an outgoing transfer when a new
     * amount can't be carried over to it (`paired-entry.service.ts`). A field of its own: a server from
     * before it ignores it, where it would refuse a new value of `pairedEntry`.
     */
    asksAboutEntry: z.boolean().optional(),
    /** What to do with the manual entry added with an outgoing transfer, on undo, redirect or a new amount (`update`). */
    pairedEntry: z.enum(['keep', 'delete', 'update']).optional(),
    /** With `update`, what the entry's account received, in its currency. */
    pairedEntryAmount: finiteAmount.optional(),
    /** The question `pairedEntry` answers after a new amount: `details.question` of the refusal. */
    pairedEntryQuestion: z.string().max(64).optional(),
    /** Where an outgoing transfer went; null clears it. */
    transferDestination: z.object({ key: positiveIntId, type: z.enum(TRANSFER_DESTINATION_TYPES) }).nullable().optional(),
    /**
     * "Spent by": the member the money is attributed to, `shared` for the household, or null to
     * follow the account again (its owner, or Shared on a joint account). A member must belong to
     * the transaction's household.
     */
    attributedAppuserKey: z.union([z.literal(SHARED_MEMBER), positiveIntId]).nullable().optional(),
    /** Moves the row to the credit-card statement containing this date; null uses the bank's date. */
    statementDateOverride: validDate.nullable().optional(),
    transactionDate: z.iso.date().transform((day) => new Date(day)).nullable().optional()
      .describe('The transaction\'s day. On one the bank sent (`ownDateEditable`), a day of the person\'s own beside the bank\'s date, at most 31 days from it and not in the future; null goes back to the bank\'s date.'),
    updatedAmount: finiteAmount.optional(),
    /**
     * The currency `updatedAmount` is in: the one the transaction is shown in (the default), or its
     * account's, to say what the account was charged for a transaction in another currency.
     */
    settlementCurrency: z.string().trim().regex(/^[A-Z]{3}$/, 'Currency codes are three capital letters').optional(),
  }).refine((body) => body.settlementCurrency === undefined || body.updatedAmount !== undefined, { message: 'settlementCurrency needs updatedAmount', path: ['settlementCurrency'] }),
  params: z.object({ transactionId: positiveIntId }),
});
export const transferPreviewRequestSchema = z.object({
  params: z.object({ transactionId: positiveIntId }),
  query: z.object({
    accountKey: positiveIntId,
    transactionDate: z.iso.date().transform((day) => new Date(day)).optional(),
    updatedAmount: finiteAmount.optional(),
  }),
});

export const getTransactionHistoryRequestSchema = z.object({ params: z.object({ transactionId: positiveIntId }) });

/**
 * The three server-side filters of the transactions table.
 *
 * Accepted repeated (`?accountKeys=1&accountKeys=2`) or comma-separated (`?accountKeys=1,2`), since
 * both shapes reach an Express query depending on how the client serialises. Empty strings are
 * dropped so a cleared filter reads as "no filter" rather than as a filter matching nothing.
 */
const csvList = z
  .union([z.string(), z.number(), z.array(z.union([z.string(), z.number()]))])
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    // Numbers arrive only in a JSON body (a bulk request's `filter`); a query string is all text.
    const parts = (Array.isArray(val) ? val : [val])
      .flatMap((entry) => String(entry).split(','))
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
    return parts.length > 0 ? parts : undefined;
  });

/** The client's sentinel for "transactions with no category at all". Kept identical to the web value. */
const UNCATEGORIZED_FILTER_VALUE = '__uncategorized__';

const csvIntList = csvList.transform((parts) => (parts ? parts.map((part) => positiveIntId.parse(part)) : undefined));

/** Category keys, plus the `__uncategorized__` sentinel which is not a key and must survive parsing. */
const csvCategoryList = csvList.transform((parts) =>
  parts
    ? {
        includeUncategorized: parts.includes(UNCATEGORIZED_FILTER_VALUE),
        keys: parts.filter((part) => part !== UNCATEGORIZED_FILTER_VALUE).map((part) => positiveIntId.parse(part)),
      }
    : undefined,
);
/**
 * The member filter (`member-attribution.ts`): members' appuser keys, or `shared` for the household's
 * joint money; a row matches when it is attributed to any of them. Absent or empty: no filter.
 */
const csvMemberList = csvList
  .refine((parts) => parts === undefined || parts.every((part) => MEMBER_FILTER_VALUE.test(part)), { message: 'Member keys must be positive integers or "shared"' })
  .transform((parts) => parseMemberFilter(parts));

/** `true`/`false` from a query string (any other value reads as false); absent stays undefined. */
const queryBoolean = z.union([z.boolean(), z.string()]).optional().transform((val) => (typeof val === 'undefined' ? undefined : typeof val === 'boolean' ? val : val.toLowerCase() === 'true'));

/**
 * The scope options a report passes to list exactly its rows (`listFiltersForReport`,
 * `transaction-scope.ts`). Absent, the list shows what it always has: every status but EXPIRED,
 * transfers and every category included.
 */
const transactionScopeQuery = {
  direction: z.enum(['in', 'out']).optional(),
  excludeNonSpending: queryBoolean,
  excludeTransfers: queryBoolean,
  memberCurrency: z.string().trim().regex(/^[A-Z]{3}$/, 'Currency codes are three capital letters').optional(),
  merchantKeys: csvIntList,
  /** Part of a merchant's name; matched ignoring case and accents, as text (no wildcards). */
  merchantSearch: z.string().trim().min(1).max(200).optional(),
  statuses: csvList.pipe(z.array(z.enum(['BOOKED', 'PENDING'])).optional()),
};

/**
 * The filters of `GET /v1/account/transaction`: which rows the list holds, apart from its paging.
 * A bulk change or delete takes the same object as `filter`, so "select all matching" acts on
 * exactly the rows the list shows.
 */
const transactionListFilterFields = {
  ...transactionScopeQuery,
  accountKeys: csvIntList,
  categoryKeys: csvCategoryList,
  confidence: z.enum(CategorizationConfidence).optional(),
  fromDate: validDate.optional(),
  includeHidden: queryBoolean,
  memberKeys: csvMemberList,
  tagKeys: csvIntList,
  timezone: viewerTimeZone,
  toDate: validDate.optional(),
  transactionTypes: csvList,
  unreviewedOnly: queryBoolean,
};

export const getTransactionsRequestSchema = z.object({ query: z.object({ ...transactionListFilterFields, cursor: z.string().trim().max(64).regex(/^(?:-?\d+|n)_\d+$/, 'Malformed cursor').optional(), includeEmptyAccounts: queryBoolean, limit: boundedLimit({ defaultValue: 100, max: 500 }).optional().default(100) }) });

/** The most transactions one bulk change or delete may select, by ids or by filter. */
export const BULK_TRANSACTION_LIMIT = 5000;

/**
 * Which transactions a bulk request acts on: `transactionIds`, or `filter` (the list's filters,
 * every matching row). Exactly one. The filter is strict: a key the list does not know is an error,
 * never ignored, because ignoring it would widen the selection.
 */
const bulkSelectionFields = {
  filter: z.object(transactionListFilterFields).strict().optional(),
  transactionIds: z.array(positiveIntId).min(1).max(BULK_TRANSACTION_LIMIT, `At most ${BULK_TRANSACTION_LIMIT} transactions in one request`).optional(),
};

const exactlyOneSelection = (body: { filter?: unknown; transactionIds?: unknown }) => (body.filter === undefined) !== (body.transactionIds === undefined);
const exactlyOneSelectionMessage = { message: 'Send either transactionIds or filter', path: ['transactionIds'] };

export const updateTransactionsRequestSchema = z.object({
  body: z
    .object({
      ...bulkSelectionFields,
      /** Tags to put on every selected row that does not carry them yet. */
      addTagIds: tagIdList.optional(),
      categoryId: z.string().optional().transform((val) => (val ? positiveIntId.parse(val) : undefined)),
      hidden: z.boolean().optional(),
      /** Tags to take off every selected row that carries them. */
      removeTagIds: tagIdList.optional(),
      reviewed: z.boolean().optional(),
    })
    .refine(exactlyOneSelection, exactlyOneSelectionMessage)
    .refine((body) => !(body.addTagIds ?? []).some((key) => (body.removeTagIds ?? []).includes(key)), { message: 'A tag cannot be both added and removed', path: ['removeTagIds'] }),
});

export const deleteTransactionsRequestSchema = z.object({
  body: z.object({ ...bulkSelectionFields, pairedEntry: z.enum(['keep', 'delete']).optional() }).refine(exactlyOneSelection, exactlyOneSelectionMessage),
});
export const deleteTransactionRequestSchema = z.object({
  params: z.object({ transactionId: positiveIntId }),
  query: z.object({ pairedEntry: z.enum(['keep', 'delete']).optional() }),
});
export const getAccountTransactionsRequestSchema = z.object({ query: z.object({ ...transactionScopeQuery, accountId: positiveIntId.optional(), categoryKeys: csvCategoryList, confidence: z.enum(CategorizationConfidence).optional(), cursor: z.string().trim().max(64).regex(/^(?:-?\d+|n)_\d+$/, 'Malformed cursor').optional(), fromDate: validDate.optional(), includeHidden: z.union([z.boolean(), z.string()]).optional().transform((val) => (typeof val === 'undefined' ? undefined : typeof val === 'boolean' ? val : val.toLowerCase() === 'true')), limit: boundedLimit({ defaultValue: 100, max: 500 }).optional().default(100), tagKeys: csvIntList, timezone: viewerTimeZone, toDate: validDate.optional(), transactionTypes: csvList, unreviewedOnly: z.union([z.boolean(), z.string()]).optional().transform((val) => (typeof val === 'undefined' ? undefined : typeof val === 'boolean' ? val : val.toLowerCase() === 'true')) }) });
/** The most merchants one request may name by key: one page of the report filters' merchant search. */
const MAX_MERCHANT_KEYS = 50;
export const getTransactionMerchantsRequestSchema = z.object({
  query: z.object({
    keys: csvIntList
      .refine((keys) => keys === undefined || keys.length <= MAX_MERCHANT_KEYS, { error: `At most ${MAX_MERCHANT_KEYS} merchant keys` })
      .describe(`Comma-separated merchant keys, at most ${MAX_MERCHANT_KEYS}: only those merchants, to name the ones a report link picked. The answer holds every one the caller may see, whatever \`limit\`; the others (another household's, deleted, or used only on deleted accounts or other members' private ones) are left out.`),
    limit: boundedLimit({ defaultValue: 20, max: 50 }).optional().default(20),
    search: z.string().trim().max(200).optional().default(''),
  }),
});
const MAX_OFFLINE_ACCOUNT_BALANCE = 999_999_999_999;
const offlineAccountBalance = z.preprocess(
  (value) => typeof value === 'string' ? value.trim() : value,
  finiteAmount.pipe(z.number().min(-MAX_OFFLINE_ACCOUNT_BALANCE).max(MAX_OFFLINE_ACCOUNT_BALANCE)),
).describe(`A signed decimal balance between -${MAX_OFFLINE_ACCOUNT_BALANCE} and ${MAX_OFFLINE_ACCOUNT_BALANCE}.`);

export const createOfflineAccountRequestSchema = z.object({ body: z.object({ accountTypeId: positiveIntId.optional(), currencyId: positiveIntId, currentBalance: offlineAccountBalance, financialInstitutionId: z.number().optional(), name: z.string().trim().min(1).max(100), returnAccountKey: z.boolean().optional() }) });
/** Notes on a new transaction, typed by hand or while confirming a scanned receipt. */
const transactionNotes = z.string().max(1000).nullable().optional();
const transactionExchangeRate = z.string().optional().transform((value, ctx) => {
  if (!value) return undefined;
  const rate = finiteAmount.safeParse(value);
  if (rate.success && rate.data > 0) return rate.data;
  ctx.addIssue({ code: 'custom', message: 'Exchange rate must be a positive decimal' });
  return z.NEVER;
});

export const createTransactionRequestSchema = z.object({ body: z.object({ categoryId: z.string().nullable().optional().transform((val) => (val ? positiveIntId.parse(val) : undefined)), description: z.string().max(500).optional().transform((val) => (val ? val : undefined)), entryPoint: z.literal('onboarding').optional(), exchangeRate: transactionExchangeRate, notes: transactionNotes, originalAmount: z.string().optional().transform((val) => (val ? finiteAmount.parse(val) : undefined)), originalCurrencyId: z.string().optional().transform((val) => (val ? positiveIntId.parse(val) : undefined)), settlementAmount: finiteAmount, settlementCurrencyId: positiveIntId, tagIds: tagIdList.optional(), transactionDate: validDate, transactionMerchantId: z.number().nullable().optional(), transactionMerchantName: z.string().max(200).nullable().optional().transform((val) => (val ? val : undefined)), transactionTypeId: positiveIntId }), params: z.object({ accountId: positiveIntId }) });
export const createTransactionOCRImportRequestSchema = z.object({ file: z.object({ buffer: z.instanceof(Buffer), encoding: z.string(), fieldname: z.string(), mimetype: z.string(), originalname: z.string(), size: z.number() }).refine((file) => file.size <= 5000000, `Max file size is 5MB.`).refine((file) => ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.mimetype), 'Only .jpg, .jpeg, .png, .webp and .pdf formats are supported.').refine((file) => magicByteMatches(file.buffer, file.mimetype), 'Uploaded file content does not match the declared file type.') });

const LEADING_DATE = /^(\d{4})-(\d{2})-(\d{2})/;
const isoDateTime = z.union([z.iso.datetime({ offset: true }), z.iso.datetime({ local: true })]);

function isRealCalendarDate(value: string): boolean {
  const match = LEADING_DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * The model reads the date off the receipt, which usually prints a calendar day and rarely a time
 * zone. Accept a full ISO date-time, a date-time without an offset (read as UTC), or a bare date
 * (pinned to 12:00 UTC so the calendar day survives conversion to any user's local time), and
 * normalise all of them to an ISO string.
 */
const ocrTransactionDate = z.string().transform((value, ctx) => {
  const trimmed = value.trim();
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(trimmed);

  if ((!isDateOnly && !isoDateTime.safeParse(trimmed).success) || !isRealCalendarDate(trimmed)) {
    ctx.addIssue({ code: 'custom', message: 'Invalid transaction date' });
    return z.NEVER;
  }

  if (isDateOnly) return new Date(`${trimmed}T12:00:00.000Z`).toISOString();
  const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed);
  return new Date(hasOffset ? trimmed : `${trimmed}Z`).toISOString();
});

/** Symbols that mean one currency. A bare `$` or `kr` is several, so it is left to the person. */
const OCR_CURRENCY_SYMBOLS = new Map([['£', 'GBP'], ['€', 'EUR'], ['US$', 'USD']]);

/** The currency code the model read, or undefined when its answer names none: the rest of the receipt still stands. */
const ocrCurrencyCode = z.string().transform((value) => {
  const written = value.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(written) ? written : OCR_CURRENCY_SYMBOLS.get(written);
});

export const transactionOCRModelOutputSchema = z
  .object({
    settlementAmount: z.number(),
    settlementCurrency: ocrCurrencyCode,
    transactionDate: ocrTransactionDate,
    transactionMerchantName: z.string().trim().max(200),
  })
  .strict();

export const acceptTransactionOCRImportRequestSchema = z.object({ body: z.object({ accountId: positiveIntId, categoryIds: z.array(z.string()).nullable().optional().transform((val) => val?.map((v) => positiveIntId.parse(v))), description: z.string().max(500).optional().transform((val) => (val ? val : undefined)), exchangeRate: transactionExchangeRate, notes: transactionNotes, originalAmount: z.string().optional().transform((val) => (val ? finiteAmount.parse(val) : undefined)), originalCurrencyId: z.string().optional().transform((val) => (val ? positiveIntId.parse(val) : undefined)), settlementAmount: z.string().transform((val) => finiteAmount.parse(val)), settlementCurrencyId: positiveIntId, transactionDate: validDate, transactionMerchantId: z.number().nullable().optional(), transactionMerchantName: z.string().max(200).nullable().optional().transform((val) => (val ? val : undefined)), transactionTypeId: positiveIntId }), params: z.object({ transactionOCRImportId: positiveIntId }) });
export const rejectTransactionOcrImportRequestSchema = z.object({ params: z.object({ transactionOCRImportId: positiveIntId }) });
export const getAccountsMetricsRequestSchema = z.object({ query: z.object({ fromDate: validDate.optional(), timezone: viewerTimeZone, toDate: validDate.optional() }) });
/** A balance chart's period: whole days on the viewer's calendar, as two instants and the time zone. */
const balanceSeriesQuery = { fromDate: validDate.optional(), timezone: viewerTimeZone, toDate: validDate.optional() };
export const getBalanceSeriesRequestSchema = z.object({ query: z.object({ ...balanceSeriesQuery, accountKeys: csvIntList }) });
export const getAccountBalanceSeriesRequestSchema = z.object({ params: z.object({ accountId: positiveIntId }), query: z.object(balanceSeriesQuery) });
export const getAccountMetricsRequestSchema = z.object({ params: z.object({ accountId: positiveIntId }), query: z.object({ fromDate: validDate.optional(), timezone: viewerTimeZone }) });
/** Up to the end of today in any timezone: an opening date is when the account was opened, never later. */
const openingBalanceDate = validDate.refine((value) => value.getTime() <= Date.now() + 86_400_000, { message: 'openingBalanceDate cannot be in the future' });
/**
 * `openingBalance` / `openingBalanceDate` apply to manual and CSV accounts only, and start a
 * recalculation of the account's balances (`account-recalculation.service.ts`).
 */
export const updateAccountRequestSchema = z.object({
  body: z.object({
    accountName: z.string().trim().min(1).max(100).optional(),
    isPrivate: z.boolean().optional(),
    /** A joint account's money is Shared in reports and the member filter; owner only. */
    isJoint: z.boolean().optional(),
    openingBalance: finiteAmount.refine((value) => Math.abs(value) <= 999_999_999_999, { message: 'openingBalance is too large' }).optional(),
    openingBalanceDate: openingBalanceDate.optional(),
  }),
  params: z.object({ accountId: positiveIntId }),
});
/** The caller's account list in its new display order, each account once. */
export const reorderAccountsRequestSchema = z.object({
  body: z.object({
    accountIds: z
      .array(positiveIntId)
      .max(1000)
      .refine((keys) => new Set(keys).size === keys.length, { message: 'Each account may appear only once' }),
  }),
});
/**
 * `PUT /v1/account/:accountId/credit-card`: the card's cycle. Close and due days are 1–31 and the
 * cycle service clamps them to a short month's end. A null limit or minimum clears it.
 */
const dayOfMonth = z.number().int().min(1).max(31);
const nonNegativeAmount = finiteAmount.refine((value) => value >= 0, { message: 'Must not be negative' });
export const updateCreditCardRequestSchema = z.object({
  body: z.object({
    creditLimit: nonNegativeAmount.refine((value) => value <= 999_999_999_999, { message: 'creditLimit is too large' }).nullable().optional(),
    minimumPaymentPercent: finiteAmount.refine((value) => value >= 0 && value <= 100, { message: 'Must be between 0 and 100' }).nullable().optional(),
    paymentDueDay: dayOfMonth,
    statementCloseDay: dayOfMonth,
  }),
  params: z.object({ accountId: positiveIntId }),
});
export const getCreditCardStatementsRequestSchema = z.object({
  params: z.object({ accountId: positiveIntId }),
  query: z.object({ from: validDate.optional(), to: validDate.optional() }),
});
/** `GET /credit-cards`: every visible card's open statement, for Home; `member` narrows it like net worth's. */
export const getCreditCardSummariesRequestSchema = z.object({
  query: z.object({ member: memberQuery }),
});
/** `GET /:accountId/statements/:statementDate`: one statement, named by its close day. */
export const getCreditCardStatementDetailRequestSchema = z.object({
  params: z.object({ accountId: positiveIntId, statementDate: z.iso.date() }),
});
export const recalculateAccountRequestSchema = z.object({ params: z.object({ accountId: positiveIntId }) });
export const deleteAccountRequestSchema = z.object({ params: z.object({ accountId: positiveIntId }) });
export const getRecentTransactionsRequestSchema = z.object({ params: z.object({ accountId: positiveIntId }) });
export const getAccountPresignedUrlForUploadRequestSchema = z.object({ params: z.object({ accountId: positiveIntId }) });
export const startAccountCsvImportRequestSchema = z.object({ body: z.object({ bankName: z.string().optional(), correlationId: z.string().optional(), fileName: importFileNameInput.optional(), key: z.string().min(1), mapping: statementMappingSchema.optional() }), params: z.object({ accountId: positiveIntId }) });
export const previewAccountCsvImportRequestSchema = z.object({ body: z.object({ key: z.string().min(1), mapping: statementMappingSchema.optional() }), params: z.object({ accountId: positiveIntId }) });
export const getCategorySpendingRequestSchema = z.object({ query: z.object({ fromDate: validDate.optional(), limit: boundedLimit({ defaultValue: 100, max: 500 }).optional().default(100), memberKeys: csvMemberList, timezone: viewerTimeZone, toDate: validDate.optional() }) });
/** `timezone` is the calendar an entry waits for the bank by (`expectedBalance`); UTC without one. */
export const getAccountRequestSchema = z.object({ params: z.object({ accountId: positiveIntId }), query: z.object({ timezone: viewerTimeZone }) });
export const getAccountsRequestSchema = z.object({ query: z.object({ timezone: viewerTimeZone }) });
export const getAccountSharesRequestSchema = z.object({ params: z.object({ accountId: positiveIntId }) });
/**
 * `PUT /v1/account/:accountId/shares`: who sees and who changes the account, replaced as a whole.
 * `isPrivate: false` shares it with the whole household (everyone can edit) and takes no shares;
 * `isPrivate: true` shows it to the owner and the members listed, each `read` or `write`.
 */
export const putAccountSharesRequestSchema = z.object({
  body: z
    .object({
      isPrivate: z.boolean(),
      shares: z
        .array(z.object({ access: z.enum(['read', 'write']), appuserKey: positiveIntId }))
        .max(50)
        .refine((shares) => new Set(shares.map((share) => share.appuserKey)).size === shares.length, { message: 'Each member may appear only once' }),
    })
    .refine((body) => body.isPrivate || body.shares.length === 0, { message: 'A shared account takes no shares', path: ['shares'] }),
  params: z.object({ accountId: positiveIntId }),
});
export const getAccountOwnershipRequestSchema = z.object({ params: z.object({ accountId: positiveIntId }) });
/**
 * `PUT /v1/account/:accountId/ownership`: each member's share of the account, in percent, replaced
 * as a whole. The shares add up to 100, each with at most two decimals, for active members who can
 * see the account (checked by the service, 400 `account_ownership_invalid`). An empty list removes
 * them: the account is its owner's again, or Shared when joint. Net worth only.
 */
export const putAccountOwnershipRequestSchema = z.object({
  body: z.array(z.object({ appuserKey: positiveIntId, percent: z.number().min(0).max(100) })).max(50),
  params: z.object({ accountId: positiveIntId }),
});
export const getAccountsCashflowRequestSchema = z.object({ query: z.object({ fromDate: validDate.optional(), groupBy: z.enum(['day', 'month']).default('month'), memberKeys: csvMemberList, timezone: viewerTimeZone, toDate: validDate.optional() }) });
/**
 * `GET /v1/account/forecast`: the next `days` days of projected balances. The window is bounded
 * (30..90) so one request cannot expand years of a weekly series; `accountKeys` is filtered by the
 * caller's privacy scope in the service, never trusted as-is.
 */
export const getAccountsForecastRequestSchema = z.object({
  query: z.object({
    accountKeys: csvIntList,
    days: z.preprocess(
      (value) => typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value,
      z.number().int().min(30).max(90),
    ).default(30),
  }),
});
