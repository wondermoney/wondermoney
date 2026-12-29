import type { NextFunction, Request, Response } from 'express';

import { DI } from '@app/app';
import { withTenantContext } from '@app/database/filters/tenant-filter';
import { Appuser } from '@entity/Appuser';
import { HouseholdRole } from '@entity/AppuserTenant';
import { Tenant } from '@entity/Tenant';
import { type ExampleHousehold, findExampleHousehold, isWithoutAccounts } from '@service/demo-data/example-household.service';
import { withInventedNames } from '@service/demo-data/example-names';
import { ERROR_CODE, ForbiddenError, NotFoundError } from '@utils/errors';

/**
 * Example data, for a person who has just signed up and has no account yet: the demo household,
 * read through their own session under `/v1/example`.
 *
 * The path is the only way to ask for it, so a request that names a normal route can only ever
 * read the person's own household and one that names this path can only ever read the example. The
 * two never share a request, a URL or an EntityManager.
 *
 * What stays out: any method but GET and any route that is not listed in `routes/v1/example.ts`
 * (`EXAMPLE_READ_ONLY`), personal API tokens (`api-token-policy.ts`), a household that has an
 * account, and a server without a demo (`EXAMPLE_UNAVAILABLE`). Looking around records nothing
 * about the person: `getUser`, which notes the day they were last here, is not in this stack.
 */
export function refuseExampleWrite(req: Request, _res: Response, next: NextFunction): void {
  if (req.method === 'GET') next();
  else refuseOutsideExample(req, _res, next);
}

/** The last thing on the example's router: whatever is not a route of its own is refused. */
export function refuseOutsideExample(_req: Request, _res: Response, next: NextFunction): void {
  next(new ForbiddenError('Example data can only be looked at.', ERROR_CODE.EXAMPLE_READ_ONLY));
}

/**
 * Turn the request into one by the example household's viewer. From here on `req.user` and
 * `req.tenant` are the example's, on a fresh EntityManager with an empty identity map and the
 * tenant filter armed for it, and the person's own session is off the request: a handler could
 * not reach their household if it tried.
 */
export async function enterExampleHousehold(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const example = await exampleFor(req);
    if (!example) {
      next(new NotFoundError('There is no example data to look at.', ERROR_CODE.EXAMPLE_UNAVAILABLE));
      return;
    }
    await withTenantContext(DI.em, example, async (em) => {
      req.user = await em.findOneOrFail(Appuser, { appuserKey: example.appuserKey });
      req.tenant = await em.findOneOrFail(Tenant, { tenantKey: example.tenantKey });
      req.householdRole = HouseholdRole.VIEWER;
      req.isExampleRequest = true;
      delete req.authUser;
      // Never kept by a browser or a proxy, beside or instead of the person's own data.
      res.setHeader('Cache-Control', 'private, no-store');
      const json = res.json.bind(res);
      res.json = (body: unknown) => json(withInventedNames(body));
      next();
    });
  } catch (error) {
    next(error);
  }
}

async function exampleFor(req: Request): Promise<ExampleHousehold | null> {
  if (!req.authUser?.user.id) return null;
  const person = await DI.em.findOne(Appuser, { deletedAt: null, externalUserId: req.authUser.user.id, recordActive: true });
  if (!person || !(await isWithoutAccounts(DI.em, person))) return null;
  return findExampleHousehold(DI.em);
}
