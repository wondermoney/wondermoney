import { type AnalyticsImportFailureReason, transactionImport } from '@wondermoney/shared';
import type { NextFunction, Request, Response } from 'express';

import { loadDotenv } from '@config/load-dotenv';
import { Account } from '@entity/Account';
import { authedContext } from '@middleware/authed-context';
import { modelAccess } from '@middleware/email-verification';
import { resolveAccountCsvImportFormat } from '@service/account/account-csv-import-format';
import { getLimitedCsvObjectBuffer, SpreadsheetBusyError, validateCsvObjectKey } from '@service/account/csv-upload-boundary.service';
import { spendAiAllowance } from '@service/ai/ai-allowance.service';
import { importReadFailureReason, logImportReadFailure } from '@service/analytics/import-diagnostics';
import s3Service from '@service/storage/s3';
import { assertOpenForImport } from '@service/transaction-import/import-account';
import { previewImportFile } from '@service/transaction-import/import-preview.service';
import { noteStatementPreview } from '@service/transaction-import/import-recovery';
import { TransactionImportService } from '@service/transaction-import/transaction-import.service';
import { BadRequestError, ERROR_CODE, type ErrorCode, NotFoundError } from '@utils/errors';
import { getAccountPresignedUrlForUploadRequestSchema, previewAccountCsvImportRequestSchema, startAccountCsvImportRequestSchema } from '@validators/account';
import { zParse } from '@validators/parser';

import { DI } from '../../app.js';
loadDotenv();

/*
 * Who may import into an account is the route's `requireWritableAccount` guard
 * (`services/account/account-access.ts`): its owner, any member on a shared account, and a member
 * a private account is shared with for writing. The lookups here are by household only; the
 * tenant filter keeps another member's private account out of them.
 */
export async function getS3PresignedUrlForCsvUpload(req: Request, res: Response, next: NextFunction) {
  const { tenant } = authedContext(req);
  const {
    params: { accountId },
  } = await zParse(getAccountPresignedUrlForUploadRequestSchema, req);
  const account = await DI.em.findOne(
    Account,
    { accountKey: accountId, deletedAt: undefined, tenantKey: tenant },
    { populate: ['accountFinancialInstitutionKey'] },
  );
  if (!account) {
    next(new NotFoundError('Account not found'));
    return;
  }
  assertOpenForImport(account);
  // Every account can import: one at a supported bank reads that bank's statement export, any other
  // (unsupported bank, or a manual account with no institution) reads the generic CSV format.
  const institutionName = account.accountFinancialInstitutionKey?.name;
  const importFormat = resolveAccountCsvImportFormat(institutionName);
  const { key, presignedUrl } = await s3Service.generatePresignedUrlForAccountCsv(accountId, institutionName || 'generic');
  return res.json({ csvImportFormat: importFormat.format, isSupportedBank: importFormat.format === 'bank', key, presignedUrl });
}

/**
 * The one-step import: a statement read by its bank's parser or with the columns the person
 * confirmed runs as a staged session that commits itself with the default decisions (new rows in,
 * duplicates out), so it resumes like any staged import. The file, not the account, decides the
 * format: an OFX/QFX file is read by the OFX adapter, a CAMT.053 export by the CAMT.053 adapter, a
 * QIF file by the QIF adapter, a YNAB register export by the YNAB adapter, an Actual Budget export
 * by the Actual adapter, and the older WonderMoney CSV template (with `internalTransactionId` and
 * `transactionTypeKey` columns) by its own. Anything else is a statement. A file that names one
 * account imports into this one; one that names several is not committed, and waits for its
 * accounts to be mapped.
 */
export async function startAccountCsvImport(req: Request, res: Response, next: NextFunction) {
  const { appuserKey, tenant, tenantKey } = authedContext(req);
  const {
    body: { fileName, key, mapping },
    params: { accountId },
  } = await zParse(startAccountCsvImportRequestSchema, req);
  const normalizedAccountId = typeof accountId === 'number' ? accountId : Number.parseInt(accountId, 10);
  const account = await DI.em.findOne(
    Account,
    { accountKey: normalizedAccountId, deletedAt: undefined, tenantKey: tenant },
    { populate: ['accountFinancialInstitutionKey'] },
  );
  if (!account) {
    next(new NotFoundError('Account not found'));
    return;
  }
  if (!validateCsvObjectKey({ key, maxLength: 170, prefix: `account-${normalizedAccountId}-` })) {
    next(new BadRequestError('Invalid CSV object key'));
    return;
  }
  // The client uploads the same way for every format; the file's own content picks the reader.
  let format: transactionImport.ImportFormat = 'statement';
  try {
    format = transactionImport.detectImportFormat(new Uint8Array(await getLimitedCsvObjectBuffer({ bucket: s3Service.getAccountCsvBucketName(), key })));
  } catch {
    // The worker reports an unreadable file; the statement path below keeps its own behaviour.
  }
  const session = await new TransactionImportService(DI.em, { enqueue: req.enqueue }).create({ appuserKey, householdRole: req.householdRole, tenantKey }, { accountId: normalizedAccountId, autoCommit: true, fileName, format, key, options: mapping ? { mapping } : undefined });
  return res.status(202).json({ correlationId: session.correlationId, importId: session.id, status: 'queued' });
}

