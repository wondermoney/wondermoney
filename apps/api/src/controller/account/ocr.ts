import { jsonSchema } from 'ai';
import type { NextFunction, Request, Response } from 'express';

import { loadDotenv } from '@config/load-dotenv';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import { Currency } from '@entity/Currency';
import { TransactionMerchant } from '@entity/TransactionMerchant';
import { TransactionOCRImport, TransactionOCRImportStatus } from '@entity/TransactionOCRImport';
import { authedContext, authedUser } from '@middleware/authed-context';
import { accountActor, assertAccountWritable } from '@service/account/account-access';
import { aiCapabilities } from '@service/ai/ai-provider';
import { completeJson } from '@service/ai/complete-json';
import s3Service from '@service/storage/s3';
import { normalizeMerchantName } from '@service/transaction/merchant-normalization';
import { isMerchantListed } from '@service/transaction/merchant-visibility';
import { linkReceiptAttachment } from '@service/transaction/transaction-attachment.service';
import { transactionCreationService } from '@service/transaction/transaction-creation.service';
import { STORAGE_OCR_PREFIX } from '@utils/constants';
import { convertPDFToImage } from '@utils/documents';
import { BadRequestError, ConflictError, ERROR_CODE, FeatureDisabledError, InternalServerError, NotFoundError } from '@utils/errors';
import logger from '@utils/logger';
import { fromMimetypeToExtension } from '@utils/mimetype';
import {
  acceptTransactionOCRImportRequestSchema,
  createTransactionOCRImportRequestSchema,
  rejectTransactionOcrImportRequestSchema,
  transactionOCRModelOutputSchema,
} from '@validators/account';
import { zParse } from '@validators/parser';

import { DI } from '../../app.js';
loadDotenv();

const MAX_LLM_RESPONSE_LENGTH = 1024;

/**
 * What the vision model must return for a receipt. `additionalProperties: false` keeps it inside
 * OpenAI's strict structured-output rules; the controller validates the same shape with
 * `transactionOCRModelOutputSchema`, which also checks the date and length, and drops a currency that is not a code.
 */
const RECEIPT_RESPONSE_SCHEMA = jsonSchema({
  additionalProperties: false,
  properties: {
    settlementAmount: { type: 'number' },
    settlementCurrency: { description: 'The ISO 4217 code of the currency of the amount, such as EUR or USD. Empty when the receipt does not show which currency it is.', type: 'string' },
    transactionDate: { type: 'string' },
    transactionMerchantName: { type: 'string' },
  },
  required: ['settlementAmount', 'settlementCurrency', 'transactionDate', 'transactionMerchantName'],
  type: 'object',
});

export async function confirmTransactionOCRImportAndCreateTransaction(req: Request, res: Response, next: NextFunction) {
  const user = authedUser(req);
  const { tenantKey } = authedContext(req);
  const {
    body: {
      accountId,
      categoryIds,
      description,
      exchangeRate,
      notes,
      originalAmount,
      originalCurrencyId,
      settlementAmount,
      settlementCurrencyId,
      transactionDate,
      transactionMerchantId,
      transactionMerchantName,
      transactionTypeId,
    },
    params: { transactionOCRImportId },
  } = await zParse(acceptTransactionOCRImportRequestSchema, req);

  const transactionOCRImport = await DI.em.findOne(TransactionOCRImport, {
    appuserKey: req.user,
    transactionOCRImportKey: transactionOCRImportId,
  });
  if (!transactionOCRImport) {
    next(new NotFoundError('Transaction OCR import not found'));
    return;
  }
  if (transactionOCRImport.status !== TransactionOCRImportStatus.STARTED) {
    next(new ConflictError('Transaction OCR import has already been processed', processedCode(transactionOCRImport)));
    return;
  }

  const account = await DI.em.findOne(Account, {
    accountKey: accountId,
    deletedAt: undefined,
  });
  if (!account) {
    next(new NotFoundError('Account not found'));
    return;
  }
  await assertAccountWritable(DI.em, account, accountActor(req));

  // Atomically claim the import before creating the transaction so concurrent confirms or a
  // racing reject cannot produce duplicate transactions from the same receipt.
  const claimed = await DI.em.nativeUpdate(
    TransactionOCRImport,
    {
      appuserKey: req.user,
      status: TransactionOCRImportStatus.STARTED,
      transactionOCRImportKey: transactionOCRImportId,
    },
    {
      accountKey: account,
      status: TransactionOCRImportStatus.SUCCESS,
    },
  );
  if (claimed === 0) {
    next(new ConflictError('Transaction OCR import has already been processed'));
    return;
  }

  let transactionCreated = false;
  try {
    const transaction = await transactionCreationService.createTransaction({
      accountId,
      appuserKey: user.appuserKey,
      // Honour the user's chosen category (the transaction model is one-category-per-transaction, so the
      // first id wins).
      categoryId: categoryIds?.[0],
      description,
      // The user reviewed and confirmed the scanned values.
      enteredByHand: true,
      exchangeRate,
      notes,
      originalAmount,
      originalCurrencyId,
      settlementAmount,
      settlementCurrencyId,
      transactionDate,
      transactionMerchantId,
      transactionMerchantName,
      transactionTypeId,
    });
    transactionCreated = true;

    transactionOCRImport.transactionKey = transaction;
    transactionOCRImport.accountKey = account;
    transactionOCRImport.status = TransactionOCRImportStatus.SUCCESS;
    await DI.em.persist(transactionOCRImport).flush();

    // The scanned receipt becomes the transaction's first attachment, so the image the person
    // uploaded is where they expect it. Best-effort: the transaction is already created.
    if (transactionOCRImport.fileKey) {
      await linkReceiptAttachment({ key: transactionOCRImport.fileKey, tenantKey, transactionKey: transaction.transactionKey, uploadedByAppuserKey: user.appuserKey });
    }

    return res.sendStatus(201);
  } catch (err) {
    if (!transactionCreated) {
      try {
        await DI.em.nativeUpdate(
          TransactionOCRImport,
          {
            appuserKey: req.user,
            status: TransactionOCRImportStatus.SUCCESS,
            transactionKey: null,
            transactionOCRImportKey: transactionOCRImportId,
          },
          {
            accountKey: null,
            status: TransactionOCRImportStatus.STARTED,
          },
        );
      } catch (releaseError) { // no-excuse-ok: catch -- preserve the primary transaction creation error
        logger.warn({ error: releaseError instanceof Error ? releaseError.message : String(releaseError), transactionOCRImportId }, 'Could not release OCR import claim after transaction creation failed');
      }
    }
    next(err);
    return;
  }
}

