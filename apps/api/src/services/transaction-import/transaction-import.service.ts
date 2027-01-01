import { randomUUID } from 'node:crypto';

import { DriverException, type FilterQuery, LockMode, raw, type RequiredEntityData } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import * as Sentry from '@sentry/node';
import { type AnalyticsImportFailureReason, type AnalyticsImportRowFailureClass, transactionImport } from '@wondermoney/shared';

import { statementImportLimits, type StatementImportLimits } from '@app/config/statement-import';
import { HIDDEN_FILTER, TENANT_FILTER } from '@app/database/filters/tenant-filter';
import { enqueueTransactionImportJob, type TransactionImportJobMode } from '@app/jobs/transaction-import.queue';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import type { HouseholdRole } from '@entity/AppuserTenant';
import { BackgroundOperation, BackgroundOperationStatus } from '@entity/BackgroundOperation';
import { Category } from '@entity/Category';
import type { Currency } from '@entity/Currency';
import { Tenant } from '@entity/Tenant';
import { BankWait, Transaction } from '@entity/Transaction';
import { TransactionAuditActorType, TransactionAuditEventType } from '@entity/TransactionAuditLog';
import { TransactionImportRow, TransactionImportRowDecision, TransactionImportRowStatus } from '@entity/TransactionImportRow';
import { type StatementExtraction, TransactionImportSession, TransactionImportSessionStatus } from '@entity/TransactionImportSession';
import { assertAccountsWritable, assertAccountWritable, loadAccountAccess, writableAccountKeys } from '@service/account/account-access';
import { bankBalanceCountsThrough } from '@service/account/account-csv-balance-recalculation.service';
import { resolveAccountCsvImportFormat } from '@service/account/account-csv-import-format';
import type { StatementMapping } from '@service/account/account-statement-mapping.schema';
import { buildStatementTransaction, followUpStatementImport, settleStatementImport, type StatementWriteContext, statementWriteContext } from '@service/account/account-statement-transaction';
import { getLimitedCsvObjectBuffer, SpreadsheetBusyError, validateCsvObjectKey } from '@service/account/csv-upload-boundary.service';
import { AiCompletionError } from '@service/ai/complete-json';
import { databaseRefusalSentence, type ImportFailureSummary, importReadFailureReason, importRowFailureClass, logImportNotCommitted, logImportReadFailure, summarizeImportFailures } from '@service/analytics/import-diagnostics';
import { importCommittedEventId, recordAccountCreated, recordServiceEvent } from '@service/analytics/service-events.service';
import { convertWithStatus, loadRateTable, rateScope } from '@service/currency/exchange-rate';
import { findActiveMembership } from '@service/household/household-membership.service';
import backgroundOperationService from '@service/operations/background-operation.service';
import type { Enqueue } from '@service/queue/enqueue';
import s3Service from '@service/storage/s3';
import { loadChainRows } from '@service/transaction/balance-chain.service';
import { recordInBankBalance } from '@service/transaction/bank-wait.service';
import { findAssignableCategory } from '@service/transaction/household-category';
import { TransactionAuditService } from '@service/transaction/transaction-audit.service';
import { findDeletedTransactionIds, findImportedTransactionIds, releaseDeletedTransactionId } from '@service/transaction/transaction-dedup.service';
import { notExpiredTransactionSql } from '@service/transaction/transaction-status';
import { applyUserCategorization, learnMerchantCategories, type MerchantCategoryChoice } from '@service/transaction/user-categorization.service';
import { isDatabaseError, safeErrorReason, scrubDatabaseError } from '@utils/database-error';
import { getRef } from '@utils/em-helpers';
import { BadRequestError, ConflictError, ERROR_CODE, FeatureDisabledError, NotFoundError } from '@utils/errors';
import logger from '@utils/logger';
import { getFullName } from '@utils/misc';
import { convertMoney } from '@utils/money';

import { genericCsvOptions } from './generic-csv-options';
import { assertOpenForImport } from './import-account';
import { importAccountBalances } from './import-account-balances';
import { importFileName } from './import-file-name';
import { importedAccountName } from './imported-account-name';
import { findLikelyDuplicateCandidates } from './likely-duplicate-candidates';
import { type LikelyDuplicateRow, matchLikelyDuplicates } from './likely-duplicate-match';
import { type OpenPdf, PdfStatementError, readPdfStatement, type ReadStatementPage } from './pdf-statement/pdf-statement-reader';
import { reviewedReach } from './reached-accounts';
import { settleSharedIds, type SharedIdOutcome, type SharedIdRow } from './shared-import-ids';
import { statementImportAdapter, StatementUnreadableError, toStatementLine } from './statement-import-adapter';
import type { DecideForFile } from './statement-line-ids';

/**
 * Staged, resumable transaction imports (wondermoney/wondermoney#58), one `TransactionImportSession`
 * per file:
 *
 *   create   on an account the person may write to (`account-access.ts`): with a file already uploaded for that account (the
 *            import dialog's upload), parsing starts at once; without, the response carries a link
 *            to upload it to, and `parse` starts it.
 *   parse    a worker job reads the file with its format's adapter, stores every line as a
 *            `TransactionImportRow` in batches, and classifies each against its target account:
 *            `new`, `duplicate` (the same id is already there, or earlier in the file),
 *            `possible_duplicate` (no id matched, but a transaction there has the same amount
 *            within a few days: `likely-duplicate-match.ts`) or `invalid`. New rows default to
 *            import, duplicates and possible duplicates to skip (in a one-step import, which no one
 *            reviews, possible duplicates import unless they share the transaction's id
 *            (`shared-import-ids.ts`); duplicates are still skipped). A file with several accounts waits in
 *            `needs_mapping` until each has an account.
 *   review   the person pages through the rows by status and includes or skips them, by row or
 *            in bulk (`decide`), and maps the file's accounts (`setAccountMapping`, which can also
 *            create a manual account for one) and, for a file with categories (YNAB, Actual), its
 *            categories (`setCategoryMapping`; a category left out takes the one its name
 *            matched, or none).
 *   commit   a worker job writes the rows decided `import` in chunks of {@link CHUNK_SIZE}. Each
 *            chunk is one database transaction, under a lock on the session, that writes its
 *            transactions and flips its rows to `imported`, so a job that stops part way resumes
 *            where it stopped and never writes a row twice. A row whose file category maps to a
 *            category is written with it: as the person's choice (reviewed) when they mapped that
 *            category, as a suggestion to approve when only its name matched (`categoriesFor`).
 *            After the last chunk it settles the accounts once (balance chain, rules, learned
 *            categories), then teaches the importer's merchants the categories the person mapped
 *            (`learnChosenCategories`), and sets the outcome; then
 *            transfer matching, recurring detection and enrichment follow. The job heartbeats
 *            between chunks, and on a timer through the settling and follow-ups. Before every
 *            chunk it checks again that its starter may still write to the session's accounts:
 *            once they may not, it stops, and the chunks already written are settled and stay.
 *
 * A PDF statement (`format: pdf`, `createPdf`) is read by the `statementImport` vision model, page
 * by page, in the parse job (`pdf-statement/pdf-statement-reader.ts`): the session records each
 * page read (`statementExtraction`), can be cancelled between pages, and keeps whether the
 * statement's balances add up. The PDF is deleted from storage as soon as the read ends, however
 * it ends, so a PDF session cannot be read again. A commit of a statement whose balances do not add
 * up needs the person to acknowledge the difference. No PDF session commits on its own.
 *
 * Only `commit` writes transactions. A session is its starter's alone: queries carry the person
 * and the household (and the entity's owner filter does too), so another household, and the
 * person's own partner, get not found. Target accounts are accounts the person owns.
 *
 * An uncommitted session expires after {@link SESSION_TTL_MS}. A daily sweep, in every household
 * (`transaction-import-sweep.ts`), deletes expired sessions with their rows and uploaded files, and
 * seven days after a commit deletes the committed session's rows and file, keeping its summary
 * (the file's name, status, dates, row counts) for the person's history.
 */
export const TRANSACTION_IMPORT_OPERATION = 'transaction-import';
const CHUNK_SIZE = 500;
const DUPLICATE_REVIEW_CHANGED = 'duplicate_review_changed';
/** On the history of an entry a skipped row of a statement showed the bank to have. */
const STATEMENT_ENTRY_SOURCE = 'statement-import-duplicate';
/** An entry that a skipped row of the file repeats, and the day that row has. */
interface RepeatedEntry { day: string; transactionKey: number }
/** The `errorCode` of a file past the import's limits, by why it was refused. A client that does not know one shows it as unreadable. */
const LIMIT_ERROR_CODES = new Map<AnalyticsImportFailureReason, string>([['rate_limited', 'rate_limited'], ['size_limit', 'too_large'], ['too_many_columns', 'too_many_columns'], ['too_many_rows', 'too_many_rows']]);
const ROW_BATCH_SIZE = 500;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 200;
/** A running job whose operation has not been marked alive for this long has stopped. */
const RUNNING_JOB_SILENCE_MS = 5 * 60 * 1000;
/** How often a commit step with no chunks (settling the accounts, the follow-ups) marks its operation alive. */
const KEEP_ALIVE_MS = 20 * 1000;
/** A queued job no worker has picked up for this long will not be. */
const QUEUED_JOB_SILENCE_MS = 15 * 60 * 1000;

const { ROW_STATUS, SESSION_STATUS } = { ROW_STATUS: TransactionImportRowStatus, SESSION_STATUS: TransactionImportSessionStatus };
/** Rows a commit writes when they are decided `import`. */
const WRITABLE_ROW_STATUSES = [ROW_STATUS.NEW, ROW_STATUS.DUPLICATE, ROW_STATUS.POSSIBLE_DUPLICATE];
/** Sessions waiting for the person, which expire. */
const OPEN_SESSION_STATUSES = [SESSION_STATUS.WAITING_FOR_UPLOAD, SESSION_STATUS.NEEDS_MAPPING, SESSION_STATUS.READY, SESSION_STATUS.FAILED];

export interface TransactionImportCreateInput {
  accountId: number;
  /** Commit with the default decisions as soon as the file is read: the one-step import. */
  autoCommit?: boolean;
  /** The name the file had on the person's device; cleaned and capped before it is kept. */
  fileName?: string;
  format: transactionImport.ImportFormat;
  /** A file already uploaded for this account; absent, the response carries an upload link. */
  key?: string;
  options?: TransactionImportOptions;
}

export interface TransactionImportDeps {
  /** The readers by format; the statement reader by default. */
  adapters?: Partial<Record<transactionImport.ImportFormat, transactionImport.ImportAdapter<never>>>;
  /** Rows per commit chunk ({@link CHUNK_SIZE} by default). */
  chunkSize?: number;
  enqueue?: Enqueue;
  now?: () => Date;
  /** Called before each commit chunk, with its index from 0 (a seam for tests that stop a commit part way). */
  onChunk?: (index: number) => Promise<void> | void;
  /** How a PDF statement is opened and read; the real renderer and the configured model by default. */
  pdfStatement?: { limits?: StatementImportLimits; open?: OpenPdf; readPage?: ReadStatementPage; sleep?: (ms: number) => Promise<void> };
  storage?: TransactionImportStorage;
}

export interface TransactionImportPdfInput {
  accountId: number;
  /** The size of the PDF the person is about to upload; the upload link is signed for exactly this. */
  contentLength: number;
  fileName?: string;
}

/** The reader options a session keeps and hands to its adapter, beyond the account's currency. */
export interface TransactionImportOptions {
  /** How a QIF, YNAB or Actual Budget date whose day and month are both 12 or less reads. */
  dateOrder?: transactionImport.DateOrder;
  mapping?: StatementMapping;
}

export interface TransactionImportRowQuery {
  page?: number;
  pageSize?: number;
  status?: transactionImport.ImportRowStatus;
}

export interface TransactionImportRowView {
  decision: null | transactionImport.ImportDecision;
  error: null | string;
  id: number;
  /** Why the row is a duplicate or a possible one; null for any other row. */
  matchReason: null | transactionImport.ImportMatchReason;
  /** The transaction on the target account the row repeats, or likely repeats. */
  matchedTransaction: null | { amount: null | number; date: null | string; description: null | string; id: number };
  normalized: null | Pick<transactionImport.NormalizedImportRow, 'amount' | 'categoryLabel' | 'currency' | 'date' | 'description' | 'merchant' | 'sourceAccountLabel' | 'transferAccountLabel'>;
  raw: Record<string, unknown>;
  sourceRow: number;
  status: transactionImport.ImportRowStatus;
  targetAccountId: null | number;
}

/**
 * The member acting on an import. `householdRole` caps a viewer at read (`account-access.ts`); the
 * route stack sets it, and a viewer's writes are refused before they get here.
 */
export interface TransactionImportScope {
  appuserKey: number;
  householdRole?: HouseholdRole;
  tenantKey: number;
}

export interface TransactionImportSessionView {
  accountId: null | number;
  accountMapping: Record<string, number>;
  /** Whether a commit can start now. */
  canCommit: boolean;
  /** Whether a parse or commit whose job stopped can be started again (it resumes). */
  canRetry: boolean;
  /** Source category label → category id, or null for uncategorised: the person's choices so far. */
  categoryMapping: Record<string, null | number>;
  /** When the commit finished; null before it has (and on sessions committed before it was recorded). */
  committedAt: null | string;
  correlationId: null | string;
  counts: transactionImport.ImportRowCounts;
  createdAt: string;
  /** Rows that will import and rows that will be skipped, among those not yet committed. */
  decisions: Record<transactionImport.ImportDecision, number>;
  /** Set once the sweep has deleted a committed session's rows and file: `counts` is then the summary kept, and there are no rows to list. */
  detailsDeletedAt: null | string;
  errorCode: null | string;
  expiresAt: string;
  /** The name the file had on the person's device; null on sessions started before it was kept. */
  fileName: null | string;
  format: transactionImport.ImportFormat;
  id: string;
  sourceAccounts: transactionImport.ImportSourceAccount[];
  /** The file's categories, for the category-mapping step; empty for a format that maps none. */
  sourceCategories: transactionImport.ImportSourceCategory[];
  status: transactionImport.ImportSessionStatus;
  /** A PDF statement's pages read so far and, once read, whether its balances add up; null for other formats. */
  statementExtraction: null | StatementExtraction;
  /** Where to PUT the file, while it is awaited. */
  upload: null | { key: string; url: string };
  warnings: transactionImport.ImportWarning[];
}

