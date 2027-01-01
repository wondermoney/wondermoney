import express from 'express';

import {
  confirmTransactionAttachment,
  confirmTransactionOCRImportAndCreateTransaction,
  createOfflineAccount,
  createTransaction,
  createTransactionAttachmentUploadUrl,
  createTransactionOCRImport,
  deleteAccount,
  deleteTransaction,
  deleteTransactionAttachment,
  deleteTransactions,
  getAccount,
  getAccountBalanceSeriesController,
  getAccountFinancialInstitutions,
  getAccountMetrics,
  getAccountOwnershipController,
  getAccounts,
  getAccountsCashflow,
  getAccountsForecast,
  getAccountSharesController,
  getAccountsMetrics,
  getAccountTransactions,
  getAccountTypes,
  getBalanceSeriesController,
  getCategorySpending,
  getCurrencies,
  getRecentTransactions,
  getS3PresignedUrlForCsvUpload,
  getTransactionAttachments,
  getTransactionHistory,
  getTransactionMerchantLogo,
  getTransactionMerchants,
  getTransactionReviewSummary,
  getTransactions,
  getTransactionTypes,
  getTransferPreview,
  previewAccountCsvImport,
  putAccountOwnershipController,
  putAccountSharesController,
  recalculateAccount,
  rejectTransactionOCRImport,
  reorderAccounts,
  startAccountCsvImport,
  updateAccount,
  updateTransaction,
  updateTransactionMerchant,
  updateTransactions,
} from '@controller/account';
import { getCreditCardStatementDetailHandler, getCreditCardStatementsHandler, getCreditCardSummariesHandler, putCreditCardSettings } from '@controller/account/credit-card';
import { setTransactionTags } from '@controller/tag';
import { dismissTransactionMatch, getMatchCandidates, matchTransaction, putBankBalanceAnswer } from '@controller/transaction-match';
import { getReimbursementSuggestions, getTransactionReimbursements, linkReimbursement, unlinkReimbursement } from '@controller/transaction-reimbursement';
import { removeTransactionSplits, setTransactionSplits } from '@controller/transaction-split';
import { requireWritableAccount, requireWritableTransaction } from '@middleware/account-access';
import { requireAiAllowance } from '@middleware/ai-allowance';
import { requireAiAllowed } from '@middleware/ai-enabled';
import { requireVerifiedEmailForAi } from '@middleware/email-verification';
import multerSingleFile from '@middleware/multer';
import { savedOnce } from '@middleware/request-key';
import { cacheJson, createResponseCache } from '@middleware/response-cache';

const router = express.Router();

/**
 * The reference lists (currencies, transaction and account types, institutions) are the same
 * for every household and their handlers read nothing from the request, so each is cached
 * under its own fixed name: one entry per route, whatever the query string, case or trailing
 * slash of the URL.
 */
const REFERENCE_TTL_MS = 24 * 60 * 60 * 1000;
const referenceCache = createResponseCache('account-reference', { maxBytes: 16 * 1024 * 1024, maxEntries: 4 });
const cacheReference = (name: string) => cacheJson(referenceCache, REFERENCE_TTL_MS, () => name);

