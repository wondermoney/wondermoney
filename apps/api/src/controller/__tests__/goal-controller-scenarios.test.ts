import { beforeEach, describe, expect, it, vi } from 'vitest';

import { entityFixture } from '@app/__tests__/__helpers__/entity-fixture';
import { mockReq } from '@app/__tests__/__helpers__/mock-request';
import { Currency } from '@entity/Currency';
import {
  assignGoalMoneyRequestSchema,
  createGoalRequestSchema,
  fundGoalTransactionRequestSchema,
  goalAccountLinkRequestSchema,
  goalActivityQueryRequestSchema,
  goalParamsRequestSchema,
  listGoalsRequestSchema,
  moveGoalMoneyOutRequestSchema,
  undoGoalTransactionFundingRequestSchema,
  unlinkGoalAccountRequestSchema,
  updateGoalRequestSchema,
} from '@validators/goal';

import { mockRes } from '../../__tests__/__helpers__/mock-request';

const mocked = vi.hoisted(() => ({
  appuserTenantRepo: { getAppuserTenantByAppuser: vi.fn() },
  goalService: {
    archiveGoal: vi.fn(),
    assignMoneyToGoal: vi.fn(),
    createGoal: vi.fn(),
    fundTransactionFromGoal: vi.fn(),
    getAvailableToAssign: vi.fn(),
    getAvailableToAssignSummary: vi.fn(),
    getFundedTransactionKey: vi.fn(),
    getGoal: vi.fn(),
    getGoalActivity: vi.fn(),
    linkGoalAccount: vi.fn(),
    listGoals: vi.fn(),
    moveMoneyOutOfGoal: vi.fn(),
    restoreGoal: vi.fn(),
    undoTransactionFunding: vi.fn(),
    unlinkGoalAccount: vi.fn(),
    updateGoal: vi.fn(),
  },
  loadHeldInBudget: vi.fn(),
  zParse: vi.fn(),
}));

vi.mock('@service/account/account-access', async (importOriginal) => (await import('@app/__tests__/__helpers__/account-access-double')).allAccountsWritable(await importOriginal()));
vi.mock('@validators/parser', () => ({ zParse: mocked.zParse }));
vi.mock('@app/app', () => ({ DI: { em: { getReference: vi.fn(), getRepository: vi.fn(() => mocked.appuserTenantRepo) } } }));
vi.mock('@service/budget/budget-held.service', () => ({ loadHeldInBudget: mocked.loadHeldInBudget }));
vi.mock('@service/goal/goal.service', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  GoalService: vi.fn(function GoalService() {
    return mocked.goalService;
  }),
}));

import { archiveGoal, assignGoalMoney, createGoal, fundGoalTransaction, getAvailableToAssign, getGoal, getGoalActivity, linkGoalAccount, listGoals, moveGoalMoneyOut, restoreGoal, undoGoalTransactionFunding, unlinkGoalAccount, updateGoal } from '../goal';