export interface TransactionImportStorage {
  /** Removes an uploaded file; a PDF statement is deleted once it is read. */
  deleteObject?(bucket: string, key: string): Promise<void>;
  getAccountCsvBucketName(): string;
  getObjectBuffer(bucket: string, key: string): Promise<Buffer>;
  getObjectSize(bucket: string, key: string): Promise<number | undefined>;
  /** A link to PUT a file for `accountKey` to, and the key it lands at. */
  presignAccountUpload(accountKey: number): Promise<{ key: string; presignedUrl: string }>;
  /** A link to PUT one PDF of exactly `contentLength` bytes for `accountKey` to, and the key it lands at. */
  presignAccountPdfUpload?(accountKey: number, contentLength: number): Promise<{ key: string; presignedUrl: string }>;
}

export interface TransactionImportView {
  rows: { items: TransactionImportRowView[]; page: number; pageSize: number; total: number };
  session: TransactionImportSessionView;
}

/** A row's status against its target account; `externalId` when that settles which id it is known by. */
interface ClassifiedRow {
  /** Matched to a transaction under the row's own id (`shared-import-ids.ts`), not by likeness alone. */
  bySharedId?: boolean;
  externalId?: string;
  /** Sums up the file, or may, rather than being a payment: left out unless the person includes it. */
  isSummary?: boolean;
  matched: null | number;
  renumbered?: boolean;
  status: transactionImport.ImportRowStatus;
}

/** What a commit did, in the shape the one-step import reported on its operation. */
interface CommitTotals {
  failed: number;
  imported: number;
  skipped: number;
  totalRows: number;
}

/** The key of a relation, whether it is loaded, a reference, or the bare key. */
const keyOf = (ref: unknown, field: string): null | number => {
  if (ref === null || ref === undefined) return null;
  if (typeof ref === 'number') return ref;
  const value = (ref as Record<string, unknown>)[field];
  return typeof value === 'number' ? value : null;
};

function normalizedRow(row: TransactionImportRow) {
  if (!row.normalized) throw new Error(`Missing normalized import row ${row.sourceRow}`);
  return row.normalized;
}

function requiredKey(ref: unknown, field: string): number {
  const key = keyOf(ref, field);
  if (key === null) throw new Error(`Missing ${field} on transaction import`);
  return key;
}

const bySession = (key: number) => ({ transactionImportSessionKey: key });

/** The shared vocabulary as the entities' enums (the same strings). */
const ROW_STATUS_OF: Readonly<Record<transactionImport.ImportRowStatus, TransactionImportRowStatus>> = {
  duplicate: TransactionImportRowStatus.DUPLICATE,
  failed: TransactionImportRowStatus.FAILED,
  imported: TransactionImportRowStatus.IMPORTED,
  invalid: TransactionImportRowStatus.INVALID,
  new: TransactionImportRowStatus.NEW,
  possible_duplicate: TransactionImportRowStatus.POSSIBLE_DUPLICATE,
  skipped: TransactionImportRowStatus.SKIPPED,
};
const DECISION_OF: Readonly<Record<transactionImport.ImportDecision, TransactionImportRowDecision>> = { import: TransactionImportRowDecision.IMPORT, skip: TransactionImportRowDecision.SKIP };
const OUTCOME_OF: Readonly<Record<ReturnType<typeof transactionImport.commitOutcome>, TransactionImportSessionStatus>> = { failed: TransactionImportSessionStatus.FAILED, partial: TransactionImportSessionStatus.PARTIAL, succeeded: TransactionImportSessionStatus.SUCCEEDED };
const decisionOf = (decision: null | transactionImport.ImportDecision) => (decision === null ? null : DECISION_OF[decision]);

const defaultStorage: TransactionImportStorage = {
  deleteObject: (bucket, key) => s3Service.deleteObject(bucket, key),
  getAccountCsvBucketName: () => s3Service.getAccountCsvBucketName(),
  getObjectBuffer: (bucket, key) => s3Service.getObjectBuffer(bucket, key),
  getObjectSize: (bucket, key) => s3Service.getObjectSize(bucket, key),
  presignAccountPdfUpload: (accountKey, contentLength) => s3Service.generatePresignedUrlForAccountPdf(accountKey, contentLength),
  presignAccountUpload: (accountKey) => s3Service.generatePresignedUrlForAccountCsv(accountKey, 'import'),
};

export class TransactionImportService {
  /** Why each row this job could not write was refused, by row: the row itself keeps only a sentence. */
  private readonly rowFailures = new Map<number, AnalyticsImportRowFailureClass>();

  private get adapters(): Partial<Record<transactionImport.ImportFormat, transactionImport.ImportAdapter<never>>> {
    return this.deps.adapters ?? { actual: transactionImport.actualImportAdapter, camt053: transactionImport.camt053ImportAdapter, 'generic-csv': transactionImport.genericCsvImportAdapter, ofx: transactionImport.ofxImportAdapter, qif: transactionImport.qifImportAdapter, statement: statementImportAdapter, ynab: transactionImport.ynabImportAdapter };
  }

  private get now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private get pdfLimits(): StatementImportLimits {
    return this.deps.pdfStatement?.limits ?? statementImportLimits();
  }

  private get storage(): TransactionImportStorage {
    return this.deps.storage ?? defaultStorage;
  }

  constructor(private readonly em: EntityManager, private readonly deps: TransactionImportDeps = {}) {}

  // --- the person's side ---

  async create(scope: TransactionImportScope, input: TransactionImportCreateInput): Promise<TransactionImportSessionView> {
    // A PDF statement goes to a model, behind its own checks: `createPdf`.
    if (input.format === 'pdf' || !this.adapters[input.format]) throw new BadRequestError('Unsupported import format');
    const account = await this.writableAccount(scope, input.accountId);
    let upload: null | { key: string; url: string } = null;
    let key = input.key;
    if (key !== undefined) {
      if (!validateCsvObjectKey({ key, maxLength: 170, prefix: `account-${account.accountKey}-` })) throw new BadRequestError('Invalid file key');
    } else {
      const presigned = await this.storage.presignAccountUpload(account.accountKey);
      key = presigned.key;
      upload = { key, url: presigned.presignedUrl };
    }
    const institution = account.accountFinancialInstitutionKey?.name;
    const format = resolveAccountCsvImportFormat(institution);
    const session = this.em.create(TransactionImportSession, {
      accountKey: account,
      appuserKey: getRef(this.em, Appuser, scope.appuserKey),
      autoCommit: input.autoCommit ?? false,
      expiresAt: new Date(this.now.getTime() + SESSION_TTL_MS),
      fileName: importFileName(input.fileName),
      format: input.format,
      options: { ...(input.format === 'statement' && format.format === 'bank' ? { bankName: format.bankName } : {}), ...input.options },
      publicId: randomUUID(),
      s3Bucket: this.storage.getAccountCsvBucketName(),
      s3Key: key,
      status: input.key === undefined ? SESSION_STATUS.WAITING_FOR_UPLOAD : SESSION_STATUS.PARSING,
      tenantKey: getRef(this.em, Tenant, scope.tenantKey),
    }, { partial: true });
    await this.em.flush();
    if (session.status === SESSION_STATUS.PARSING) await this.startJob(session, 'parse');
    return { ...(await this.sessionView(session)), upload };
  }

  /**
   * Start a PDF statement import on an account the person may write to: the response carries a link to PUT
   * the PDF to, signed for exactly `contentLength` bytes, and `parse` starts the read once it is
   * uploaded. The caller has checked that the person may use the `statementImport` model and spent
   * the household's allowance for it. A PDF over the size limit is refused before any link exists.
   */
  async createPdf(scope: TransactionImportScope, input: TransactionImportPdfInput): Promise<TransactionImportSessionView> {
    const account = await this.writableAccount(scope, input.accountId);
    if (input.contentLength > this.pdfLimits.maxBytes) throw new BadRequestError(`The statement is larger than ${this.pdfLimits.maxBytes} bytes`, ERROR_CODE.STATEMENT_TOO_LARGE);
    if (!this.storage.presignAccountPdfUpload) throw new FeatureDisabledError('File storage');
    const presigned = await this.storage.presignAccountPdfUpload(account.accountKey, input.contentLength);
    const session = this.em.create(TransactionImportSession, {
      accountKey: account,
      appuserKey: getRef(this.em, Appuser, scope.appuserKey),
      autoCommit: false,
      expiresAt: new Date(this.now.getTime() + SESSION_TTL_MS),
      fileName: importFileName(input.fileName),
      format: 'pdf',
      options: {},
      publicId: randomUUID(),
      s3Bucket: this.storage.getAccountCsvBucketName(),
      s3Key: presigned.key,
      status: SESSION_STATUS.WAITING_FOR_UPLOAD,
      tenantKey: getRef(this.em, Tenant, scope.tenantKey),
    }, { partial: true });
    await this.em.flush();
    return { ...(await this.sessionView(session)), upload: { key: presigned.key, url: presigned.presignedUrl } };
  }

