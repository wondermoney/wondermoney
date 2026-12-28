import type { RequestHandler } from 'express';

import { requireAuth } from '@middleware/auth';
import { blockDemoMutation } from '@middleware/demo';
import { enterExampleHousehold, refuseExampleWrite } from '@middleware/example-household';
import { blockViewerWrite } from '@middleware/household';
import { productDataRateLimit } from '@middleware/rate-limit';
import { resolveTenantForRequest } from '@middleware/tenant';
import { assertTenantResolved } from '@middleware/tenant-scope';
import { getUser } from '@middleware/user';

/**
 * Named middleware stacks for the authorization model.
 *
 * Copy-pasted middleware arrays drift: a mount can silently lose tenant scoping, and with it
 * the fail-loud `assertTenantResolved` invariant. Expressing the stacks once means a deviation
 * is a visible, deliberate choice at the call site rather than a diff nobody reads.
 *
 * `authedTenant` — authenticated, tenant resolved and asserted, demo writes blocked, and a
 * household viewer's writes to shared data blocked.
 */
export const authedTenant = (limiter: () => RequestHandler = productDataRateLimit): RequestHandler[] => [
  requireAuth,
  limiter(),
  getUser,
  resolveTenantForRequest,
  assertTenantResolved,
  blockDemoMutation,
  blockViewerWrite,
];

/**
 * `authedTenant` without `blockDemoMutation`.
 *
 * Used only by `/v1/operations`, whose routes are read-only status polls that the demo
 * account must be able to perform. Named here rather than assembled inline at the mount so
 * the omission is a deliberate, greppable choice rather than something that reads like the
 * drift this module exists to prevent.
 */
export const readOnlyTenantGated = (limiter: () => RequestHandler = productDataRateLimit): RequestHandler[] => [
  requireAuth,
  limiter(),
  getUser,
  resolveTenantForRequest,
  assertTenantResolved,
];

/**
 * Example data for a person who has no account yet: signed in as themselves, reading the demo
 * household instead of their own. Only `/v1/example` uses it. There is no `getUser` or
 * `resolveTenantForRequest`: `enterExampleHousehold` puts the example's user and household on the
 * request, never the person's.
 */
export const exampleHouseholdReader = (limiter: () => RequestHandler = productDataRateLimit): RequestHandler[] => [
  requireAuth,
  limiter(),
  refuseExampleWrite,
  enterExampleHousehold,
  assertTenantResolved,
];