export async function createTransactionOCRImport(req: Request, res: Response, next: NextFunction) {
  const user = authedUser(req);
  const { file } = await zParse(createTransactionOCRImportRequestSchema, req);

  const appuser = await DI.em.findOne(Appuser, { appuserKey: user.appuserKey });
  if (!appuser) {
    next(new InternalServerError('User not found'));
    return;
  }
  const appUserTenant = await DI.em.getRepository(AppuserTenant).getAppuserTenantByAppuser(user);
  if (!appUserTenant) {
    next(new InternalServerError("User doesn't have AppuserTenant"));
    return;
  }

  // Before storing anything: a server without a vision model cannot scan the receipt at all.
  if (!aiCapabilities().ocr) {
    next(new FeatureDisabledError('Receipt scanning'));
    return;
  }

  const transactionOCRImport = new TransactionOCRImport();
  transactionOCRImport.tenantKey = appUserTenant.tenantKey;
  transactionOCRImport.appuserKey = appuser;
  transactionOCRImport.fileUrl = '';
  transactionOCRImport.tokensSpent = 0;
  let saved = false;
  const save = async () => {
    await DI.em.persist(transactionOCRImport).flush();
    saved = true;
  };

  // Keeping a copy of the receipt is an audit trail, not a requirement: without file storage the
  // scan still runs and the import records no file. A stored file is recorded at once, before the
  // conversion and the model call: the record is how the retention purge finds and deletes the
  // file, so a request that fails or a server that restarts part-way never leaves one without it.
  if (s3Service.isEnabled()) {
    const fileExtension = fromMimetypeToExtension(file.mimetype);
    const fileKey = `${STORAGE_OCR_PREFIX}/transaction_ocr_${appuser.externalUserId}.${Date.now()}.${fileExtension}`;
    try {
      transactionOCRImport.fileUrl = await s3Service.uploadFile(s3Service.getFilesBucketName(), fileKey, file.buffer, file.mimetype);
    } catch (err) {
      next(new InternalServerError(`Error uploading file into storage. Error: ${err}`));
      return;
    }
    transactionOCRImport.fileKey = fileKey;
    try {
      await save();
    } catch (err) {
      // No record, so the file must not stay either.
      try {
        await s3Service.deleteObject(s3Service.getFilesBucketName(), fileKey);
      } catch (deleteError) { // no-excuse-ok: catch -- the save error is the one the person gets
        logger.warn({ error: deleteError instanceof Error ? deleteError.message : String(deleteError) }, 'A receipt without a record could not be removed from storage');
      }
      next(err);
      return;
    }
  }

  /**
   * A failed scan updates its record when one was saved (always, when a file was stored, for the
   * purge to delete it with); a scan with neither a file nor a saved record leaves nothing behind.
   */
  const recordFailure = async () => {
    if (!saved) return;
    transactionOCRImport.status = TransactionOCRImportStatus.FAILED;
    await save();
  };

  // Convert PDF to images if necessary
  let images: string[];
  let mimetype = file.mimetype;
  if (file.mimetype === 'application/pdf') {
    try {
      images = await convertPDFToImage(`data:application/pdf;base64,${file.buffer.toString('base64')}`);
      mimetype = 'image/png';
    } catch (err) {
      await recordFailure();
      next(new InternalServerError(`Error transforming PDF file into images. Error: ${err}`));
      return;
    }
  } else {
    images = [file.buffer.toString('base64')];
  }

  try {
    const { object, tokens } = await completeJson({
      feature: 'ocr',
      images: images.map((data) => ({ data, mediaType: mimetype })),
      schema: RECEIPT_RESPONSE_SCHEMA,
      schemaName: 'transaction_information',
      user: 'Extract the transaction information from the receipt image',
    });

    // The model's answer is kept as an audit trail, and the tokens it cost are recorded even when
    // the shape turns out to be wrong.
    transactionOCRImport.llmResponse = sanitizeLlmResponse(JSON.stringify(object));
    transactionOCRImport.tokensSpent = tokens.totalTokens;
    await save();

    const transactionInfo = transactionOCRModelOutputSchema.safeParse(object);
    if (!transactionInfo.success) {
      throw new BadRequestError('Answer returned from the model is invalid');
    }

    const currency = transactionInfo.data.settlementCurrency
      ? await DI.em.findOne(Currency, { code: transactionInfo.data.settlementCurrency })
      : undefined;
    const transactionMerchant = transactionInfo.data.transactionMerchantName
      ? await DI.em.findOne(TransactionMerchant, {
          deletedAt: undefined,
          normalizedName: normalizeMerchantName(transactionInfo.data.transactionMerchantName),
          tenantKey: appUserTenant.tenantKey,
        })
      : undefined;
    // Without a key when the member is not shown that merchant, as for a name the household does not have.
    const shownMerchant = transactionMerchant && (await isMerchantListed(appUserTenant.tenantKey.tenantKey, user.appuserKey, transactionMerchant.transactionMerchantKey)) ? transactionMerchant : undefined;
    const transactionInfoData = {
      settlementAmount: transactionInfo.data.settlementAmount,
      settlementCurrencyId: currency?.currencyKey,
      transactionDate: transactionInfo.data.transactionDate,
      transactionMerchantId: shownMerchant?.transactionMerchantKey,
      transactionMerchantName: transactionInfo.data.transactionMerchantName,
    };

    return res.json({
      transactionInfo: transactionInfoData,
      transactionOcrImportId: transactionOCRImport.transactionOCRImportKey,
    });
  } catch (err) {
    await recordFailure();
    next(err);
    return;
  }
}