  async get(scope: TransactionImportScope, id: string, query: TransactionImportRowQuery): Promise<TransactionImportView> {
    const session = await this.find(scope, id);
    await this.assertSessionVisible(scope, session);
    const pageSize = Math.min(Math.max(query.pageSize ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
    const page = Math.max(query.page ?? 1, 1);
    const where = { transactionImportSessionKey: bySession(session.transactionImportSessionKey), ...(query.status ? { status: ROW_STATUS_OF[query.status] } : {}) };
    // A matched transaction the person hid is still the one the row repeats: show it.
    const [rows, total] = await this.em.findAndCount(TransactionImportRow, where, { filters: { [HIDDEN_FILTER]: false }, limit: pageSize, offset: (page - 1) * pageSize, orderBy: { sourceRow: 'asc' }, populate: ['matchedTransactionKey'] });
    return { rows: { items: rows.map((row) => rowView(row)), page, pageSize, total }, session: await this.sessionView(session) };
  }

  /** Include or skip rows: the ones listed, or every row of a status. Rows that cannot import are left alone. */
  async decide(scope: TransactionImportScope, id: string, input: { decision: transactionImport.ImportDecision; rowIds?: number[]; status?: transactionImport.ImportRowStatus }): Promise<TransactionImportSessionView> {
    const session = await this.find(scope, id);
    this.assertReviewable(session);
    await this.assertSessionWritable(scope, session);
    if ((input.rowIds === undefined) === (input.status === undefined)) throw new BadRequestError('Choose rows by id or by status');
    const statuses = WRITABLE_ROW_STATUSES.filter((status) => input.status === undefined || status === ROW_STATUS_OF[input.status]);
    await this.changeSession(session, (tx) => tx.nativeUpdate(
      TransactionImportRow,
      { status: { $in: statuses }, transactionImportSessionKey: bySession(session.transactionImportSessionKey), ...(input.rowIds ? { transactionImportRowKey: { $in: input.rowIds } } : {}) },
      { decision: DECISION_OF[input.decision], updatedAt: this.now },
    ));
    return this.sessionView(session);
  }

  /**
   * Choose the account each of the file's accounts imports into; duplicates are then checked on it.
   * `create` lists accounts of the file to import into a new manual account each, named after
   * it, in the currency of the account the import was started on, opening at the balance the file
   * ends on for it.
   */
  async setAccountMapping(scope: TransactionImportScope, id: string, mapping: Record<string, number>, options: { create?: string[] } = {}): Promise<TransactionImportSessionView> {
    const session = await this.find(scope, id);
    this.assertReviewable(session);
    await this.assertSessionWritable(scope, session);
    const labels = new Set((session.sourceAccounts ?? []).map((source) => source.label));
    const create = [...new Set(options.create ?? [])];
    const unknown = [...Object.keys(mapping), ...create].filter((label) => !labels.has(label));
    if (unknown.length > 0) throw new BadRequestError('The file has no such account');
    if (create.some((label) => mapping[label] !== undefined)) throw new BadRequestError('Choose an account or a new one, not both');
    for (const accountId of new Set(Object.values(mapping))) await this.writableAccount(scope, accountId);
    const owner = await this.changeSession(session, async (tx) => {
      const created = create.length > 0 ? await this.createManualAccounts(tx, scope, session, create) : undefined;
      const accountMapping = { ...(session.accountMapping ?? {}), ...mapping, ...created?.accountKeys };
      session.accountMapping = accountMapping;
      const rows = await tx.find(TransactionImportRow, { status: { $in: WRITABLE_ROW_STATUSES }, transactionImportSessionKey: bySession(session.transactionImportSessionKey) }, { orderBy: { sourceRow: 'asc' } });
      for (const row of rows) {
        const label = row.normalized?.sourceAccountLabel;
        if (label !== undefined && accountMapping[label] !== undefined) row.targetAccountKey = getRef(tx, Account, accountMapping[label]);
      }
      await this.classifyStored(scope, session, rows, { em: tx });
      session.status = transactionImport.isMappingComplete(session.sourceAccounts ?? [], accountMapping) ? SESSION_STATUS.READY : SESSION_STATUS.NEEDS_MAPPING;
      return created?.owner;
    });
    // Recorded once the accounts are stored, so analytics can never abort them.
    if (owner) for (const _label of create) await recordAccountCreated(this.em, owner, { method: 'import' });
    return this.sessionView(session);
  }

  /**
   * Choose the category each of the file's categories imports as, or null to leave its rows
   * uncategorised. A category the mapping does not name keeps its suggestion.
   */
  async setCategoryMapping(scope: TransactionImportScope, id: string, mapping: Record<string, null | number>): Promise<TransactionImportSessionView> {
    const session = await this.find(scope, id);
    this.assertReviewable(session);
    await this.assertSessionWritable(scope, session);
    const labels = new Set((session.sourceCategories ?? []).map((source) => source.label));
    if (Object.keys(mapping).some((label) => !labels.has(label))) throw new BadRequestError('The file has no such category');
    for (const categoryKey of new Set(Object.values(mapping))) {
      if (categoryKey !== null && !(await findAssignableCategory(this.em, scope.tenantKey, categoryKey))) throw new NotFoundError('Category not found');
    }
    await this.changeSession(session, () => { session.categoryMapping = { ...(session.categoryMapping ?? {}), ...mapping }; });
    return this.sessionView(session);
  }

  /** Read (or read again, with corrected options) the uploaded file. */
  async parse(scope: TransactionImportScope, id: string, input: { options?: TransactionImportOptions }): Promise<TransactionImportSessionView> {
    const session = await this.find(scope, id);
    // A one-step session commits as soon as it is read: the access it was started with may be gone.
    await this.assertSessionWritable(scope, session);
    const view = await this.sessionView(session);
    const restartable = view.status === 'parsing' && view.canRetry;
    // A PDF is deleted once it has been read: it is read once, or again only after its job stopped part way.
    const readable = session.format === 'pdf' ? ['waiting_for_upload'] : ['failed', 'needs_mapping', 'ready', 'waiting_for_upload'];
    if (!restartable && !readable.includes(view.status)) throw new ConflictError('This import cannot be read again now');
    if (view.status === 'waiting_for_upload' && (await this.storage.getObjectSize(session.s3Bucket, session.s3Key).catch(() => undefined)) === undefined) throw new ConflictError('The file has not been uploaded');
    await this.changeSession(session, () => {
      if (input.options && session.format !== 'pdf') session.options = { ...(session.options ?? {}), ...input.options };
      session.status = SESSION_STATUS.PARSING;
      session.errorCode = undefined;
    });
    await this.startJob(session, 'parse');
    return this.sessionView(session);
  }

  /**
   * Write the rows decided `import` (in the worker). Asked again after its job stopped, it resumes.
   * A PDF statement whose balances do not add up commits only with `acknowledgeMismatch`.
   */
  async commit(scope: TransactionImportScope, id: string, input: { acknowledgeMismatch?: boolean } = {}): Promise<TransactionImportSessionView> {
    const session = await this.find(scope, id);
    // Access is checked again here, on a resumed commit too: a share can be taken back between the
    // read and the commit. The job checks once more before it writes (`run`).
    await this.assertSessionWritable(scope, session);
    const view = await this.sessionView(session);
    if (view.status === 'importing' && view.canRetry) {
      await this.startJob(session, 'commit');
      return this.sessionView(session);
    }
    if (view.status === 'needs_mapping') throw new ConflictError('Choose an account for each account in the file first');
    if (!view.canCommit) throw new ConflictError('This import cannot be committed now');
    if (session.statementExtraction?.reconciliation?.status === 'mismatch' && input.acknowledgeMismatch !== true) {
      throw new ConflictError("The statement's balances do not add up; acknowledge the difference to import it anyway", ERROR_CODE.STATEMENT_RECONCILIATION_UNACKNOWLEDGED);
    }
    await this.changeSession(session, () => {
      session.status = SESSION_STATUS.IMPORTING;
      session.errorCode = undefined;
    });
    await this.startJob(session, 'commit');
    return this.sessionView(session);
  }

  /**
   * Close a session that is waiting for the person; its rows are deleted, and which accounts they
   * only repeated is kept for the import reminder (`reachedAccounts`). A PDF statement can also
   * be cancelled while it is being read: the job stops after the page it is on, and the PDF goes.
   */
  async cancel(scope: TransactionImportScope, id: string): Promise<TransactionImportSessionView> {
    const session = await this.find(scope, id);
    await this.assertSessionVisible(scope, session);
    if (session.status === SESSION_STATUS.CANCELLED) return this.sessionView(session);
    const view = await this.sessionView(session);
    const stoppable = view.status === 'parsing' && (view.canRetry || session.format === 'pdf');
    if (!['expired', 'failed', 'needs_mapping', 'ready', 'waiting_for_upload'].includes(view.status) && !stoppable) throw new ConflictError('This import cannot be cancelled now');
    await this.changeSession(session, async (tx) => {
      if (session.status === SESSION_STATUS.READY || session.status === SESSION_STATUS.NEEDS_MAPPING) session.reachedAccounts = await reviewedReach(tx, session.transactionImportSessionKey);
      session.status = SESSION_STATUS.CANCELLED;
      await tx.nativeDelete(TransactionImportRow, { transactionImportSessionKey: bySession(session.transactionImportSessionKey) });
    });
    if (session.format === 'pdf') await this.deleteFile(session);
    return this.sessionView(session);
  }

  // --- the worker's side ---

  /**
   * The job: parse a file, or commit a session (a one-step session commits as soon as it is
   * parsed). Returns false when the operation was not this job's to run. A file that cannot be
   * read ends the session as `failed`. Any other error is rethrown, leaving the operation
   * running: pg-boss hands the job back (same id) and it resumes where it stopped.
   */
  async run(correlationId: string, queueJobId: string, mode: TransactionImportJobMode, retryAvailable = false): Promise<boolean> {
    const session = await this.em.findOne(TransactionImportSession, { correlationId }, { filters: false, refresh: true });
    if (!session) return false;
    if (!(await backgroundOperationService.claimJobStartOrResume(correlationId, queueJobId))) return false;
    try {
      if (mode === 'parse' && session.status === SESSION_STATUS.PARSING) {
        if (!(await this.startedByWriter(session))) {
          logImportReadFailure({ correlationId, format: session.format, kind: 'transactions', reason: 'access_denied' });
          return await this.failForAccess(session, correlationId, queueJobId);
        }
        await this.parseFile(session, correlationId, queueJobId, retryAvailable);
      }
      const committing = session.status === SESSION_STATUS.IMPORTING || (mode === 'parse' && session.autoCommit && session.status === SESSION_STATUS.READY);
      if (!committing) {
        await backgroundOperationService.finishJob(correlationId, queueJobId, {
          errorCode: session.status === SESSION_STATUS.FAILED ? `${TRANSACTION_IMPORT_OPERATION}:${session.errorCode ?? 'failed'}` : undefined,
          stage: `${TRANSACTION_IMPORT_OPERATION}:${session.status}`,
          status: session.status === SESSION_STATUS.FAILED ? BackgroundOperationStatus.FAILED : BackgroundOperationStatus.SUCCEEDED,
        });
        return session.status !== SESSION_STATUS.FAILED;
      }
      if (session.status !== SESSION_STATUS.IMPORTING) {
        session.status = SESSION_STATUS.IMPORTING;
        await this.em.flush();
      }
      // Every commit, one-step or resumed, is the job's to check, before each chunk: no request stands before it.
      const totals = await this.commitRows(session, correlationId, queueJobId);
      if (totals === 'refused') {
        logImportNotCommitted({ correlationId, failed_rows: '0', failure_class: 'account_access', format: session.format, imported: false, kind: 'transactions' });
        return await this.failForAccess(session, correlationId, queueJobId);
      }
      if (totals === 'review') {
        await backgroundOperationService.finishJob(correlationId, queueJobId, {
          stage: `${TRANSACTION_IMPORT_OPERATION}:ready`,
          status: BackgroundOperationStatus.SUCCEEDED,
        });
        return true;
      }
      if (!totals) return false;
      const errorCode = session.errorCode ? `${TRANSACTION_IMPORT_OPERATION}:${session.errorCode}` : undefined;
      await backgroundOperationService.heartbeatJob(correlationId, queueJobId, { progress: { ...totals }, stage: `${TRANSACTION_IMPORT_OPERATION}:${session.status}` });
      await backgroundOperationService.finishJob(correlationId, queueJobId, { errorCode, stage: `${TRANSACTION_IMPORT_OPERATION}:${session.status}`, status: operationStatusOf(session, totals) });
      // Stopped part way because its starter lost access: the chunks written stay, the rest did not run.
      return session.errorCode !== ACCOUNT_ACCESS_ERROR;
    } catch (error) {
      if (error instanceof SpreadsheetBusyError) throw error;
      // A database error's message and detail can quote the rows being written.
      const reported = scrubDatabaseError(error);
      logger.error({ correlationId, error: reported, mode }, 'Transaction import job failed');
      Sentry.captureException(reported, { tags: { job: TRANSACTION_IMPORT_OPERATION } });
      throw error;
    }
  }

  // --- parse ---

  private async parseFile(session: TransactionImportSession, correlationId: string, queueJobId: string, retryAvailable: boolean): Promise<void> {
    const account = await this.em.findOneOrFail(Account, { accountKey: requiredKey(session.accountKey, 'accountKey') }, { filters: false, populate: ['currencyKey'] });
    // A PDF is read by the model; any other file by its format's adapter. Null: the read failed (the
    // session records why) or, for a PDF, the person cancelled it.
    const result = session.format === 'pdf' ? await this.readPdf(session, account.currencyKey.code, correlationId, queueJobId) : await this.readFile(session, account.currencyKey.code, retryAvailable);
    if (!result || (session.format === 'pdf' && (await this.isCancelled(session)))) return;

    // Read again from the start: whatever an earlier read stored goes.
    await this.em.nativeDelete(TransactionImportRow, { transactionImportSessionKey: bySession(session.transactionImportSessionKey) });
    await this.suggestSourceAccounts(keyOf(session.appuserKey, 'appuserKey'), keyOf(session.tenantKey, 'tenantKey'), result.sourceAccounts);
    const sourceCategories = result.sourceCategories ?? [];
    await this.suggestSourceCategories(keyOf(session.tenantKey, 'tenantKey'), sourceCategories);
    const mapping = Object.fromEntries(Object.entries(session.accountMapping ?? {}).filter(([label]) => result.sourceAccounts.some((source) => source.label === label)));
    // The one-step import has no mapping step: a file that names only one account (a YNAB or
    // Actual export of one account) goes to the account it was started on, as a file that names
    // none does.
    const [onlySource, ...others] = result.sourceAccounts;
    if (session.autoCommit && onlySource && others.length === 0) mapping[onlySource.label] ??= account.accountKey;
    const targetOf = (row: transactionImport.ParsedImportRow): null | number => {
      if (result.sourceAccounts.length === 0) return account.accountKey;
      const label = row.normalized?.sourceAccountLabel;
      return label === undefined ? null : (mapping[label] ?? null);
    };
    // A session always has both; were one missing, the likely-duplicate lookup would find nothing.
    const scope = { appuserKey: keyOf(session.appuserKey, 'appuserKey') ?? 0, tenantKey: keyOf(session.tenantKey, 'tenantKey') ?? 0 };
    const classified = await this.classify(scope, result.rows.map((row) => ({ normalized: row.error === undefined ? row.normalized : undefined, sourceRow: row.sourceRow, target: targetOf(row) })), { oneStep: session.autoCommit });
    const now = this.now;
    for (let start = 0; start < result.rows.length; start += ROW_BATCH_SIZE) {
      const batch = result.rows.slice(start, start + ROW_BATCH_SIZE).map((row) => {
        const outcome = classified.get(row.sourceRow);
        if (!outcome) throw new Error(`Missing classification for import row ${row.sourceRow}`);
        return {
          createdAt: now,
          decision: decisionOf(defaultDecision(session, outcome)),
          error: row.error?.slice(0, 500) ?? null,
          matchedTransactionKey: outcome.matched,
          normalized: row.error === undefined && row.normalized ? identifiedAs(row.normalized, outcome) : null,
          raw: row.raw,
          sourceRow: row.sourceRow,
          status: ROW_STATUS_OF[outcome.status],
          targetAccountKey: targetOf(row),
          transactionImportSessionKey: session.transactionImportSessionKey,
          updatedAt: now,
        };
      });
      if (batch.length > 0) await this.em.insertMany(TransactionImportRow, batch as unknown as RequiredEntityData<TransactionImportRow>[]);
    }
    session.accountMapping = mapping;
    session.sourceAccounts = result.sourceAccounts;
    session.sourceCategories = result.sourceCategories === undefined ? undefined : sourceCategories;
    session.categoryMapping = Object.fromEntries(Object.entries(session.categoryMapping ?? {}).filter(([label]) => sourceCategories.some((source) => source.label === label)));
    session.warnings = result.warnings;
    // A PDF read is long: the person may have cancelled while its rows were stored.
    if (session.format === 'pdf' && (await this.isCancelled(session))) {
      await this.em.nativeDelete(TransactionImportRow, { transactionImportSessionKey: bySession(session.transactionImportSessionKey) });
      return;
    }
    session.status = transactionImport.isMappingComplete(result.sourceAccounts, mapping) ? SESSION_STATUS.READY : SESSION_STATUS.NEEDS_MAPPING;
    await this.em.flush();
  }

  /** Read an uploaded file with its format's adapter. Null when it cannot be read; the session then records why. */
  private async readFile(session: TransactionImportSession, accountCurrency: string, retryAvailable: boolean): Promise<null | transactionImport.ImportParseResult> {
    try {
      const buffer = await getLimitedCsvObjectBuffer({ bucket: session.s3Bucket, key: session.s3Key }, { getObjectBuffer: (bucket, key) => this.storage.getObjectBuffer(bucket, key), getObjectSize: (bucket, key) => this.storage.getObjectSize(bucket, key) });
      // The file decides, whatever the client took it for: see `detectImportFormat`.
      const bytes = new Uint8Array(buffer);
      session.format = transactionImport.detectImportFormat(bytes, session.format);
      const adapter = this.adapters[session.format];
      if (!adapter) throw new StatementUnreadableError('unreadable');
      const language = session.format === 'statement' ? (await this.em.findOne(Appuser, { appuserKey: requiredKey(session.appuserKey, 'appuserKey') }, { fields: ['language'] }))?.language : undefined;
      const options = { accountCurrency, ...(language ? { language } : {}), ...(session.format === 'generic-csv' ? await genericCsvOptions(this.em) : {}), ...(session.options ?? {}) };
      return await (adapter as transactionImport.ImportAdapter<typeof options>).parse(bytes, options);
    } catch (error) {
      // The next delivery resumes this same operation while it is still parsing.
      if (error instanceof SpreadsheetBusyError && retryAvailable) throw error;
      session.status = SESSION_STATUS.FAILED;
      const readError = error instanceof StatementUnreadableError
        || error instanceof transactionImport.QifUnreadableError
        || error instanceof transactionImport.Camt053UnreadableError
        || error instanceof transactionImport.YnabUnreadableError
        || error instanceof transactionImport.ActualUnreadableError
        || error instanceof transactionImport.MixedRegisterAmountFormatsError;
      // A reader that only says `unreadable` keeps the limit it hit as its cause.
      session.errorCode = LIMIT_ERROR_CODES.get(importReadFailureReason(error)) ?? (readError ? error.code : 'unreadable');
      await this.em.flush();
      logImportReadFailure({ correlationId: session.correlationId, error, format: session.format, kind: 'transactions' });
      return null;
    }
  }

  /**
   * Read a PDF statement with the vision model, page by page, recording each page read and
   * stopping between pages once the person cancels. The PDF is deleted from storage when the read
   * ends, however it ends. Null when the read failed (the session then records why) or stopped.
   */
  private async readPdf(session: TransactionImportSession, accountCurrency: string, correlationId: string, queueJobId: string): Promise<null | transactionImport.ImportParseResult> {
    const limits = this.pdfLimits;
    const fail = async (code: string, reason: AnalyticsImportFailureReason = importReadFailureReason({ code })) => {
      session.status = SESSION_STATUS.FAILED;
      session.errorCode = code;
      await this.em.flush();
      logImportReadFailure({ correlationId, format: session.format, kind: 'transactions', reason });
      return null;
    };
    try {
      const size = await this.storage.getObjectSize(session.s3Bucket, session.s3Key).catch(() => undefined);
      if (size === undefined) return await fail('unreadable', 'storage');
      if (size > limits.maxBytes) return await fail('too_large');
      const buffer = await this.storage.getObjectBuffer(session.s3Bucket, session.s3Key);
      if (buffer.byteLength > limits.maxBytes) return await fail('too_large');
      const reading = await this.keptAlive(correlationId, queueJobId, () => readPdfStatement(new Uint8Array(buffer), {
        accountCurrency,
        maxPages: limits.maxPages,
        onProgress: async (progress) => {
          session.statementExtraction = { pageCount: progress.pageCount, pagesRead: progress.pagesRead };
          await this.em.flush();
          await backgroundOperationService.heartbeatJob(correlationId, queueJobId, { progress: { ...progress }, stage: `${TRANSACTION_IMPORT_OPERATION}:parsing` });
          return !(await this.isCancelled(session));
        },
        open: this.deps.pdfStatement?.open,
        readPage: this.deps.pdfStatement?.readPage,
        sleep: this.deps.pdfStatement?.sleep,
      }), 'parsing');
      if (reading === 'cancelled') return null;
      session.statementExtraction = { pageCount: reading.pageCount, pagesRead: reading.pageCount, reconciliation: reading.reconciliation };
      return reading.result;
    } catch (error) {
      if (error instanceof PdfStatementError) {
        // The cause can carry the model's answer, which is the statement's text: only its name and code are logged,
        // and for a model call the HTTP status and whether the answer was empty.
        if (error.code === 'extraction_failed') logger.warn({ cause: safeErrorReason(error.cause), correlationId, ...(error.cause instanceof AiCompletionError ? { empty: error.cause.empty, status: error.cause.status } : {}) }, 'PDF statement page could not be read');
        return await fail(error.code);
      }
      // Anything else (storage, the database) ends the read too: the PDF is gone, so a retry could not read it.
      const reported = scrubDatabaseError(error);
      logger.error({ correlationId, error: reported }, 'PDF statement read failed');
      Sentry.captureException(reported, { tags: { job: TRANSACTION_IMPORT_OPERATION } });
      return await fail('extraction_failed', importReadFailureReason(error));
    } finally {
      await this.deleteFile(session);
    }
  }

  /** Whether the person cancelled the session since it was loaded; read past this unit of work's copy. */
  private async isCancelled(session: TransactionImportSession): Promise<boolean> {
    const current = await this.em.fork().findOne(TransactionImportSession, { transactionImportSessionKey: session.transactionImportSessionKey }, { fields: ['status'], filters: false });
    if (current?.status !== SESSION_STATUS.CANCELLED) return false;
    session.status = SESSION_STATUS.CANCELLED;
    return true;
  }

  /** Delete the session's uploaded file. A failure is logged; the daily sweep deletes it with the session. */
  private async deleteFile(session: TransactionImportSession): Promise<void> {
    try {
      await this.storage.deleteObject?.(session.s3Bucket, session.s3Key);
    } catch (error) {
      logger.warn({ error, session: session.publicId }, 'Could not delete an uploaded import file');
    }
  }

  /**
   * The account the file's own identifier points at, for the mapping step. A CAMT.053 statement is
   * labelled by its IBAN, so an account the person may write to whose `accountNumber` holds that
   * IBAN is suggested; a file that labels its accounts by name (YNAB, Actual, QIF) suggests the one
   * such account with that name, case and accents aside. These are the accounts the mapping step
   * accepts. The person still confirms the mapping. The adapter is pure, so the session matches the
   * labels against its accounts here.
   */
  private async suggestSourceAccounts(appuserId: null | number, tenantId: null | number, sourceAccounts: transactionImport.ImportSourceAccount[]): Promise<void> {
    if (appuserId === null || tenantId === null || sourceAccounts.length === 0) return;
    const inHousehold = await this.em.find(Account, { deletedAt: null, tenantKey: { tenantKey: tenantId } }, { fields: ['accountKey', 'accountName', 'accountNumber'], filters: false, orderBy: { accountKey: 'asc' } });
    const writable = await writableAccountKeys(this.em, inHousehold.map((account) => account.accountKey), { appuserKey: appuserId, tenantKey: tenantId });
    const accounts = inHousehold.filter((account) => writable.has(account.accountKey));
    const byIban = new Map<string, number>();
    for (const account of accounts) {
      const iban = transactionImport.normalizeIban(account.accountNumber);
      if (iban !== undefined && !byIban.has(iban)) byIban.set(iban, account.accountKey);
    }
    const byName = accounts.map((account) => ({ id: account.accountKey, names: account.accountName ? [account.accountName] : [] }));
    for (const source of sourceAccounts) {
      const iban = transactionImport.normalizeIban(source.label);
      const accountKey = iban === undefined ? transactionImport.matchByName(source.label, byName) : byIban.get(iban);
      if (accountKey !== undefined) source.suggestedAccountId = accountKey;
    }
  }

  /**
   * The household category each of the file's categories names, for the category-mapping step: its
   * own name (or full label) read as a category's name, case and accents aside, when exactly one
   * category matches. A system category is matched by its stored name (`RENT_MORTGAGE` reads as
   * "rent mortgage"); the web review also matches the names the person's language shows.
   */
  private async suggestSourceCategories(tenantId: null | number, sourceCategories: transactionImport.ImportSourceCategory[]): Promise<void> {
    if (tenantId === null || sourceCategories.length === 0) return;
    const categories = await this.em.find(Category, { $or: [{ isSystemCategory: false, tenantKey: { tenantKey: tenantId } }, { isSystemCategory: true, tenantKey: null }], deletedAt: null }, { fields: ['categoryKey', 'name'], filters: false });
    const candidates = categories.map((category) => ({ id: category.categoryKey, names: [category.name] }));
    for (const source of sourceCategories) {
      const categoryKey = transactionImport.suggestCategory(source, candidates);
      if (categoryKey !== undefined) source.suggestedCategoryId = categoryKey;
    }
  }

  /**
   * A manual account of the person's for each label, named after it (`importedAccountName`: a label
   * with no text takes the file's name), opening at the balance the file ends on for it.
   */
  private async createManualAccounts(em: EntityManager, scope: TransactionImportScope, session: TransactionImportSession, labels: string[]): Promise<{ accountKeys: Record<string, number>; owner: Appuser }> {
    const started = await em.findOneOrFail(Account, { accountKey: requiredKey(session.accountKey, 'accountKey') }, { populate: ['currencyKey'] });
    const owner = await em.findOneOrFail(Appuser, { appuserKey: scope.appuserKey }, { populate: ['currencyKey'] });
    const rows = await em.find(TransactionImportRow, { normalized: { $ne: null }, transactionImportSessionKey: bySession(session.transactionImportSessionKey) }, { fields: ['normalized'] });
    const balances = importAccountBalances(await this.inAccountCurrency(em, rows, started.currencyKey, scope), labels);
    const now = this.now;
    const accountKeys: Record<string, number> = {};
    for (const label of labels) {
      const balance = balances.get(label) ?? 0;
      const account = new Account();
      account.accountName = importedAccountName(label, { fileName: session.fileName, language: owner.language });
      account.accountOwnerAppuserKey = owner;
      account.balance = balance;
      account.currencyKey = started.currencyKey;
      account.holderName = getFullName(owner.firstName, owner.lastName);
      account.tenantKey = getRef(em, Tenant, scope.tenantKey);
      // Its rows are not written yet: the commit back-derives them from this balance, so the
      // account opens at zero before the file's first row, as the file's own account did.
      account.openingBalance = 0;
      account.openingBalanceDate = now;
      const converted = await convertWithStatus(em, balance, started.currencyKey, owner.currencyKey, now, rateScope(scope.tenantKey));
      account.appuserCurrencyBalance = converted.amount;
      account.fxStatus = converted.fxStatus;
      em.persist(account);
      await em.flush();
      accountKeys[label] = account.accountKey;
    }
    return { accountKeys, owner };
  }

  /**
   * The staged rows with their amounts in `currency`, as the commit will store them: converted at
   * each row's day, and 0 with no rate, since such a row counts in no balance.
   */
  private async inAccountCurrency(em: EntityManager, rows: Pick<TransactionImportRow, 'normalized'>[], currency: Currency, scope: TransactionImportScope): Promise<{ normalized?: { amount: number; sourceAccountLabel?: string } }[]> {
    const foreign = rows.flatMap(({ normalized }) => (normalized?.currency !== undefined && normalized.currency !== currency.code ? [{ currency: normalized.currency, date: normalized.date }] : []));
    const times = foreign.map(({ date }) => new Date(date).getTime()).filter((time) => Number.isFinite(time));
    const rates = times.length === 0 ? null : await loadRateTable(em, foreign.map((row) => ({ from: row.currency, to: currency.code })), { from: new Date(times.reduce((a, b) => Math.min(a, b))), to: new Date(times.reduce((a, b) => Math.max(a, b))) }, rateScope(scope.tenantKey));
    return rows.flatMap(({ normalized }) => {
      if (!normalized) return [];
      const { amount, currency: code = currency.code, date, originalAmount, originalCurrency, sourceAccountLabel } = normalized;
      if (code === currency.code) return [{ normalized: { amount, sourceAccountLabel } }];
      if (originalCurrency === currency.code && originalAmount !== undefined) return [{ normalized: { amount: originalAmount, sourceAccountLabel } }];
      const rate = rates?.rateOn(code, currency.code, new Date(date));
      return [{ normalized: { amount: rate == null ? 0 : convertMoney(amount, rate), sourceAccountLabel } }];
    });
  }

  /**
   * Each row's status against its target account: `invalid` when it does not read, `duplicate`
   * when its id is on the account already or earlier in the file, `possible_duplicate` when no id
   * matched but the account holds a transaction it likely repeats (with that transaction, or with
   * none when several could be it), else `new` (also while its account is not chosen yet). A
   * transaction an id matched is not a candidate for another row's likely match. A row whose id
   * other transactions may have too comes back with the `externalId` it is known by
   * (`shared-import-ids.ts`). Rows that may be a total (`mayBeTotal`) are looked up apart, so they
   * take no transaction another row matches.
   */
  private async classify(scope: TransactionImportScope, rows: { normalized?: null | transactionImport.NormalizedImportRow; sourceRow: number; target: null | number }[], { em = this.em, oneStep }: { em?: EntityManager; oneStep: boolean }): Promise<Map<number, ClassifiedRow>> {
    const mayBeTotal = rows.filter((row) => row.normalized?.mayBeTotal);
    if (mayBeTotal.length === 0) return this.classifyTogether(scope, rows, { em, oneStep });
    const outcome = await this.classifyTogether(scope, rows.filter((row) => !row.normalized?.mayBeTotal), { em, oneStep });
    for (const [sourceRow, found] of await this.classifyTogether(scope, mayBeTotal, { em, oneStep })) outcome.set(sourceRow, { ...found, isSummary: true });
    return outcome;
  }

  private async classifyTogether(scope: TransactionImportScope, rows: { normalized?: null | transactionImport.NormalizedImportRow; sourceRow: number; target: null | number }[], { em, oneStep }: { em: EntityManager; oneStep: boolean }): Promise<Map<number, ClassifiedRow>> {
    const existing = new Map<number, Map<string, number>>();
    const byAccount = new Map<number, string[]>();
    for (const row of rows) if (row.normalized && !row.normalized.sharedIdentity && row.target !== null && row.normalized.externalId) byAccount.set(row.target, [...(byAccount.get(row.target) ?? []), row.normalized.externalId]);
    for (const [accountKey, ids] of byAccount) {
      const found = new Map<string, number>();
      for (let start = 0; start < ids.length; start += ROW_BATCH_SIZE) {
        for (const [id, key] of await findImportedTransactionIds(em, accountKey, ids.slice(start, start + ROW_BATCH_SIZE))) found.set(id, key);
      }
      existing.set(accountKey, found);
    }
    const sharing = new Map<number, SharedIdRow[]>();
    for (const { normalized, sourceRow, target } of rows) if (normalized?.sharedIdentity && target !== null) sharing.set(target, [...(sharing.get(target) ?? []), { key: sourceRow, normalized }]);
    const settled = new Map<number, SharedIdOutcome>();
    for (const [accountKey, accountRows] of sharing) for (const [sourceRow, found] of await settleSharedIds(em, accountKey, accountRows, { oneStep })) settled.set(sourceRow, found);
    const seen = new Map<number, Set<string>>();
    const outcome = new Map<number, ClassifiedRow>();
    /** Rows no id matched, by target account: they may still repeat a transaction there. */
    const unmatched = new Map<number, { normalized: transactionImport.NormalizedImportRow; sourceRow: number }[]>();
    const claimed = new Map<number, Set<number>>();
    for (const row of [...rows].sort((a, b) => a.sourceRow - b.sourceRow)) {
      const normalized = row.normalized;
      if (!normalized) {
        outcome.set(row.sourceRow, { matched: null, status: 'invalid' });
        continue;
      }
      if (row.target === null) {
        outcome.set(row.sourceRow, { matched: null, status: 'new' });
        continue;
      }
      const shared = settled.get(row.sourceRow);
      if (shared) {
        outcome.set(row.sourceRow, { bySharedId: shared.matched !== null && !shared.otherNumber, externalId: shared.externalId, isSummary: shared.isSummary, matched: shared.matched, renumbered: shared.renumbered, status: shared.status });
        if (shared.matched !== null) claimed.set(row.target, (claimed.get(row.target) ?? new Set()).add(shared.matched));
        else unmatched.set(row.target, [...(unmatched.get(row.target) ?? []), { normalized, sourceRow: row.sourceRow }]);
        continue;
      }
      const externalId = normalized.externalId;
      const matched = externalId ? (existing.get(row.target)?.get(externalId) ?? null) : null;
      const seenHere = seen.get(row.target) ?? new Set<string>();
      seen.set(row.target, seenHere);
      const repeated = Boolean(externalId) && seenHere.has(externalId);
      if (externalId) seenHere.add(externalId);
      if (matched !== null) claimed.set(row.target, (claimed.get(row.target) ?? new Set()).add(matched));
      outcome.set(row.sourceRow, { matched, status: matched !== null || repeated ? 'duplicate' : 'new' });
      if (matched === null && !repeated) unmatched.set(row.target, [...(unmatched.get(row.target) ?? []), { normalized, sourceRow: row.sourceRow }]);
    }
    for (const [accountKey, accountRows] of unmatched) {
      const candidates = await findLikelyDuplicateCandidates(em, scope, accountKey, accountRows.map(({ normalized }) => normalized));
      if (candidates.length === 0) continue;
      const currency = await this.accountCurrency(accountKey, em);
      const likelyRows = accountRows.map(({ normalized, sourceRow }): LikelyDuplicateRow => ({ amount: normalized.amount, currency: normalized.currency ?? currency, date: normalized.date, name: normalized.merchant ?? normalized.description, sourceRow }));
      const likely = matchLikelyDuplicates(likelyRows, candidates, { claimed: claimed.get(accountKey) });
      for (const [sourceRow, match] of likely) {
        if (match.status === 'match') outcome.set(sourceRow, { ...outcome.get(sourceRow), matched: match.transactionKey, status: 'possible_duplicate' });
        else if (match.status === 'ambiguous') outcome.set(sourceRow, { ...outcome.get(sourceRow), matched: null, status: 'possible_duplicate' });
      }
    }
    return outcome;
  }

  /** The currency code of an account. */
  private async accountCurrency(accountKey: number, em: EntityManager): Promise<string> {
    const account = await em.findOneOrFail(Account, { accountKey }, { filters: false, populate: ['currencyKey'] });
    return account.currencyKey.code;
  }

  /** Reclassify stored rows, using defaults for a remapping and keeping choices for a refreshed review. */
  private async classifyStored(scope: TransactionImportScope, session: TransactionImportSession, rows: TransactionImportRow[], { em = this.em, keepChoices = false } = {}): Promise<void> {
    const outcome = await this.classify(scope, rows.map((row) => ({ normalized: row.normalized, sourceRow: row.sourceRow, target: keyOf(row.targetAccountKey, 'accountKey') })), { em, oneStep: session.autoCommit });
    for (const row of rows) {
      const next = outcome.get(row.sourceRow);
      if (!next) throw new Error(`Missing classification for import row ${row.sourceRow}`);
      // The writer also skips an exact ID that arrived since review. An earlier Import choice
      // for a new or possible-duplicate row did not authorize importing an exact duplicate.
      if (!keepChoices || (row.status !== ROW_STATUS.DUPLICATE && next.status === 'duplicate')) {
        row.decision = decisionOf(defaultDecision(session, next));
      }
      row.normalized &&= identifiedAs(row.normalized, next);
      row.status = ROW_STATUS_OF[next.status];
      row.matchedTransactionKey = next.matched === null ? null : getRef(em, Transaction, next.matched);
    }
  }

  /** Return an untouched commit to review when a payment behind one of its skips was retracted. */
  private async refreshExpiredMatches(em: EntityManager, session: TransactionImportSession): Promise<boolean> {
    const transactionImportSessionKey = bySession(session.transactionImportSessionKey);
    const stale = await em.findOne(TransactionImportRow, {
      decision: TransactionImportRowDecision.SKIP,
      status: { $in: [ROW_STATUS.DUPLICATE, ROW_STATUS.POSSIBLE_DUPLICATE] },
      transactionImportSessionKey,
      // A stored bank/file ID still occupies its unique slot. Expiry only invalidates a
      // likely match or a match on the date-and-amount fingerprint.
      [raw((alias) => `exists (
        select 1 from "transaction" matched
        where matched.transaction_key = "${alias}".matched_transaction_key
          and not (${notExpiredTransactionSql('matched')})
          and ("${alias}".status = 'possible_duplicate'
            or matched.nordigen_internal_transaction_id is distinct from ("${alias}".normalized ->> 'externalId'))
      )`)]: true,
    }, { fields: ['transactionImportRowKey'] });
    if (!stale) return false;
    // On a resumed commit, rows already attempted anchor its decisions and its partial outcome.
    if (await em.findOne(TransactionImportRow, {
      status: { $in: [ROW_STATUS.IMPORTED, ROW_STATUS.FAILED] },
      transactionImportSessionKey,
    }, { fields: ['transactionImportRowKey'] })) return false;

    const rows = await em.find(TransactionImportRow, { status: { $in: WRITABLE_ROW_STATUSES }, transactionImportSessionKey });
    const scope = { appuserKey: keyOf(session.appuserKey, 'appuserKey') ?? 0, tenantKey: keyOf(session.tenantKey, 'tenantKey') ?? 0 };
    await this.classifyStored(scope, session, rows, { em, keepChoices: true });
    session.errorCode = DUPLICATE_REVIEW_CHANGED;
    session.status = SESSION_STATUS.READY;
    await em.flush();
    return true;
  }

  // --- commit ---

  /**
   * Write every row decided `import`, chunk by chunk, then settle the accounts once. Returns null
   * when another job has taken the session over.
   *
   * Before each chunk, the starter's access is read again from the database: a share taken back, a
   * role lowered, a membership ended or an account closed while a large file commits stops it at
   * the next chunk. With nothing written yet, the commit is `refused` and the caller stores
   * nothing; otherwise the chunks already written are settled and stay, the rest are skipped, and
   * the session ends with {@link ACCOUNT_ACCESS_ERROR}.
   */
  private async commitRows(session: TransactionImportSession, correlationId: string, queueJobId: string): Promise<'refused' | 'review' | CommitTotals | null> {
    const sessionKey = session.transactionImportSessionKey;
    const chunkSize = this.deps.chunkSize ?? CHUNK_SIZE;
    let stoppedFor: typeof ACCOUNT_ACCESS_ERROR | undefined;
    const files: CommittedFiles = new Map();
    for (let index = 0; ; index++) {
      await this.deps.onChunk?.(index);
      if (!(await this.startedByWriter(session))) {
        if (!(await this.hasImportedRows(sessionKey))) return 'refused';
        stoppedFor = ACCOUNT_ACCESS_ERROR;
        break;
      }
      if (index === 0 && !session.autoCommit) {
        const review = await this.em.fork().transactional(async (tx) => {
          const locked = await tx.findOne(TransactionImportSession, { transactionImportSessionKey: sessionKey }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE });
          if (locked?.status !== SESSION_STATUS.IMPORTING || locked.correlationId !== correlationId) return 'taken';
          return await this.refreshExpiredMatches(tx, locked) ? 'review' : 'unchanged';
        });
        if (review === 'taken') return null;
        if (review === 'review') return 'review';
      }
      const outcome = await this.writeChunk(sessionKey, correlationId, chunkSize, files).catch(async (error: unknown) => {
        // A row the database refuses (a constraint) fails alone: the chunk is written again row by row.
        if (!(error instanceof DriverException)) throw error;
        logger.warn({ correlationId, error: scrubDatabaseError(error) }, 'Transaction import chunk refused; writing it row by row');
        return this.writeChunkRowByRow(sessionKey, correlationId, chunkSize, files);
      });
      if (outcome === 'taken') return null;
      if (outcome === 'done') break;
      if (!(await backgroundOperationService.heartbeatJob(correlationId, queueJobId, { stage: `${TRANSACTION_IMPORT_OPERATION}:importing` }))) return null;
    }
    // Settling and the follow-ups have no chunks to heartbeat between, and grow with the file.
    return this.keptAlive(correlationId, queueJobId, async () => {
      const settled = await this.settle(sessionKey, correlationId, stoppedFor);
      if (!settled) return null;
      const failures = settled.totals.failed > 0 || stoppedFor ? await this.summarizeFailures(sessionKey, settled.totals.failed, stoppedFor) : undefined;
      if (failures) logImportNotCommitted({ ...failures, correlationId, format: session.format, imported: settled.totals.imported > 0, kind: 'transactions' });
      if (settled.committed) await this.recordImportCommitted(settled.committed, failures);
      await this.em.refresh(session);
      for (const { account, dates } of settled.accounts) {
        await followUpStatementImport(this.em.fork(), account, dates, { enqueue: this.deps.enqueue }).catch((error: unknown) => { logger.warn({ correlationId, error: scrubDatabaseError(error) }, 'Transaction import follow-up failed'); });
      }
      return settled.totals;
    });
  }

  /**
   * How many rows a settled commit did not write and mostly why. Read after the import's own
   * transaction, and never fails it. A row an earlier job of the import refused is classed by the
   * sentence it keeps.
   */
  private async summarizeFailures(sessionKey: number, failed: number, stoppedFor?: typeof ACCOUNT_ACCESS_ERROR): Promise<ImportFailureSummary> {
    if (stoppedFor) return summarizeImportFailures([], { count: failed, stoppedFor });
    const rows = await this.em.fork()
      .find(TransactionImportRow, { status: { $in: [ROW_STATUS.FAILED, ROW_STATUS.INVALID] }, transactionImportSessionKey: bySession(sessionKey) }, { fields: ['error', 'transactionImportRowKey'], filters: false })
      .catch(() => []);
    return summarizeImportFailures(rows.map((row) => this.rowFailures.get(row.transactionImportRowKey) ?? importRowFailureClass(row.error)), { count: failed });
  }

  /** `import_committed` for an import that wrote rows; `failures` when some were not. Never fails the import. */
  private async recordImportCommitted(committed: { format: transactionImport.ImportFormat; importer: null | number; importId: string }, failures?: ImportFailureSummary): Promise<void> {
    if (committed.importer === null) return;
    const importer = await this.em.fork().findOne(Appuser, { appuserKey: committed.importer }, { filters: false }).catch(() => null);
    await recordServiceEvent(this.em, importer, 'import_committed', {
      format: committed.format,
      kind: 'transactions',
      result: failures ? 'partial' : 'succeeded',
      ...failures,
    }, { eventId: importCommittedEventId(committed.importId) });
  }

  /**
   * Run `work`, marking the job's operation alive every {@link KEEP_ALIVE_MS} until it ends, so a
   * long step without chunks is not taken for a stopped job. A heartbeat that fails is only logged.
   */
  private async keptAlive<T>(correlationId: string, queueJobId: string, work: () => Promise<T>, stage: 'importing' | 'parsing' = 'importing'): Promise<T> {
    const timer = setInterval(() => {
      backgroundOperationService.heartbeatJob(correlationId, queueJobId, { stage: `${TRANSACTION_IMPORT_OPERATION}:${stage}` }).catch((error: unknown) => { logger.warn({ correlationId, error: scrubDatabaseError(error) }, 'Transaction import heartbeat failed'); });
    }, KEEP_ALIVE_MS);
    try {
      return await work();
    } finally {
      clearInterval(timer);
    }
  }

  /** One chunk in one database transaction, under a lock on the session. */
  private async writeChunk(sessionKey: number, correlationId: string, chunkSize: number, files: CommittedFiles): Promise<'done' | 'more' | 'taken'> {
    return this.em.fork().transactional(async (tx) => {
      const locked = await tx.findOne(TransactionImportSession, { transactionImportSessionKey: sessionKey }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE });
      if (locked?.status !== SESSION_STATUS.IMPORTING || locked.correlationId !== correlationId) return 'taken';
      const rows = await tx.find(TransactionImportRow, { decision: TransactionImportRowDecision.IMPORT, status: { $in: WRITABLE_ROW_STATUSES }, transactionImportSessionKey: bySession(sessionKey) }, { limit: chunkSize, orderBy: { sourceRow: 'asc' } });
      if (rows.length === 0) return 'done';
      await this.writeRows(tx, rows, await this.categoriesFor(tx, locked), keyOf(locked.appuserKey, 'appuserKey'), locked.autoCommit, files);
      await tx.flush();
      return 'more';
    });
  }