describe('goal controller scenarios', () => {
  beforeEach(() => {
    mocked.zParse.mockReset();
    mocked.appuserTenantRepo.getAppuserTenantByAppuser.mockReset();
    Object.values(mocked.goalService).forEach((fn) => fn.mockReset());
  });

  it('creates a goal with tenant/appuser context', async () => {
    mocked.zParse.mockResolvedValueOnce({ body: { currencyId: 3, name: 'Trip', targetAmount: 1000 } });
    mocked.appuserTenantRepo.getAppuserTenantByAppuser.mockResolvedValueOnce({ tenantKey: { tenantKey: 22 } });
    mocked.goalService.createGoal.mockResolvedValueOnce({ goalKey: 1 });
    mocked.goalService.getGoal.mockResolvedValueOnce({ goal: { goalKey: 1, name: 'Trip' }, summary: {} });
    const res = mockRes();
    res.status = vi.fn().mockReturnValue(res);
    await createGoal(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 3 }) } }), res);

    expect(mocked.zParse).toHaveBeenCalledWith(createGoalRequestSchema, expect.anything());
    expect(mocked.goalService.createGoal).toHaveBeenCalledWith(expect.objectContaining({ appuserKey: 11, currencyKey: 3, tenantKey: 22 }));
    // vi.fn().mockReturnValue returns `this` but the method is declared with `this: MockedFunction`, which the
    // unbound-method rule flags. The mock is a test double; lint suppresses it via a narrow allowlist.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    expect(res.status).toHaveBeenCalledWith(201);
    // The goal as the detail route reads it, not the stored row.
    expect(mocked.goalService.getGoal).toHaveBeenCalledWith({ appuserKey: 11, goalKey: 1, tenantKey: 22 });
    expect(res.json).toHaveBeenCalledWith({ goal: { goalKey: 1, name: 'Trip' } });
  });

  it('passes priority through on create and update', async () => {
    mocked.zParse
      .mockResolvedValueOnce({ body: { currencyId: 3, name: 'Trip', priority: 1, targetAmount: 1000 } })
      .mockResolvedValueOnce({ body: { currencyId: 2, name: 'New', priority: 2 }, params: { goalKey: 7 } });
    mocked.appuserTenantRepo.getAppuserTenantByAppuser.mockResolvedValue({ tenantKey: { tenantKey: 22 } });
    mocked.goalService.createGoal.mockResolvedValueOnce({ goalKey: 1 });
    mocked.goalService.updateGoal.mockResolvedValueOnce({ goalKey: 7 });
    mocked.goalService.getGoal.mockResolvedValue({ goal: { goalKey: 7 }, summary: {} });

    const createRes = mockRes();
    createRes.status = vi.fn().mockReturnValue(createRes);
    await createGoal(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 3 }) } }), createRes);
    const updateRes = mockRes();
    await updateGoal(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 2 }) } }), updateRes);

    expect(mocked.goalService.createGoal).toHaveBeenCalledWith(expect.objectContaining({ priority: 1 }));
    expect(mocked.goalService.updateGoal).toHaveBeenCalledWith(expect.objectContaining({ priority: 2 }));
  });

  it('routes goal list and detail actions through the service', async () => {
    mocked.zParse.mockResolvedValueOnce({ query: { includeArchived: false } }).mockResolvedValueOnce({ params: { goalKey: 1 } });
    mocked.appuserTenantRepo.getAppuserTenantByAppuser.mockResolvedValue({ tenantKey: { tenantKey: 22 } });
    mocked.goalService.listGoals.mockResolvedValueOnce([{ goalKey: 1 }]);
    mocked.goalService.getGoal.mockResolvedValueOnce({ goal: { goalKey: 1 } });

    await listGoals(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 55 }) } }), mockRes({ json: vi.fn() }));
    await getGoal(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 55 }) } }), mockRes({ json: vi.fn() }));

    expect(mocked.zParse).toHaveBeenNthCalledWith(1, listGoalsRequestSchema, expect.anything());
    expect(mocked.zParse).toHaveBeenNthCalledWith(2, goalParamsRequestSchema, expect.anything());
    expect(mocked.goalService.listGoals).toHaveBeenCalledWith({ appuserKey: 11, includeArchived: false, tenantKey: 22 });
    expect(mocked.goalService.getGoal).toHaveBeenCalledWith({ appuserKey: 11, goalKey: 1, tenantKey: 22 });
    expect(mocked.zParse).toHaveBeenCalledTimes(2);
  });

  it('rejects cross-currency goal creation and uses lazy service construction', async () => {
    mocked.zParse.mockResolvedValueOnce({ body: { currencyId: 99, name: 'Trip', targetAmount: 1000 } });
    mocked.appuserTenantRepo.getAppuserTenantByAppuser.mockResolvedValueOnce({ tenantKey: { tenantKey: 22 } });
    await expect(createGoal(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 3 }) } }), mockRes())).rejects.toThrow();
    expect(mocked.goalService.createGoal).not.toHaveBeenCalled();
  });

  it('updates, archives, assigns, moves, funds, and undoes through the service', async () => {
    mocked.zParse
      .mockResolvedValueOnce({ body: { currencyId: 2, name: 'New' }, params: { goalKey: 7 } })
      .mockResolvedValueOnce({ params: { goalKey: 7 } })
      .mockResolvedValueOnce({ body: { amount: 10 }, params: { goalKey: 7 } })
      .mockResolvedValueOnce({ body: { amount: 5 }, params: { goalKey: 7 } })
      .mockResolvedValueOnce({ body: { amount: 8, transactionKey: 99 }, params: { goalKey: 7 } })
      .mockResolvedValueOnce({ params: { fundingKey: 44, goalKey: 7 } });
    mocked.goalService.updateGoal.mockResolvedValueOnce({ goalKey: 7 });
    mocked.goalService.archiveGoal.mockResolvedValueOnce({ goalKey: 7 });
    mocked.goalService.assignMoneyToGoal.mockResolvedValueOnce({ assigned: true });
    mocked.goalService.moveMoneyOutOfGoal.mockResolvedValueOnce({ moved: true });
    const funding = { amount: 8, createdAt: new Date(0), currencyKey: { code: 'EUR' }, goalKey: { goalKey: 7 }, goalTransactionFundingKey: 44, transactionKey: { transactionKey: 99 } };
    mocked.goalService.fundTransactionFromGoal.mockResolvedValueOnce(funding);
    mocked.goalService.getFundedTransactionKey.mockResolvedValueOnce(99);
    mocked.goalService.undoTransactionFunding.mockResolvedValueOnce({ ...funding, reversedAt: new Date(1) });
    mocked.goalService.getGoal.mockResolvedValue({ goal: { goalKey: 7 }, summary: { availableAmount: 5 } });

    mocked.appuserTenantRepo.getAppuserTenantByAppuser.mockResolvedValue({ tenantKey: { tenantKey: 22 } });
    await updateGoal(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 2 }) } }), mockRes({ json: vi.fn() }));
    await archiveGoal(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 2 }) } }), mockRes({ json: vi.fn() }));
    const assignRes = mockRes({ json: vi.fn() });
    await assignGoalMoney(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 55 }) } }), assignRes);
    await moveGoalMoneyOut(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 55 }) } }), mockRes({ json: vi.fn() }));
    const fundRes = mockRes({ json: vi.fn() });
    const undoRes = mockRes({ json: vi.fn() });
    await fundGoalTransaction(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 55 }) } }), fundRes);
    await undoGoalTransactionFunding(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 55 }) } }), undoRes);

    expect(mocked.zParse).toHaveBeenNthCalledWith(1, updateGoalRequestSchema, expect.anything());
    expect(mocked.zParse).toHaveBeenNthCalledWith(2, goalParamsRequestSchema, expect.anything());
    expect(mocked.zParse).toHaveBeenNthCalledWith(3, assignGoalMoneyRequestSchema, expect.anything());
    expect(mocked.zParse).toHaveBeenNthCalledWith(4, moveGoalMoneyOutRequestSchema, expect.anything());
    expect(mocked.zParse).toHaveBeenNthCalledWith(5, fundGoalTransactionRequestSchema, expect.anything());
    expect(mocked.zParse).toHaveBeenNthCalledWith(6, undoGoalTransactionFundingRequestSchema, expect.anything());
    expect(mocked.goalService.updateGoal).toHaveBeenCalledWith(expect.objectContaining({ appuserKey: 11, currencyKey: 2, goalKey: 7, tenantKey: 22 }));
    expect(mocked.goalService.assignMoneyToGoal).toHaveBeenCalledWith(expect.objectContaining({ amount: 10, goalKey: 7 }));
    expect(mocked.goalService.moveMoneyOutOfGoal).toHaveBeenCalledWith(expect.objectContaining({ amount: 5, goalKey: 7 }));
    expect(mocked.goalService.fundTransactionFromGoal).toHaveBeenCalledWith(expect.objectContaining({ amount: 8, goalKey: 7, transactionKey: 99 }));
    expect(mocked.goalService.undoTransactionFunding).toHaveBeenCalledWith(expect.objectContaining({ goalKey: 7, goalTransactionFundingKey: 44 }));
    expect(assignRes.json).toHaveBeenCalledWith({ goal: { goalKey: 7 }, summary: { availableAmount: 5 } });
    const fundingDto = { amount: 8, createdAt: new Date(0), currencyCode: 'EUR', goalKey: 7, goalTransactionFundingKey: 44, transactionKey: 99 };
    expect(fundRes.json).toHaveBeenCalledWith({ funding: { ...fundingDto, reversedAt: null } });
    expect(undoRes.json).toHaveBeenCalledWith({ funding: { ...fundingDto, reversedAt: new Date(1) } });
  });

  it('restores an archived goal through the service', async () => {
    mocked.zParse.mockResolvedValueOnce({ params: { goalKey: 7 } });
    mocked.goalService.restoreGoal.mockResolvedValueOnce({ goalKey: 7, status: 'active' });
    mocked.goalService.getGoal.mockResolvedValueOnce({ goal: { goalKey: 7, status: 'active' }, summary: {} });

    mocked.appuserTenantRepo.getAppuserTenantByAppuser.mockResolvedValue({ tenantKey: { tenantKey: 22 } });
    const res = mockRes({ json: vi.fn() });
    await restoreGoal(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 2 }) } }), res);

    expect(mocked.zParse).toHaveBeenCalledWith(goalParamsRequestSchema, expect.anything());
    expect(mocked.goalService.restoreGoal).toHaveBeenCalledWith({ appuserKey: 11, goalKey: 7, tenantKey: 22 });
    expect(res.json).toHaveBeenCalledWith({ goal: { goalKey: 7, status: 'active' } });
  });

  it('links and unlinks goal accounts through the service', async () => {
    mocked.zParse.mockResolvedValueOnce({ body: { accountKey: 9 }, params: { goalKey: 1 } }).mockResolvedValueOnce({ params: { accountKey: 9, goalKey: 1 } });
    mocked.goalService.linkGoalAccount.mockResolvedValueOnce({ accountKey: { accountKey: 9, accountName: 'Savings' }, goalAccountLinkKey: 1, goalKey: { goalKey: 1 } });
    mocked.goalService.unlinkGoalAccount.mockResolvedValueOnce(undefined);

    mocked.appuserTenantRepo.getAppuserTenantByAppuser.mockResolvedValue({ tenantKey: { tenantKey: 22 } });
    const res = mockRes();
    res.status = vi.fn().mockReturnValue(res);
    res.sendStatus = vi.fn().mockReturnValue(res);
    await linkGoalAccount(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 2 }) } }), res);
    await unlinkGoalAccount(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 2 }) } }), res);

    expect(mocked.zParse).toHaveBeenNthCalledWith(1, goalAccountLinkRequestSchema, expect.anything());
    expect(mocked.zParse).toHaveBeenNthCalledWith(2, unlinkGoalAccountRequestSchema, expect.anything());
    expect(mocked.goalService.linkGoalAccount).toHaveBeenCalledWith(expect.objectContaining({ accountKey: 9, appuserKey: 11, goalKey: 1, tenantKey: 22 }));
    // eslint-disable-next-line @typescript-eslint/unbound-method
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ link: { accountKey: { accountKey: 9, accountName: 'Savings' }, goalAccountLinkKey: 1, goalKey: 1 } });
    // eslint-disable-next-line @typescript-eslint/unbound-method
    expect(res.sendStatus).toHaveBeenCalledWith(204);
  });

  it('gets goal activity with pagination', async () => {
    mocked.zParse.mockResolvedValueOnce({ params: { goalKey: 1 }, query: { limit: 25, offset: 0 } });
    mocked.goalService.getGoalActivity.mockResolvedValueOnce({ activities: [] });

    mocked.appuserTenantRepo.getAppuserTenantByAppuser.mockResolvedValue({ tenantKey: { tenantKey: 22 } });
    const res = mockRes({ json: vi.fn() });
    await getGoalActivity(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 2 }) } }), res);

    expect(mocked.zParse).toHaveBeenCalledWith(goalActivityQueryRequestSchema, expect.anything());
    expect(mocked.goalService.getGoalActivity).toHaveBeenCalledWith({ appuserKey: 11, goalKey: 1, limit: 25, offset: 0, tenantKey: 22 });
    expect(res.json).toHaveBeenCalledWith({ activities: [] });
  });

  it('gets available-to-assign for the current appuser/tenant, in the currency asked for, with what budgets hold of it', async () => {
    mocked.appuserTenantRepo.getAppuserTenantByAppuser.mockResolvedValueOnce({ tenantKey: { tenantKey: 22 } });
    mocked.zParse.mockResolvedValueOnce({ query: { currency: 'USD' } });
    mocked.goalService.getAvailableToAssignSummary.mockResolvedValueOnce({ availableToAssign: 350, currency: 'USD', isComplete: true, unconvertedAccounts: 0 });
    mocked.loadHeldInBudget.mockResolvedValueOnce({ amount: 300, isComplete: true });

    const res = mockRes({ json: vi.fn() });
    await getAvailableToAssign(Object.assign(mockReq(), { user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 2 }) } }), res);

    expect(mocked.goalService.getAvailableToAssignSummary).toHaveBeenCalledWith({ appuserKey: 11, currency: 'USD', tenantKey: 22 });
    expect(mocked.loadHeldInBudget).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ currency: 'USD', startYear: true, tenantKey: 22, viewerAppuserKey: 11 }));
    expect(res.json).toHaveBeenCalledWith({ availableToAssign: 350, currency: 'USD', heldInBudget: { amount: 300, isComplete: true }, isComplete: true, unconvertedAccounts: 0 });
  });

  it('starts no budget year for an example request, whose reads change nothing', async () => {
    mocked.appuserTenantRepo.getAppuserTenantByAppuser.mockResolvedValueOnce({ tenantKey: { tenantKey: 22 } });
    mocked.zParse.mockResolvedValueOnce({ query: {} });
    mocked.goalService.getAvailableToAssignSummary.mockResolvedValueOnce({ availableToAssign: 350, currency: 'USD', isComplete: true, unconvertedAccounts: 0 });
    mocked.loadHeldInBudget.mockResolvedValueOnce(null);

    await getAvailableToAssign(Object.assign(mockReq(), { isExampleRequest: true, user: { appuserKey: 11, currencyKey: entityFixture(Currency, { currencyKey: 2 }) } }), mockRes({ json: vi.fn() }));

    expect(mocked.loadHeldInBudget).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ startYear: false }));
  });
});
