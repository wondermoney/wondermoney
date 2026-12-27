import { Client } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import { addAccount, addPartner, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import { mockReq, mockRes } from '@app/__tests__/__helpers__/mock-request';
import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { DI } from '@app/database/di';
import { Account } from '@entity/Account';
import { Appuser } from '@entity/Appuser';
import { AppuserTenant, HouseholdRole } from '@entity/AppuserTenant';
import { BadRequestError } from '@utils/errors';

import { resolveTenantForRequest } from '../tenant';

vi.mock('@app/app', async () => ({ DI: (await import('@app/database/di')).DI }));

const db = useTestDatabase();

describe.each(['session', 'token'])('tenant resolution for a %s', (kind) => {
  async function setup() {
    const em = db.em();
    const home = await seedHousehold(em);
    const viewer = await addPartner(em, home, { role: HouseholdRole.VIEWER });
    const req = mockReq();
    req.user = viewer;
    if (kind === 'token') req.tenant = home.tenant;
    return { em, home, req, viewer };
  }

  it('checks the user and membership in one query and scopes accounts to the viewer', async () => {
    const { em, home, req } = await setup();
    await addAccount(em, home, { isPrivate: true });
    await seedHousehold(em);
    const next = vi.fn();
    const query = vi.spyOn(Client.prototype, 'query');
    try {
      await resolveTenantForRequest(req, mockRes(), next);

      expect(next).toHaveBeenCalledWith();
      expect(query).toHaveBeenCalledTimes(1);
    } finally {
      query.mockRestore();
    }
    expect(req.householdRole).toBe(HouseholdRole.VIEWER);
    expect(req.tenant?.tenantKey).toBe(home.tenant.tenantKey);
    const accounts = await DI.em.find(Account, {});
    expect(accounts.map((account) => account.accountKey)).toEqual([home.account.accountKey]);
  });

  it.each([{ deletedAt: new Date() }, { recordActive: false }])('rejects a user who became unavailable after authentication (%j)', async (change) => {
    const { em, req, viewer } = await setup();
    await em.nativeUpdate(Appuser, { appuserKey: viewer.appuserKey }, change);
    const next = vi.fn();

    await resolveTenantForRequest(req, mockRes(), next);

    expect(next).toHaveBeenCalledWith(expect.any(BadRequestError));
    expect(req.householdRole).toBeUndefined();
  });

  it('rejects a removed membership', async () => {
    const { em, req, viewer } = await setup();
    await em.nativeUpdate(AppuserTenant, { appuserKey: viewer }, { deletedAt: new Date() });
    const next = vi.fn();

    await resolveTenantForRequest(req, mockRes(), next);

    expect(next).toHaveBeenCalledWith(expect.any(BadRequestError));
  });
});

it('never falls back to another active membership for a token', async () => {
  const em = db.em();
  const home = await seedHousehold(em);
  const other = await seedHousehold(em);
  const req = Object.assign(mockReq(), { tenant: other.tenant, user: home.appuser });
  const next = vi.fn();

  await resolveTenantForRequest(req, mockRes(), next);

  expect(next).toHaveBeenCalledWith(expect.any(BadRequestError));
});