  private async writeChunkRowByRow(sessionKey: number, correlationId: string, chunkSize: number, files: CommittedFiles): Promise<'done' | 'more' | 'taken'> {
    const rows = await this.em.fork().find(TransactionImportRow, { decision: TransactionImportRowDecision.IMPORT, status: { $in: WRITABLE_ROW_STATUSES }, transactionImportSessionKey: bySession(sessionKey) }, { limit: chunkSize, orderBy: { sourceRow: 'asc' } });
    for (const { transactionImportRowKey } of rows) {
      const result = await this.em.fork().transactional(async (tx) => {
        const locked = await tx.findOne(TransactionImportSession, { transactionImportSessionKey: sessionKey }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE });
        if (locked?.status !== SESSION_STATUS.IMPORTING || locked.correlationId !== correlationId) return 'taken' as const;
        const row = await tx.findOne(TransactionImportRow, { status: { $in: WRITABLE_ROW_STATUSES }, transactionImportRowKey });
        if (row) await this.writeRows(tx, [row], await this.categoriesFor(tx, locked), keyOf(locked.appuserKey, 'appuserKey'), locked.autoCommit, files);
        return 'ok' as const;
      }).catch(async (error: unknown) => {
        if (!(error instanceof DriverException)) throw error;
        this.rowFailures.set(transactionImportRowKey, importRowFailureClass(error));
        await this.em.fork().nativeUpdate(TransactionImportRow, { transactionImportRowKey }, { error: databaseRefusalSentence(error), status: ROW_STATUS.FAILED, updatedAt: this.now });
        return 'ok' as const;
      });
      if (result === 'taken') return 'taken';
    }
    return rows.length === 0 ? 'done' : 'more';
  }

  /**
   * Write `rows` as transactions and flip them to `imported` (or `failed`, with the reason) in the
   * caller's transaction. A new or possible-duplicate row whose id has reached its account since
   * the review (a bank sync in between) is skipped as the duplicate it now is; one the person
   * chose to import although it repeats a stored id keeps that id as its fingerprint only. A
   * possible duplicate the person chose to import is written as a new row: no id matched it.
   * A row in a file category with a category to import as gets it ({@link categorizeFromFile}).
   * Rows whose ids other transactions may have too are settled again first ({@link resettleSharedIds}).
   * One of those that a person reviewed is skipped only when the same payment was stored since,
   * never for one that may be another; in a one-step import, for either.
   */
  private async writeRows(tx: EntityManager, rows: TransactionImportRow[], categories: ReadonlyMap<string, ImportCategory>, importer: null | number, autoCommit: boolean, files: CommittedFiles): Promise<void> {
    const contexts = new Map<number, StatementWriteContext>();
    const categorized: FileCategorizedRow[] = [];
    const byAccount = new Map<number, TransactionImportRow[]>();
    for (const row of rows) {
      const accountKey = keyOf(row.targetAccountKey, 'accountKey');
      if (accountKey === null || !row.normalized) {
        row.status = ROW_STATUS.FAILED;
        row.error = 'No account to import into';
        continue;
      }
      byAccount.set(accountKey, [...(byAccount.get(accountKey) ?? []), row]);
    }
    for (const [accountKey, accountRows] of byAccount) {
      const resettled = await this.resettleSharedIds(tx, accountKey, accountRows, files, { recheck: true, sameOnly: !autoCommit });
      let context = contexts.get(accountKey);
      if (!context) {
        // A fresh context per chunk: a merchant created in a chunk that rolled back does not exist.
        const account = await tx.findOneOrFail(Account, { accountKey }, { filters: false, populate: ['accountOwnerAppuserKey.currencyKey', 'currencyKey', 'tenantKey'] });
        context = await statementWriteContext(tx, account);
        contexts.set(accountKey, context);
      }
      const unmatched = (row: TransactionImportRow) => row.status === ROW_STATUS.NEW || row.status === ROW_STATUS.POSSIBLE_DUPLICATE;
      const ids = accountRows.filter(unmatched).map((row) => normalizedRow(row).externalId);
      const stored = await findImportedTransactionIds(tx, accountKey, ids);
      const heldByDeleted = await findDeletedTransactionIds(tx, accountKey, ids);
      for (const row of accountRows) {
        const normalized = normalizedRow(row);
        const shared = resettled.get(row.transactionImportRowKey);
        const storedSince = shared && shared.matched !== keyOf(row.matchedTransactionKey, 'transactionKey') ? shared.matched : null;
        const nowStored = shared ? storedSince : stored.get(normalized.externalId);
        const arrived = unmatched(row) ? (nowStored ?? undefined) : undefined;
        if (arrived !== undefined) {
          row.status = ROW_STATUS.SKIPPED;
          row.matchedTransactionKey = getRef(tx, Transaction, arrived);
          continue;
        }
        try {
          const trustedId = unmatched(row) && normalized.externalIdTrusted !== false;
          const transaction = await buildStatementTransaction(tx, context, toStatementLine(normalized, row.sourceRow, context.account.currencyKey.code), { trustedId, trustedType: normalized.typeIsUserSet === true });
          if (trustedId && heldByDeleted.has(normalized.externalId)) await releaseDeletedTransactionId(tx, accountKey, normalized.externalId);
          tx.persist(transaction);
          const category = normalized.categoryLabel === undefined ? undefined : categories.get(normalized.categoryLabel);
          if (category) categorized.push({ ...category, transaction });
          row.importedTransactionKey = transaction;
          row.status = ROW_STATUS.IMPORTED;
          row.error = null;
        } catch (error) {
          if (error instanceof DriverException) throw error;
          this.rowFailures.set(row.transactionImportRowKey, importRowFailureClass(error));
          row.status = ROW_STATUS.FAILED;
          row.error = (isDatabaseError(error) ? databaseRefusalSentence(error) : error instanceof Error ? error.message : 'import failed').slice(0, 500);
        }
      }
    }
    await categorizeFromFile(tx, categorized, importer);
  }

  /**
   * Settle again, as the account is now, the rows whose ids other transactions may have too:
   * another import may have stored some since the review. Every row of the session under the same
   * ids takes part, those skipped or written by an earlier chunk too, and keeps the transaction the
   * review matched it to, since each accounts for one. The account is locked first, so two imports settle and write one after the other.
   * Rewrites the rows' ids; the outcomes are by `transactionImportRowKey`. The whole file, when it
   * has to decide, is read once per commit (`files`), and decides again only when the account has other
   * transactions than this import's that it had not before.
   */
  private async resettleSharedIds(tx: EntityManager, accountKey: number, rows: TransactionImportRow[], files: CommittedFiles, options: { recheck: boolean; sameOnly: boolean }): Promise<Map<number, SharedIdOutcome>> {
    const ids = [...new Set(rows.flatMap((row) => row.normalized?.sharedIdentity?.id ?? []))];
    const [first] = rows;
    if (!first || ids.length === 0) return new Map();
    const session = first.transactionImportSessionKey;
    await tx.findOneOrFail(Account, { accountKey }, { fields: ['accountKey'], filters: false, lockMode: LockMode.PESSIMISTIC_WRITE });
    const rowsOf = async (normalized: object) => (await tx.find(TransactionImportRow, {
      normalized,
      targetAccountKey: accountKey,
      transactionImportSessionKey: session,
    } as FilterQuery<TransactionImportRow>, { orderBy: { sourceRow: 'asc' } })).map((row) => {
      const matched = keyOf(row.matchedTransactionKey, 'transactionKey');
      return {
        importedAs: keyOf(row.importedTransactionKey, 'transactionKey') ?? undefined,
        key: row.transactionImportRowKey,
        normalized: normalizedRow(row),
        reviewed: matched === null ? undefined : { matched, status: row.status === ROW_STATUS.POSSIBLE_DUPLICATE ? 'possible_duplicate' as const : 'duplicate' as const },
      };
    });
    const file = files.get(accountKey) ?? {};
    files.set(accountKey, file);
    const sessionKey = requiredKey(session, 'transactionImportSessionKey');
    const decide: DecideForFile = async (isRestarted) => {
      // Rows written later take nothing from numbers that started again.
      if (file.isRestarted) return true;
      const others = await otherTransactions(tx, accountKey, sessionKey);
      if (file.isRestarted === undefined || file.others !== others) {
        file.rows ??= await rowsOf({ sharedIdentity: { basis: 'line' } });
        const written = await tx.find(TransactionImportRow, { importedTransactionKey: { $ne: null }, targetAccountKey: accountKey, transactionImportSessionKey: bySession(sessionKey) } as FilterQuery<TransactionImportRow>, { fields: ['importedTransactionKey', 'transactionImportRowKey'] });
        const importedAs = new Map(written.map((row) => [row.transactionImportRowKey, keyOf(row.importedTransactionKey, 'transactionKey') ?? undefined]));
        file.isRestarted = await isRestarted(file.rows.map((row) => ({ ...row, importedAs: importedAs.get(row.key) })));
        file.others = others;
      }
      return file.isRestarted;
    };
    const settled = await settleSharedIds(tx, accountKey, await rowsOf({ sharedIdentity: { id: { $in: ids } } }), { ...options, decide });
    for (const row of rows) {
      const outcome = settled.get(row.transactionImportRowKey);
      if (row.normalized && outcome) row.normalized = { ...row.normalized, externalId: outcome.externalId };
    }
    return settled;
  }

  /**
   * After the last chunk, in one transaction: each account's balance chain, rules and learned
   * categories over the rows this session wrote, the rows not written marked `skipped`, and the
   * session's outcome. A commit `stoppedFor` lost access ends `partial` (or `failed`, when no row
   * was written) with that code. Null when another job has taken the session over.
   *
   * Each account is locked before its rows are read, as deleting and recalculating do, so
   * two imports into one account settle one after the other.
   */
  private async settle(sessionKey: number, correlationId: string, stoppedFor?: typeof ACCOUNT_ACCESS_ERROR): Promise<null | { accounts: { account: Account; dates: Date[] }[]; committed?: { format: transactionImport.ImportFormat; importer: null | number; importId: string }; totals: CommitTotals }> {
    return this.em.fork().transactional(async (tx) => {
      const locked = await tx.findOne(TransactionImportSession, { transactionImportSessionKey: sessionKey }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE });
      if (locked?.status !== SESSION_STATUS.IMPORTING || locked.correlationId !== correlationId) return null;
      const importedRows = await tx.find(TransactionImportRow, { status: ROW_STATUS.IMPORTED, transactionImportSessionKey: bySession(sessionKey) }, { fields: ['importedTransactionKey', 'normalized', 'targetAccountKey'] });
      const importedKeys = new Set(importedRows.flatMap((row) => keyOf(row.importedTransactionKey, 'transactionKey') ?? []));
      // In key order, so two imports over the same accounts lock them in the same order.
      const importedInto = new Set(importedRows.flatMap((row) => keyOf(row.targetAccountKey, 'accountKey') ?? []));
      // Someone who may no longer change an account confirms nothing on it.
      const repeated = stoppedFor ? new Map<number, RepeatedEntry[]>() : await this.waitingEntriesRepeated(tx, sessionKey);
      const accountKeys = [...new Set([...importedInto, ...repeated.keys()])].sort((left, right) => left - right);
      const accounts: { account: Account; dates: Date[] }[] = [];
      const written: Transaction[] = [];
      for (const accountKey of accountKeys) {
        const account = await tx.findOneOrFail(Account, { accountKey }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true });
        await tx.populate(account, ['accountOwnerAppuserKey.currencyKey', 'currencyKey', 'tenantKey'], { filters: false });
        const loadRows = () => loadChainRows(tx, account, { transactionDate: { $ne: null } }, { settling: sessionKey });
        const confirmed = repeated.get(accountKey);
        if (confirmed) {
          // A payment newer than the balance the bank last gave is not in it yet: the entry waits for the sync, as it does when
          // nothing says which day that balance is from.
          const countedThrough = bankBalanceCountsThrough(account, await loadRows());
          const counted = confirmed.filter(({ day }) => countedThrough !== undefined && day <= countedThrough).map(({ transactionKey }) => transactionKey);
          await recordInBankBalance(tx, account, counted, { actorAppuserKey: keyOf(locked.appuserKey, 'appuserKey') ?? undefined, source: STATEMENT_ENTRY_SOURCE });
        }
        if (!importedInto.has(accountKey)) continue;
        const all = await loadRows();
        const imported = all.filter((transaction) => importedKeys.has(transaction.transactionKey));
        const existing = all.filter((transaction) => !importedKeys.has(transaction.transactionKey));
        await settleStatementImport(tx, account, existing, imported);
        await this.recordFileSetTypes(tx, account, importedRows.filter((row) => keyOf(row.targetAccountKey, 'accountKey') === accountKey), keyOf(locked.appuserKey, 'appuserKey'));
        accounts.push({ account, dates: imported.flatMap((transaction) => (transaction.transactionDate ? [transaction.transactionDate] : [])) });
        written.push(...imported);
      }
      // Only now that every row is categorized: learned part-way, a merchant would categorize this
      // import's own rows of that merchant, a row the person left uncategorized among them.
      await this.learnChosenCategories(tx, locked, importedRows, written);
      await tx.nativeUpdate(TransactionImportRow, { status: { $in: WRITABLE_ROW_STATUSES }, transactionImportSessionKey: bySession(sessionKey) }, { status: ROW_STATUS.SKIPPED, updatedAt: this.now });
      const counts = await this.countRows(tx, sessionKey);
      const totals: CommitTotals = { failed: counts.statuses.failed + counts.statuses.invalid, imported: counts.statuses.imported, skipped: counts.statuses.skipped, totalRows: Object.values(counts.statuses).reduce((sum, count) => sum + count, 0) };
      const outcome = stoppedFor
        ? (counts.statuses.imported > 0 ? 'partial' : 'failed')
        : transactionImport.commitOutcome({ failed: counts.statuses.failed, imported: counts.statuses.imported });
      locked.status = OUTCOME_OF[outcome];
      locked.errorCode = stoppedFor;
      locked.committedAt = this.now;
      await tx.flush();
      // Recorded by the caller once this transaction commits, so analytics can never abort it.
      const committed = counts.statuses.imported > 0
        ? { format: locked.format, importer: keyOf(locked.appuserKey, 'appuserKey'), importId: locked.publicId }
        : undefined;
      return { accounts, committed, totals };
    });
  }

  /**
   * By account, the entries waiting for the bank that rows of the file repeat and that were left as they
   * are: a duplicate, or a possible one, that the person or the default skipped. The statement shows that the
   * bank has them. Not one matched by a row that may be a total, which is skipped for that. Read when every
   * row to import is written, so whatever row is left was not to be.
   */
  private async waitingEntriesRepeated(tx: EntityManager, sessionKey: number): Promise<Map<number, RepeatedEntry[]>> {
    const rows = await tx.find(
      TransactionImportRow,
      { matchedTransactionKey: { bankWait: BankWait.UNANSWERED, deletedAt: null }, status: { $in: [...WRITABLE_ROW_STATUSES, ROW_STATUS.SKIPPED] }, transactionImportSessionKey: bySession(sessionKey) },
      { fields: ['matchedTransactionKey', 'normalized', 'targetAccountKey'], filters: false },
    );
    const byAccount = new Map<number, RepeatedEntry[]>();
    for (const row of rows) {
      const accountKey = keyOf(row.targetAccountKey, 'accountKey');
      const matched = keyOf(row.matchedTransactionKey, 'transactionKey');
      if (accountKey === null || matched === null || !row.normalized || row.normalized.mayBeTotal) continue;
      byAccount.set(accountKey, [...(byAccount.get(accountKey) ?? []), { day: new Date(row.normalized.date).toISOString().slice(0, 10), transactionKey: matched }]);
    }
    return byAccount;
  }

  // --- internals ---

  private assertReviewable(session: TransactionImportSession): void {
    if (this.isExpired(session) || (session.status !== SESSION_STATUS.READY && session.status !== SESSION_STATUS.NEEDS_MAPPING)) throw new ConflictError('This import is not waiting for review');
  }

  /**
   * Make a request's change to `session` in one transaction, under the row lock a commit chunk
   * takes, and only while the session still has the status the request was checked against. A
   * commit, a cancel or a new read that got there first answers 409: written over, a commit would
   * stop part way and leave its transactions without balances. `session` is read again under the
   * lock, so `change` works on what is stored now.
   */
  private async changeSession<T>(session: TransactionImportSession, change: (tx: EntityManager) => Promise<T> | T): Promise<T> {
    const checked = session.status;
    return this.em.transactional(async (tx) => {
      const locked = await tx.findOne(TransactionImportSession, { transactionImportSessionKey: session.transactionImportSessionKey }, { filters: false, lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true });
      if (locked?.status !== checked) throw new ConflictError('This import has changed meanwhile');
      return change(tx);
    });
  }

  /**
   * The category each of the session's file categories imports as: the person's choice, else the
   * suggestion, and only while it is still one the household may assign. A label mapped to null,
   * or with neither, imports uncategorised. `chosen` says the person mapped the label (the web's
   * mapping step saves every label it shows); a suggestion nobody confirmed (a one-step import
   * has no mapping step) is not.
   */
  private async categoriesFor(tx: EntityManager, session: TransactionImportSession): Promise<Map<string, ImportCategory>> {
    const wanted = new Map<string, { categoryKey: number; chosen: boolean }>();
    for (const source of session.sourceCategories ?? []) {
      const chosen = Object.hasOwn(session.categoryMapping ?? {}, source.label);
      const categoryKey = chosen ? session.categoryMapping?.[source.label] : source.suggestedCategoryId;
      if (categoryKey !== undefined && categoryKey !== null) wanted.set(source.label, { categoryKey, chosen });
    }
    if (wanted.size === 0) return new Map();
    const tenantKey = keyOf(session.tenantKey, 'tenantKey');
    const found = await tx.find(Category, { $or: [{ isSystemCategory: false, tenantKey: { tenantKey: tenantKey ?? 0 } }, { isSystemCategory: true, tenantKey: null }], categoryKey: { $in: [...new Set([...wanted.values()].map((entry) => entry.categoryKey))] }, deletedAt: null }, { filters: false });
    const byKey = new Map(found.map((category) => [category.categoryKey, category]));
    const result = new Map<string, ImportCategory>();
    for (const [label, { categoryKey, chosen }] of wanted) {
      const category = byKey.get(categoryKey);
      if (category) result.set(label, { category, chosen });
    }
    return result;
  }

  /**
   * After every row of the import is written and settled: teach the merchants of the rows the
   * person put in a category (`chosen` labels only) to the importer, as their choices would
   * (`learnMerchantCategories`: a vote per row, each merchant learning its most recent row's
   * category, the later-written row on a tie of dates), or to the account owner when the session
   * has no importer. "Most recent" is within this import: an import of old history still replaces
   * the merchant's current learned category with the one its newest row in the file had, as a
   * category edit of an old transaction would.
   *
   * Best-effort, in a savepoint: a failed learning write skips the learning (none of it is kept)
   * and the import settles all the same.
   */
  private async learnChosenCategories(tx: EntityManager, session: TransactionImportSession, rows: Pick<TransactionImportRow, 'importedTransactionKey' | 'normalized'>[], written: Transaction[]): Promise<void> {
    const categories = await this.categoriesFor(tx, session);
    const importer = keyOf(session.appuserKey, 'appuserKey');
    const byKey = new Map(written.map((transaction) => [transaction.transactionKey, transaction]));
    const byActor = new Map<number, MerchantCategoryChoice[]>();
    for (const row of rows) {
      const label = row.normalized?.categoryLabel;
      const mapped = label === undefined ? undefined : categories.get(label);
      const transaction = byKey.get(keyOf(row.importedTransactionKey, 'transactionKey') ?? 0);
      const merchant = transaction?.transactionMerchantKey;
      if (!mapped?.chosen || !transaction || !merchant) continue;
      const actorKey = importer ?? keyOf(transaction.appuserKey, 'appuserKey');
      if (actorKey === null) continue;
      const choices = byActor.get(actorKey) ?? [];
      if (choices.length === 0) byActor.set(actorKey, choices);
      choices.push({ category: mapped.category, merchant, transactionDate: transaction.transactionDate, transactionKey: transaction.transactionKey });
    }
    if (byActor.size === 0) return;
    try {
      await tx.transactional(async (savepoint) => {
        for (const [actorKey, choices] of byActor) await learnMerchantCategories(savepoint, getRef(savepoint, Appuser, actorKey), choices);
      });
    } catch (error) {
      logger.warn({ error: scrubDatabaseError(error), sessionKey: session.transactionImportSessionKey }, 'Learning merchant categories after an import failed');
    }
  }

  /**
   * A row the file typed itself (the generic CSV template's `transactionTypeKey`) keeps that type
   * through later transfer matching, as a type the person chose: the matcher reads a USER audit
   * entry that changed `transactionTypeKey` and never re-types such a row. A statement's type is a
   * guess from the description, so it is not recorded and the matcher may still pair it.
   */
  private async recordFileSetTypes(tx: EntityManager, account: Account, rows: Pick<TransactionImportRow, 'importedTransactionKey' | 'normalized'>[], importer: null | number): Promise<void> {
    const ownerKey = keyOf(account.accountOwnerAppuserKey, 'appuserKey');
    const tenantKey = keyOf(account.tenantKey, 'tenantKey');
    if (ownerKey === null || tenantKey === null) return;
    // The change is the importer's, on a row of the account owner's.
    const actorKey = importer ?? ownerKey;
    for (const row of rows) {
      const typeName = row.normalized?.typeIsUserSet === true ? row.normalized.typeHint : undefined;
      const transactionKey = keyOf(row.importedTransactionKey, 'transactionKey');
      if (!typeName || transactionKey === null) continue;
      await TransactionAuditService.log(tx, {
        accountKey: account.accountKey,
        actorAppuserKey: actorKey,
        actorType: TransactionAuditActorType.USER,
        appuserKey: ownerKey,
        changes: { transactionTypeKey: { from: null, to: typeName } },
        eventType: TransactionAuditEventType.CREATED,
        source: 'transaction-import',
        tenantKey,
        transactionKey,
      }, { flush: false });
    }
  }

  /** Whether a commit of the session has written any row yet (this job or an earlier one). */
  private async hasImportedRows(sessionKey: number): Promise<boolean> {
    return (await this.em.fork().count(TransactionImportRow, { status: ROW_STATUS.IMPORTED, transactionImportSessionKey: bySession(sessionKey) }, { filters: false })) > 0;
  }

  /** Rows by status and, among those not committed yet, by decision. Scoped by the session's key alone: only an owner-checked session reaches it. */
  private async countRows(em: EntityManager, sessionKey: number): Promise<{ decisions: Record<transactionImport.ImportDecision, number>; statuses: transactionImport.ImportRowCounts }> {
    const grouped = await em.getConnection().execute<{ count: number | string; decision: null | string; status: transactionImport.ImportRowStatus }[]>(
      'select status, decision, count(*) as count from transaction_import_row where transaction_import_session_key = ? group by status, decision',
      [sessionKey],
      'all',
      em.getTransactionContext(),
    );
    const statuses = transactionImport.countRows([]);
    const decisions: Record<transactionImport.ImportDecision, number> = { import: 0, skip: 0 };
    for (const row of grouped) {
      const count = Number(row.count);
      statuses[row.status] += count;
      if (WRITABLE_ROW_STATUSES.includes(ROW_STATUS_OF[row.status]) && (row.decision === 'import' || row.decision === 'skip')) decisions[row.decision] += count;
    }
    return { decisions, statuses };
  }

  /**
   * Refuse a session one of whose accounts the person can no longer see: its rows show the
   * transactions they repeat, so the session is gone for them too (404, as for the account).
   */
  private async assertSessionVisible(scope: TransactionImportScope, session: TransactionImportSession): Promise<void> {
    const keys = sessionAccountKeys(session);
    const visible = await loadAccountAccess(this.em, keys, scope);
    if (keys.some((key) => !visible.has(key))) throw new NotFoundError('Import not found');
  }

  /**
   * The person's session with this public id, in this household; anything else is not found. Read
   * without the tenant filter, whose conditions the query states itself: under it, MikroORM empties
   * the reference to an account the person can no longer see, and the access checks that follow
   * would then find no account to refuse.
   */
  private async find(scope: TransactionImportScope, id: string): Promise<TransactionImportSession> {
    const session = /^[0-9a-f-]{36}$/i.test(id)
      ? await this.em.findOne(TransactionImportSession, { appuserKey: { appuserKey: scope.appuserKey }, deletedAt: null, publicId: id, tenantKey: { tenantKey: scope.tenantKey } }, { filters: { [TENANT_FILTER]: false }, refresh: true })
      : null;
    // One that expired is gone for the person, also while the sweep keeps which accounts it repeated.
    if (!session || (session.status === SESSION_STATUS.CANCELLED && session.detailsDeletedAt)) throw new NotFoundError('Import not found');
    return session;
  }

  private isExpired(session: TransactionImportSession): boolean {
    return OPEN_SESSION_STATUSES.includes(session.status) && session.expiresAt.getTime() <= this.now.getTime();
  }

  /** Whether the job last started for the session may still be working on it. */
  private async jobIsLive(session: TransactionImportSession): Promise<boolean> {
    if (!session.correlationId) return false;
    const operation = await this.em.findOne(BackgroundOperation, { correlationId: session.correlationId, deletedAt: null }, { filters: false, refresh: true });
    if (!operation) return false;
    const now = this.now.getTime();
    if (operation.status === BackgroundOperationStatus.RUNNING) return now - (operation.lastHeartbeatAt ?? operation.startedAt ?? operation.createdAt).getTime() < RUNNING_JOB_SILENCE_MS;
    if (operation.status === BackgroundOperationStatus.QUEUED) return now - (operation.queuedAt ?? operation.createdAt).getTime() < QUEUED_JOB_SILENCE_MS;
    return false;
  }

  private async sessionView(session: TransactionImportSession): Promise<TransactionImportSessionView> {
    const status: transactionImport.ImportSessionStatus = this.isExpired(session) ? 'expired' : session.status;
    // A cleared session's rows are gone: its counts are the summary the sweep kept.
    const { decisions, statuses } = session.detailsDeletedAt
      ? { decisions: { import: 0, skip: 0 }, statuses: { ...transactionImport.countRows([]), ...session.rowCounts } }
      : await this.countRows(this.em, session.transactionImportSessionKey);
    const working = status === 'parsing' || status === 'importing';
    const canRetry = working && !(await this.jobIsLive(session));
    const mappingComplete = transactionImport.isMappingComplete(session.sourceAccounts ?? [], session.accountMapping ?? {});
    return {
      accountId: keyOf(session.accountKey, 'accountKey'),
      accountMapping: session.accountMapping ?? {},
      canCommit: status === 'ready' && mappingComplete,
      canRetry,
      categoryMapping: session.categoryMapping ?? {},
      committedAt: session.committedAt?.toISOString() ?? null,
      correlationId: session.correlationId ?? null,
      counts: statuses,
      createdAt: session.createdAt.toISOString(),
      decisions,
      detailsDeletedAt: session.detailsDeletedAt?.toISOString() ?? null,
      errorCode: session.errorCode ?? null,
      expiresAt: session.expiresAt.toISOString(),
      fileName: session.fileName ?? null,
      format: session.format,
      id: session.publicId,
      sourceAccounts: session.sourceAccounts ?? [],
      sourceCategories: session.sourceCategories ?? [],
      statementExtraction: session.statementExtraction ?? null,
      status,
      upload: null,
      warnings: session.warnings ?? [],
    };
  }

  /** Queue a parse or commit job for the session under a new operation, which becomes the session's. */
  private async startJob(session: TransactionImportSession, mode: TransactionImportJobMode): Promise<void> {
    const correlationId = `${TRANSACTION_IMPORT_OPERATION}:${mode}:${session.publicId}:${randomUUID()}`;
    await backgroundOperationService.createQueuedOperation(
      { appuserKey: keyOf(session.appuserKey, 'appuserKey'), correlationId, operationType: TRANSACTION_IMPORT_OPERATION, resourceId: `transaction-import-session:${session.publicId}`, retryable: false, tenantKey: keyOf(session.tenantKey, 'tenantKey') },
      this.em,
    );
    session.correlationId = correlationId;
    await this.em.flush();
    try {
      if (!this.deps.enqueue) throw new Error('No queue to send the import job to');
      const jobId = await enqueueTransactionImportJob({ correlationId, mode }, { enqueue: this.deps.enqueue });
      if (!jobId) throw new Error('The import queue returned no job id');
      await backgroundOperationService.attachQueueJob(correlationId, String(jobId));
    } catch (error) {
      await backgroundOperationService.markFailed(correlationId, `${TRANSACTION_IMPORT_OPERATION}:enqueue-failed`);
      throw error;
    }
  }

  /**
   * An account in this household the person may write to, open for imports: their own, a shared
   * one, or a private one shared with them for writing. Not seen: 404; seen but read-only: 403;
   * closed: 409.
   */
  private async writableAccount(scope: TransactionImportScope, accountId: number): Promise<Account> {
    await assertAccountWritable(this.em, accountId, scope);
    const account = await this.em.findOne(Account, { accountKey: accountId, deletedAt: null, tenantKey: { tenantKey: scope.tenantKey } }, { filters: false, populate: ['accountFinancialInstitutionKey', 'currencyKey'] });
    if (!account) throw new NotFoundError('Account not found');
    assertOpenForImport(account);
    return account;
  }

  /**
   * The session's accounts must all still be the person's to write to, and open (see
   * {@link writableAccount}): one closed since the session started answers 409, as at the start.
   */
  private async assertSessionWritable(scope: TransactionImportScope, session: TransactionImportSession): Promise<void> {
    const keys = sessionAccountKeys(session);
    await assertAccountsWritable(this.em, keys, scope);
    if (keys.length === 0) return;
    const closed = await this.em.count(Account, { accountKey: { $in: keys }, closed: true, tenantKey: { tenantKey: scope.tenantKey } }, { filters: false });
    assertOpenForImport({ closed: closed > 0 });
  }

  /**
   * The job's own check, before it reads a file and before each chunk it writes: the person who
   * started the session is still an active member of its household, and with their role today may
   * write to every account it imports into, none of them closed. The worker has no request, so
   * nothing else has checked since they asked. Everything is read from the database each time,
   * never from what this entity manager loaded for an earlier check.
   */
  private async startedByWriter(session: TransactionImportSession): Promise<boolean> {
    const appuserKey = keyOf(session.appuserKey, 'appuserKey');
    const tenantKey = keyOf(session.tenantKey, 'tenantKey');
    if (appuserKey === null || tenantKey === null) return false;
    const membership = await findActiveMembership(this.em, tenantKey, appuserKey, { refresh: true });
    if (!membership) return false;
    const keys = sessionAccountKeys(session);
    const writable = await writableAccountKeys(this.em, keys, { appuserKey, householdRole: membership.role, tenantKey });
    if (!keys.every((key) => writable.has(key))) return false;
    return (await this.em.count(Account, { accountKey: { $in: keys }, closed: true }, { filters: false })) === 0;
  }

  /** End a session its starter may no longer write through: its staged rows and its PDF go, and nothing is stored. */
  private async failForAccess(session: TransactionImportSession, correlationId: string, queueJobId: string): Promise<false> {
    session.status = SESSION_STATUS.FAILED;
    session.errorCode = ACCOUNT_ACCESS_ERROR;
    await this.em.nativeDelete(TransactionImportRow, { transactionImportSessionKey: bySession(session.transactionImportSessionKey) });
    await this.em.flush();
    if (session.format === 'pdf') await this.deleteFile(session);
    await backgroundOperationService.finishJob(correlationId, queueJobId, { errorCode: `${TRANSACTION_IMPORT_OPERATION}:${ACCOUNT_ACCESS_ERROR}`, stage: `${TRANSACTION_IMPORT_OPERATION}:${session.status}`, status: BackgroundOperationStatus.FAILED });
    return false;
  }

  /** Refuse an import into `accountId` before anything is spent on it (the PDF route's AI allowance). */
  async assertImportableAccount(scope: TransactionImportScope, accountId: number): Promise<void> {
    await this.writableAccount(scope, accountId);
  }
}