/**
 * How the uploaded file reads before anything is imported: which columns were found (by the bank's
 * parser, by their names, or by the model), how many transactions, over which dates, and the first
 * few. With a `mapping`, the file read the way the person corrected it. The import then takes the
 * same mapping, so what was previewed is what is stored. `aiNotUsedReason` is set when the model
 * would have been asked for the columns but was not; the same `key` can be read again afterwards.
 * `format` is the format the import will read the file with, whatever its name: one other than
 * `statement` and `generic-csv` has no columns to preview, so its rows are left to the review.
 */
export async function previewAccountCsvImport(req: Request, res: Response, next: NextFunction) {
  const { tenant } = authedContext(req);
  const {
    body: { key, mapping },
    params: { accountId },
  } = await zParse(previewAccountCsvImportRequestSchema, req);
  const account = await DI.em.findOne(
    Account,
    { accountKey: accountId, deletedAt: undefined, tenantKey: tenant },
    { populate: ['accountFinancialInstitutionKey', 'currencyKey'] },
  );
  if (!account) {
    next(new NotFoundError('Account not found'));
    return;
  }
  assertOpenForImport(account);
  if (!validateCsvObjectKey({ key, maxLength: 170, prefix: `account-${accountId}-` })) {
    next(new BadRequestError('Invalid CSV object key'));
    return;
  }
  await noteStatementPreview(DI.em, authedContext(req), new Date());
  const importFormat = resolveAccountCsvImportFormat(account.accountFinancialInstitutionKey?.name);
  let buffer: Buffer;
  try {
    buffer = await getLimitedCsvObjectBuffer({ bucket: s3Service.getAccountCsvBucketName(), key });
  } catch (error) {
    next(unreadablePreview(error, 'storage'));
    return;
  }
  try {
    const preview = await previewImportFile(DI.em, {
      accountCurrency: account.currencyKey.code,
      bankName: importFormat.format === 'bank' ? importFormat.bankName : undefined,
      buffer,
      language: req.user?.language,
      mapping,
      model: { ...modelAccess(req, 'csvMapping'), spend: () => spendAiAllowance(DI.em, tenant.tenantKey, 'csvMapping') },
    });
    res.json(preview);
  } catch (error) {
    // No spreadsheet reader free: a 429 the person can retry, not an unreadable file.
    if (error instanceof SpreadsheetBusyError) {
      next(error);
      return;
    }
    next(unreadablePreview(error));
  }
}

/** The preview's error code for each class of file it could not read; any other class is a plain `bad_request`. */
const PREVIEW_ERROR_CODES: Partial<Record<AnalyticsImportFailureReason, ErrorCode>> = {
  columns_not_found: ERROR_CODE.IMPORT_FILE_COLUMNS_NOT_FOUND,
  size_limit: ERROR_CODE.IMPORT_FILE_TOO_LARGE,
  storage: ERROR_CODE.IMPORT_FILE_UNAVAILABLE,
  too_many_columns: ERROR_CODE.IMPORT_FILE_TOO_MANY_COLUMNS,
  too_many_rows: ERROR_CODE.IMPORT_FILE_TOO_MANY_ROWS,
  unreadable: ERROR_CODE.IMPORT_FILE_UNREADABLE,
  unsupported_file: ERROR_CODE.IMPORT_FILE_UNSUPPORTED,
};

/** Logs why the preview could not read a file, and answers the client with the class as its code. */
function unreadablePreview(error: unknown, fallback?: AnalyticsImportFailureReason): BadRequestError {
  const reason = importReadFailureReason(error, fallback);
  logImportReadFailure({ format: 'statement', kind: 'transactions', reason });
  // BadRequestError logs its message. Parser and storage errors can quote a row or object name.
  return new BadRequestError('Could not read the file', PREVIEW_ERROR_CODES[reason]);
}
