import type { Request, Response } from 'express';

import { accountActor } from '@service/account/account-access';
import { answerBankWait } from '@service/transaction/bank-wait.service';
import { listMatchCandidates } from '@service/transaction/match-suggestion.service';
import { keepBothTransactions, matchWithBankTransaction } from '@service/transaction/transaction-match.service';
import { zParse } from '@validators/parser';
import { bankBalanceAnswerRequestSchema, matchCandidatesRequestSchema, matchTransactionRequestSchema } from '@validators/transaction-match';

import { DI } from '../app';

/** `POST /v1/account/transaction/:transactionId/match`: the transaction and the bank's copy become one. */
export async function matchTransaction(req: Request, res: Response) {
  const { body: { bankTransactionId }, params: { transactionId } } = await zParse(matchTransactionRequestSchema, req);
  await matchWithBankTransaction(DI.em, accountActor(req), transactionId, bankTransactionId);
  return res.json({ transactionKey: transactionId });
}

/** `POST /v1/account/transaction/:transactionId/match/dismiss`: they are two payments; don't suggest the pair again. */
export async function dismissTransactionMatch(req: Request, res: Response) {
  const { body: { bankTransactionId }, params: { transactionId } } = await zParse(matchTransactionRequestSchema, req);
  await keepBothTransactions(DI.em, accountActor(req), transactionId, bankTransactionId);
  return res.json({ transactionKey: transactionId });
}

/**
 * `PUT /v1/account/transaction/:transactionId/bank-balance`: whether the bank's balance already has an entry
 * a person typed. `included: false` takes the answer back.
 */
export async function putBankBalanceAnswer(req: Request, res: Response) {
  const { body: { included }, params: { transactionId } } = await zParse(bankBalanceAnswerRequestSchema, req);
  await answerBankWait(DI.em, accountActor(req), transactionId, included);
  return res.json({ transactionKey: transactionId });
}

/** `GET /v1/account/transaction/:transactionId/match/candidates`: the bank's transactions a person may match it with. */
export async function getMatchCandidates(req: Request, res: Response) {
  const { params: { transactionId }, query: { limit, search } } = await zParse(matchCandidatesRequestSchema, req);
  return res.json({ candidates: await listMatchCandidates(DI.em, accountActor(req), transactionId, { limit, search }) });
}
