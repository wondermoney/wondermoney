import type { Request, Response } from 'express';

import { DI } from '@app/app';
import type { TenantContext } from '@app/database/filters/tenant-filter';
import { Appuser } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import { GoalType } from '@entity/Goal';
import { accountActor, assertTransactionWritable } from '@service/account/account-access';
import { recordGoalCreated, requestPlatform } from '@service/analytics/service-events.service';
import type { HeldAmount } from '@service/budget/budget-held';
import { type HeldInBudgetInput, loadHeldInBudget } from '@service/budget/budget-held.service';
import { GoalService, toGoalAccountLinkDto, toGoalFundingDto } from '@service/goal/goal.service';
import { getRef } from '@utils/em-helpers';
import { BadRequestError } from '@utils/errors';
import logger from '@utils/logger';
import {
  assignGoalMoneyRequestSchema,
  availableToAssignRequestSchema,
  createGoalRequestSchema,
  fundGoalTransactionRequestSchema,
  goalAccountLinkRequestSchema,
  goalActivityQueryRequestSchema,
  goalLeftToPayRequestSchema,
  goalParamsRequestSchema,
  listGoalsRequestSchema,
  moveGoalMoneyOutRequestSchema,
  undoGoalTransactionFundingRequestSchema,
  unlinkGoalAccountRequestSchema,
  updateGoalRequestSchema,
} from '@validators/goal';
import { zParse } from '@validators/parser';

type GoalRequest = Request & { user: { appuserKey: number; currencyKey: { currencyKey: number }; externalUserId: string } };

export async function archiveGoal(req: Request, res: Response) {
  const { params } = await zParse(goalParamsRequestSchema, req);
  const context = await getGoalContext(req);
  await getGoalService().archiveGoal({ ...context, goalKey: params.goalKey });
  return res.json({ goal: await readGoal(context, params.goalKey) });
}

export const deleteGoal = archiveGoal;

export async function assignGoalMoney(req: Request, res: Response) {
  const { body, params } = await zParse(assignGoalMoneyRequestSchema, req);
  const context = await getGoalContext(req);
  await getGoalService().assignMoneyToGoal({ ...context, amount: body.amount, currency: body.currency, goalKey: params.goalKey, note: body.note });
  return res.json(await getGoalService().getGoal({ ...context, goalKey: params.goalKey }));
}

export async function createGoal(req: Request, res: Response) {
  const { body } = await zParse(createGoalRequestSchema, req);
  const { user } = req as GoalRequest;
  const context = await getGoalContext(req);
  const isDebt = body.type === 'debt_paydown';
  // For debt goals the "target" is the balance to eliminate; default it from the current balance.
  const targetAmount = body.targetAmount ?? (isDebt ? body.currentBalance : undefined);
  if (targetAmount === undefined) throw new BadRequestError('A goal needs a target amount');
  const goal = await getGoalService().createGoal({
    annualInterestRateBps: percentToBps(body.annualInterestRatePercent),
    appuserKey: user.appuserKey,
    currencyKey: body.currencyId ? enforceUserCurrency(body.currencyId, user) : user.currencyKey.currencyKey,
    currentBalance: body.currentBalance,
    description: body.description,
    extraPayment: body.extraPayment,
    loanKey: body.loanKey ?? undefined,
    minimumPayment: body.minimumPayment,
    monthlyContributionTarget: body.monthlyContributionTarget,
    name: body.name,
    priority: body.priority,
    targetAmount,
    targetDate: body.targetDate ?? undefined,
    tenantKey: context.tenantKey,
    timeZone: body.timezone,
    type: isDebt ? GoalType.DEBT_PAYDOWN : GoalType.SAVE_UP,
  });
  await recordGoalCreated(DI.em, user, { platform: requestPlatform(req), type: isDebt ? 'debt_paydown' : 'save_up' });
  return res.status(201).json({ goal: await readGoal(context, goal.goalKey) });
}