/**
 * A session's `errorCode` when the job refused it: the person who started it may no longer write
 * to one of its accounts (a share taken back, a role lowered, a membership ended, an account closed).
 * On a `failed` session nothing was written; on a `partial` one the commit stopped part way, and
 * `counts.imported` is what it wrote before.
 */
export const ACCOUNT_ACCESS_ERROR = 'account_access';

/** The accounts a session imports into: the one it was started on and those its file's accounts map to. */
function sessionAccountKeys(session: TransactionImportSession): number[] {
  const started = keyOf(session.accountKey, 'accountKey');
  return [...new Set([...(started === null ? [] : [started]), ...Object.values(session.accountMapping ?? {})])];
}

/** How the commit reads on its operation: the session's outcome, or for a one-step import the outcome it always reported. */
function operationStatusOf(session: TransactionImportSession, totals: CommitTotals): BackgroundOperationStatus {
  if (session.autoCommit && totals.failed > 0) return totals.imported > 0 || totals.skipped > 0 ? BackgroundOperationStatus.PARTIAL : BackgroundOperationStatus.FAILED;
  switch (session.status) {
    case SESSION_STATUS.FAILED:
      return BackgroundOperationStatus.FAILED;
    case SESSION_STATUS.PARTIAL:
      return BackgroundOperationStatus.PARTIAL;
    default:
      return BackgroundOperationStatus.SUCCEEDED;
  }
}