router.get('/', getAccounts);
router.put('/order', reorderAccounts);
router.post('/offline', savedOnce(), createOfflineAccount);
router.get('/transaction/category-spending', getCategorySpending);
router.get('/transaction/review-summary', getTransactionReviewSummary);
router.patch('/transaction', updateTransactions);
router.delete('/transaction', deleteTransactions);
router.patch('/transaction/:transactionId', requireWritableTransaction, updateTransaction);
router.delete('/transaction/:transactionId', requireWritableTransaction, deleteTransaction);
router.get('/transaction/:transactionId/history', getTransactionHistory);
router.get('/transaction/:transactionId/transfer-preview', requireWritableTransaction, getTransferPreview);
router.put('/transaction/:transactionId/tags', requireWritableTransaction, setTransactionTags);
router.put('/transaction/:transactionId/splits', requireWritableTransaction, setTransactionSplits);
router.delete('/transaction/:transactionId/splits', requireWritableTransaction, removeTransactionSplits);
router.get('/transaction/:transactionId/match/candidates', getMatchCandidates);
router.post('/transaction/:transactionId/match', requireWritableTransaction, matchTransaction);
router.post('/transaction/:transactionId/match/dismiss', requireWritableTransaction, dismissTransactionMatch);
router.put('/transaction/:transactionId/bank-balance', requireWritableTransaction, putBankBalanceAnswer);
router.get('/transaction/:transactionId/reimbursements/suggestions', getReimbursementSuggestions);
router.get('/transaction/:transactionId/reimbursements', getTransactionReimbursements);
router.post('/transaction/:transactionId/reimbursements', requireWritableTransaction, linkReimbursement);
router.delete('/transaction/:transactionId/reimbursements/:reimbursementId', requireWritableTransaction, unlinkReimbursement);
router.get('/transaction', getTransactions);
router.get('/metrics', getAccountsMetrics);
router.get('/currencies', cacheReference('currencies'), getCurrencies);
router.get('/transaction-types', cacheReference('transaction-types'), getTransactionTypes);
router.get('/transaction-merchants', getTransactionMerchants);
router.patch('/transaction-merchants/:merchantId', updateTransactionMerchant);
router.get('/transaction-merchants/:merchantId/logo', getTransactionMerchantLogo);
router.get('/financial-institutions', cacheReference('financial-institutions'), getAccountFinancialInstitutions);
router.get('/account-types', cacheReference('account-types'), getAccountTypes);
router.post('/transaction/ocr', requireVerifiedEmailForAi, requireAiAllowed('ocr'), requireAiAllowance('ocr'), multerSingleFile, createTransactionOCRImport);
router.put('/transaction/ocr/:transactionOCRImportId/confirm', confirmTransactionOCRImportAndCreateTransaction);
router.put('/transaction/ocr/:transactionOCRImportId/reject', rejectTransactionOCRImport);
router.post('/transaction/:transactionId/attachments/upload-url', requireWritableTransaction, createTransactionAttachmentUploadUrl);
router.post('/transaction/:transactionId/attachments', requireWritableTransaction, confirmTransactionAttachment);
router.get('/transaction/:transactionId/attachments', getTransactionAttachments);
router.delete('/transaction/:transactionId/attachments/:attachmentId', requireWritableTransaction, deleteTransactionAttachment);
router.get('/cashflow', getAccountsCashflow);
router.get('/forecast', getAccountsForecast);
router.get('/balance-series', getBalanceSeriesController);
router.get('/credit-cards', getCreditCardSummariesHandler);
router.patch('/:accountId', requireWritableAccount, updateAccount);
router.delete('/:accountId', requireWritableAccount, deleteAccount);
router.get('/:accountId/metrics', getAccountMetrics);
router.get('/:accountId/balance-series', getAccountBalanceSeriesController);
router.put('/:accountId/credit-card', requireWritableAccount, putCreditCardSettings);
router.get('/:accountId/statements', getCreditCardStatementsHandler);
router.get('/:accountId/statements/:statementDate', getCreditCardStatementDetailHandler);
router.get('/:accountId/shares', getAccountSharesController);
router.put('/:accountId/shares', putAccountSharesController);
router.get('/:accountId/ownership', getAccountOwnershipController);
router.put('/:accountId/ownership', putAccountOwnershipController);
router.post('/:accountId/recalculate', requireWritableAccount, recalculateAccount);
router.get('/:accountId/recent-transactions', getRecentTransactions);
router.get('/:accountId/transaction', getAccountTransactions);
router.post('/:accountId/transaction/upload', requireWritableAccount, getS3PresignedUrlForCsvUpload);
router.post('/:accountId/transaction/import/preview', requireWritableAccount, previewAccountCsvImport);
router.post('/:accountId/transaction/import', requireWritableAccount, startAccountCsvImport);
router.post('/:accountId/transaction', requireWritableAccount, savedOnce({ savedBy: 'service' }), createTransaction);
router.get('/:accountId', getAccount);

export default router;