export async function fundGoalTransaction(req: Request, res: Response) {
  const { body, params } = await zParse(fundGoalTransactionRequestSchema, req);
  // Paying a transaction from a goal changes what that transaction counts as.
  await assertTransactionWritable(DI.em, body.transactionKey, accountActor(req));
  const funding = await getGoalService().fundTransactionFromGoal({ ...(await getGoalContext(req)), amount: body.amount, goalKey: params.goalKey, transactionKey: body.transactionKey });
  return res.json({ funding: toGoalFundingDto(funding) });
}

export async function getAvailableToAssign(req: Request, res: Response) {
  const { query } = await zParse(availableToAssignRequestSchema, req);
  const { appuserKey, tenantKey } = await getGoalContext(req);
  const available = await getGoalService().getAvailableToAssignSummary({ appuserKey, currency: query.currency, tenantKey });
  // Reading changes nothing in the example household, as on its budget screen.
  const heldInBudget = await readHeldInBudget({ currency: available.currency, now: new Date(), startYear: !req.isExampleRequest, tenantKey, viewerAppuserKey: appuserKey });
  return res.json({ ...available, heldInBudget });
}

export async function getGoal(req: Request, res: Response) {
  const { params } = await zParse(goalParamsRequestSchema, req);
  const result = await getGoalService().getGoal({ ...(await getGoalContext(req)), goalKey: params.goalKey });
  return res.json(result);
}

export async function getGoalActivity(req: Request, res: Response) {
  const { params, query } = await zParse(goalActivityQueryRequestSchema, req);
  const result = await getGoalService().getGoalActivity({ ...(await getGoalContext(req)), goalKey: params.goalKey, householdRole: req.householdRole, limit: query.limit, offset: query.offset });
  return res.json(result);
}

export async function getGoalDebtStrategy(req: Request, res: Response) {
  const strategy = await getGoalService().getDebtStrategy(await getGoalContext(req));
  return res.json(strategy);
}

/** What goals can still pay toward one transaction. */
export async function getGoalLeftToPay(req: Request, res: Response) {
  const { query } = await zParse(goalLeftToPayRequestSchema, req);
  const left = await getGoalService().getLeftToPay({ ...(await getGoalContext(req)), householdRole: req.householdRole, transactionKey: query.transactionKey });
  return res.json(left);
}

export async function linkGoalAccount(req: Request, res: Response) {
  const { body, params } = await zParse(goalAccountLinkRequestSchema, req);
  const link = await getGoalService().linkGoalAccount({ ...(await getGoalContext(req)), accountKey: body.accountKey, goalKey: params.goalKey });
  return res.status(201).json({ link: toGoalAccountLinkDto(link) });
}

export async function listGoals(req: Request, res: Response) {
  const { query } = await zParse(listGoalsRequestSchema, req);
  const goals = await getGoalService().listGoals({ ...(await getGoalContext(req)), includeArchived: query.includeArchived });
  return res.json({ goals });
}

export async function moveGoalMoneyOut(req: Request, res: Response) {
  const { body, params } = await zParse(moveGoalMoneyOutRequestSchema, req);
  const context = await getGoalContext(req);
  await getGoalService().moveMoneyOutOfGoal({ ...context, amount: body.amount, currency: body.currency, goalKey: params.goalKey, note: body.note });
  return res.json(await getGoalService().getGoal({ ...context, goalKey: params.goalKey }));
}

export async function restoreGoal(req: Request, res: Response) {
  const { params } = await zParse(goalParamsRequestSchema, req);
  const context = await getGoalContext(req);
  await getGoalService().restoreGoal({ ...context, goalKey: params.goalKey });
  return res.json({ goal: await readGoal(context, params.goalKey) });
}

