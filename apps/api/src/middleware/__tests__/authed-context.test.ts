import { describe, expect, it } from 'vitest';

import { entityFixture } from '@app/__tests__/__helpers__/entity-fixture';
import { mockReq } from '@app/__tests__/__helpers__/mock-request';
import { Appuser } from '@entity/Appuser';
import { Tenant } from '@entity/Tenant';
import { authedContext, authedUser } from '@middleware/authed-context';

const user = entityFixture(Appuser, { appuserKey: 42 });
const tenant = entityFixture(Tenant, { tenantKey: 7 });

describe('authed context', () => {
  it('returns the user and tenant when the middleware populated them', () => {
    const context = authedContext(Object.assign(mockReq(), { tenant, user }));
    expect(context.appuserKey).toBe(42);
    expect(context.tenantKey).toBe(7);
    expect(context.user).toBe(user);
    expect(context.tenant).toBe(tenant);
  });

  it('raises 401 for a missing user, preserving the handlers\' existing contract', () => {
    // The handlers already returned 401 here and a test asserts it. A mechanical refactor
    // must not turn an ordinary expired session into a Sentry-paging 500.
    expect(() => authedContext(Object.assign(mockReq(), { tenant }))).toThrow(expect.objectContaining({ status: 401 }));
  });

  it('fails loudly when the route is not behind resolveTenantForRequest', () => {
    expect(() => authedContext(Object.assign(mockReq(), { user }))).toThrow(/not behind `resolveTenantForRequest`/);
  });

  it('raises 500 for a missing tenant — our wiring bug, not bad credentials', () => {
    // The caller cannot fix this by re-authenticating. `assertTenantResolved` agrees.
    expect(() => authedContext(Object.assign(mockReq(), { user }))).toThrow(expect.objectContaining({ status: 500 }));
  });

  it('authedUser allows a tenant-less route', () => {
    // Account deletion is authenticated but deliberately not tenant-gated.
    expect(authedUser(Object.assign(mockReq(), { user }))).toBe(user);
    expect(() => authedUser(Object.assign(mockReq(), {}))).toThrow(expect.objectContaining({ status: 401 }));
  });
});
