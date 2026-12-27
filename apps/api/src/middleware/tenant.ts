import type { NextFunction, Request, Response } from 'express';

import { DI } from '@app/app';
import { setTenantContext } from '@app/database/filters/tenant-filter';
import { AppuserTenant } from '@entity/AppuserTenant';
import { authedUser } from '@middleware/authed-context';
import { ERROR } from '@utils/constants';
import { BadRequestError } from '@utils/errors';
import logger from '@utils/logger';

async function getTenantForRequest(req: Request) {
  // The membership query rechecks that the user loaded by getUser is still active and
  // not deleted. A personal API token must also match its original household.
  const appuser = authedUser(req);
  const appuserTenant = await DI.em.getRepository(AppuserTenant).getAppuserTenantByAppuser(appuser, req.tenant);
  if (!appuserTenant) {
    logger.error(`Tenant not found for appuserKey: ${appuser.appuserKey}`);
    throw new BadRequestError(ERROR.AUTH.INVALID_USER);
  }

  req.tenant = appuserTenant.tenantKey;
  req.householdRole = appuserTenant.role;
}

/**
 * Resolve `req.tenant` and `req.householdRole` for the authenticated user and arm the tenant
 * filter on the request EM.
 */
export async function resolveTenantForRequest(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.tenant || !req.householdRole) {
      await getTenantForRequest(req);
    }
    // Stamp the tenant context onto the request EM so the global
    // tenant filter engages (scope-when-present). Without this the filter is a no-op.
    if (req.tenant && req.user) {
      setTenantContext(DI.em, { appuserKey: req.user.appuserKey, tenantKey: req.tenant.tenantKey });
    }
    next();
  } catch (error) {
    next(error);
  }
}