/** The reasons that come from the likely-duplicate match alone: rows that would otherwise be `new`. */
const LIKELY_MATCH_REASONS: ReadonlySet<transactionImport.ImportMatchReason> = new Set<transactionImport.ImportMatchReason>(['ambiguous', 'likely']);

/**
 * What a row imports as unless the person says otherwise. A one-step import commits without a
 * review, so a row flagged only by the likely-duplicate match, which no one has looked at and
 * which would otherwise be new, imports there, as it did before that match existed. Every other
 * duplicate (its id on the account, or a repeat of an earlier row of the file) keeps its default
 * and is skipped, a possible one that has the id of the transaction it is matched to included: the
 * same payment described otherwise would be stored twice. So is a row that sums up the file.
 */
function defaultDecision(session: TransactionImportSession, { bySharedId, isSummary, matched, status }: ClassifiedRow): null | transactionImport.ImportDecision {
  if (isSummary) return 'skip';
  const reason = transactionImport.matchReason(status, matched !== null);
  return session.autoCommit && !bySharedId && reason !== null && LIKELY_MATCH_REASONS.has(reason) ? 'import' : transactionImport.defaultDecision(status);
}

/** A row under the id its classification gave it, with what the commit has to know to settle it again. */
function identifiedAs(normalized: transactionImport.NormalizedImportRow, { externalId, renumbered }: ClassifiedRow): transactionImport.NormalizedImportRow {
  const { sharedIdentity } = normalized;
  return { ...normalized, externalId: externalId ?? normalized.externalId, ...(sharedIdentity && renumbered !== undefined ? { sharedIdentity: { ...sharedIdentity, renumbered } } : {}) };
}