export async function undoGoalTransactionFunding(req: Request, res: Response) {
  const { params } = await zParse(undoGoalTransactionFundingRequestSchema, req);
  const input = { ...(await getGoalContext(req)), goalKey: params.goalKey, goalTransactionFundingKey: params.fundingKey };
  const transactionKey = await getGoalService().getFundedTransactionKey(input);
  // As paying does, it changes what the transaction counts as. The goal can have its money back after the account is deleted.
  if (transactionKey !== undefined) await assertTransactionWritable(DI.em, transactionKey, accountActor(req), { includeDeleted: true });
  const funding = await getGoalService().undoTransactionFunding(input);
  return res.json({ funding: toGoalFundingDto(funding) });
}

export const deleteGoalTransactionFunding = undoGoalTransactionFunding;

export async function unlinkGoalAccount(req: Request, res: Response) {
  const { params } = await zParse(unlinkGoalAccountRequestSchema, req);
  await getGoalService().unlinkGoalAccount({ ...(await getGoalContext(req)), accountKey: params.accountKey, goalKey: params.goalKey });
  return res.sendStatus(204);
}

export const deleteGoalAccount = unlinkGoalAccount;

export async function updateGoal(req: Request, res: Response) {
  const { body, params } = await zParse(updateGoalRequestSchema, req);
  const { user } = req as GoalRequest;
  const context = await getGoalContext(req);
  await getGoalService().updateGoal({
    ...context,
    annualInterestRateBps: body.annualInterestRatePercent !== undefined ? percentToBps(body.annualInterestRatePercent) : undefined,
    currencyKey: body.currencyId !== undefined ? enforceUserCurrency(body.currencyId, user) : undefined,
    currentBalance: body.currentBalance,
    description: body.description,
    extraPayment: body.extraPayment,
    goalKey: params.goalKey,
    loanKey: body.loanKey,
    minimumPayment: body.minimumPayment,
    monthlyContributionTarget: body.monthlyContributionTarget,
    name: body.name,
    priority: body.priority,
    targetAmount: body.targetAmount,
    targetDate: body.targetDate,
    timeZone: body.timezone,
    type: body.type !== undefined ? (body.type === 'debt_paydown' ? GoalType.DEBT_PAYDOWN : GoalType.SAVE_UP) : undefined,
  });
  return res.json({ goal: await readGoal(context, params.goalKey) });
}

function enforceUserCurrency(currencyId: number, user: GoalRequest['user']) {
  if (currencyId !== user.currencyKey.currencyKey) throw new BadRequestError('Goals must use the user currency');
  return currencyId;
}

async function getGoalContext(req: Request) {
  const { user } = req as GoalRequest;
  const appuserTenant = await DI.em.getRepository(AppuserTenant).getAppuserTenantByAppuser(getRef(DI.em, Appuser, user.appuserKey));
  if (!appuserTenant) throw new Error('Appuser tenant not found');
  return { appuserKey: user.appuserKey, tenantKey: appuserTenant.tenantKey.tenantKey };
}

function getGoalService() {
  return new GoalService(DI.em);
}

function percentToBps(percent?: number): number | undefined {
  return percent === undefined ? undefined : Math.round(percent * 100);
}

/** The goal as `GET /v1/goals/:goalKey` answers it: every write answers the goal it changed this way. */
async function readGoal(context: TenantContext, goalKey: number) {
  return (await getGoalService().getGoal({ ...context, goalKey })).goal;
}

/**
 * What budget categories hold, or null when it cannot be read. It is only information beside the
 * available amount, so its failure must not keep anyone from assigning money. Logged by name and
 * code: a database error's message quotes the statement with its amounts.
 */
async function readHeldInBudget(input: HeldInBudgetInput): Promise<HeldAmount | null> {
  try {
    return await loadHeldInBudget(DI.em, input);
  } catch (error) {
    const { code, name } = error as { code?: string; name?: string };
    logger.warn({ code, error: name ?? 'unknown', tenantKey: input.tenantKey }, 'Could not read what budget categories hold beside the money for goals');
    return null;
  }
}