export async function rejectTransactionOCRImport(req: Request, res: Response, next: NextFunction) {
  const {
    params: { transactionOCRImportId },
  } = await zParse(rejectTransactionOcrImportRequestSchema, req);

  const transactionOCRImport = await DI.em.findOne(TransactionOCRImport, {
    appuserKey: req.user,
    transactionOCRImportKey: transactionOCRImportId,
  });
  if (!transactionOCRImport) {
    next(new NotFoundError('Transaction OCR import not found'));
    return;
  }
  if (transactionOCRImport.status === TransactionOCRImportStatus.SUCCESS) {
    next(new ConflictError('Transaction OCR import has already been confirmed', processedCode(transactionOCRImport)));
    return;
  }
  if (transactionOCRImport.status === TransactionOCRImportStatus.FAILED) {
    return res.sendStatus(200);
  }

  const updated = await DI.em.nativeUpdate(
    TransactionOCRImport,
    {
      appuserKey: req.user,
      status: TransactionOCRImportStatus.STARTED,
      transactionOCRImportKey: transactionOCRImportId,
    },
    {
      status: TransactionOCRImportStatus.FAILED,
    },
  );
  if (updated === 0) {
    const current = await DI.em.findOne(
      TransactionOCRImport,
      {
        appuserKey: req.user,
        transactionOCRImportKey: transactionOCRImportId,
      },
      { refresh: true },
    );
    if (current?.status === TransactionOCRImportStatus.SUCCESS) {
      next(new ConflictError('Transaction OCR import has already been confirmed', processedCode(current)));
      return;
    }
  }
  return res.sendStatus(200);
}

export function sanitizeLlmResponse(response: null | string | undefined) {
  if (!response) {
    return undefined;
  }

  return response.slice(0, MAX_LLM_RESPONSE_LENGTH);
}

/**
 * Why a processed receipt can't be processed again. It counts as confirmed only once its transaction
 * is stored: until then the confirm that claimed it may still fail and release it.
 */
function processedCode(receipt: TransactionOCRImport) {
  return receipt.status === TransactionOCRImportStatus.SUCCESS && receipt.transactionKey ? ERROR_CODE.RECEIPT_ALREADY_CONFIRMED : ERROR_CODE.CONFLICT;
}