function rowView(row: TransactionImportRow): TransactionImportRowView {
  const matched = row.matchedTransactionKey;
  const loaded = typeof matched?.transactionDate !== 'undefined' ? matched : null;
  const normalized = row.normalized;
  return {
    decision: (row.decision ?? null),
    error: row.error ?? null,
    id: row.transactionImportRowKey,
    matchedTransaction: matched ? { amount: loaded?.settlementAmount ?? null, date: loaded?.transactionDate?.toISOString() ?? null, description: loaded?.description ?? loaded?.descriptionDirty ?? null, id: matched.transactionKey } : null,
    matchReason: transactionImport.matchReason(row.status, matched !== null && matched !== undefined),
    normalized: normalized ? { amount: normalized.amount, categoryLabel: normalized.categoryLabel, currency: normalized.currency, date: normalized.date, description: normalized.description, merchant: normalized.merchant, sourceAccountLabel: normalized.sourceAccountLabel, transferAccountLabel: normalized.transferAccountLabel } : null,
    raw: row.raw,
    sourceRow: row.sourceRow,
    status: row.status,
    targetAccountId: keyOf(row.targetAccountKey, 'accountKey'),
  };
}

/** Per account, what one commit keeps of its file between chunks: its rows, whether its numbers started again, and beside which transactions of others. */
type CommittedFiles = Map<number, { isRestarted?: boolean; others?: string; rows?: SharedIdRow[] }>;

/**
 * Tells apart the sets of an account's transactions that the session did not write: how many, and the
 * sum of their keys. Scoped by the account the caller has locked. The two totals are taken apart, as
 * a join of rows written moments ago has no statistics to be planned by.
 */
async function otherTransactions(em: EntityManager, accountKey: number, sessionKey: number): Promise<string> {
  const [others] = await em.getConnection().execute<{ others: string }[]>(
    `select concat(held.count - written.count, ':', held.sum - written.sum) as others
     from (select count(*) as count, coalesce(sum(transaction_key), 0) as sum from "transaction" where account_key = ?) held,
       (select count(imported_transaction_key) as count, coalesce(sum(imported_transaction_key), 0) as sum
        from transaction_import_row where transaction_import_session_key = ? and target_account_key = ?) written`,
    [accountKey, sessionKey, accountKey],
    'all',
    em.getTransactionContext(),
  );
  if (!others) throw new Error('Missing transaction counts for import');
  return others.others;
}

/** The category a file category imports as, and whether the person chose it (`categoriesFor`). */
interface ImportCategory {
  category: Category;
  chosen: boolean;
}

/** A row being written, with the category its file category imports as. */
interface FileCategorizedRow extends ImportCategory {
  transaction: Transaction;
}

/**
 * Give rows being written the category their file category imports as, at high confidence
 * (`user_edit`), so learned categorization and enrichment leave it alone and a household rule
 * never changes it (rules skip the category of a row categorized by hand).
 *
 * A category the person mapped is theirs, as if they had chosen it for each row: the row is
 * reviewed, so it never reaches the review inbox, with a `categorized` entry in its history. Its
 * merchant is taught once the whole import is written (`learnChosenCategories`), never here. A
 * suggestion nobody confirmed stays one: the row waits in the inbox for the person to approve it.
 *
 * The choice is the importer's (the account owner's when the session has none), on rows of the
 * account owner's. The caller flushes the history entries.
 */
async function categorizeFromFile(tx: EntityManager, rows: readonly FileCategorizedRow[], importer: null | number): Promise<void> {
  const groups = new Map<string, { actorKey: number; category: Category; chosen: boolean; transactions: Transaction[] }>();
  for (const { category, chosen, transaction } of rows) {
    const actorKey = importer ?? keyOf(transaction.appuserKey, 'appuserKey');
    if (actorKey === null) continue;
    const key = `${actorKey}:${category.categoryKey}:${chosen}`;
    const group = groups.get(key) ?? { actorKey, category, chosen, transactions: [] };
    group.transactions.push(transaction);
    groups.set(key, group);
  }
  if (groups.size === 0) return;
  // The rows need their keys for their category and history.
  await tx.flush();
  for (const { actorKey, category, chosen, transactions } of groups.values()) {
    const wasReviewed = new Map(transactions.map((transaction) => [transaction.transactionKey, transaction.reviewed]));
    if (chosen) for (const transaction of transactions) transaction.reviewed = true;
    const previous = await applyUserCategorization(tx, { actor: getRef(tx, Appuser, actorKey), category, freshRows: true, transactions });
    if (!chosen) continue;
    for (const transaction of transactions) {
      const tenantKey = keyOf(transaction.tenantKey, 'tenantKey');
      if (tenantKey === null) continue;
      await TransactionAuditService.log(tx, {
        accountKey: keyOf(transaction.accountKey, 'accountKey'),
        actorAppuserKey: actorKey,
        actorType: TransactionAuditActorType.USER,
        appuserKey: keyOf(transaction.appuserKey, 'appuserKey') ?? actorKey,
        changes: {
          categoryKey: { from: previous.get(transaction.transactionKey)?.categoryKey ?? null, to: category.categoryKey },
          ...(wasReviewed.get(transaction.transactionKey) ? {} : { reviewed: { from: false, to: true } }),
        },
        eventType: TransactionAuditEventType.CATEGORIZED,
        source: 'transaction-import',
        tenantKey,
        transactionKey: transaction.transactionKey,
      }, { flush: false });
    }
  }
}
