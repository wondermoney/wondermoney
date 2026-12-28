import type { EntityManager } from '@mikro-orm/postgresql';

import { withTenantContext } from '@app/database/filters/tenant-filter';
import { isDemoSignInEnabled } from '@config/demo';
import { Account } from '@entity/Account';
import type { Appuser } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import { resolveDemoHousehold } from '@service/demo-data/demo-household';

export interface ExampleHousehold {
  appuserKey: number;
  tenantKey: number;
}

/**
 * The household a new person may look around in: the demo's, on a server that opened its demo
 * (`DEMO_SIGN_IN_ENABLED`) and seeded it. Null otherwise, and the apps then offer nothing.
 */
export async function findExampleHousehold(em: EntityManager): Promise<ExampleHousehold | null> {
  if (!isDemoSignInEnabled()) return null;
  const household = await resolveDemoHousehold(em);
  if (household.status === 'unavailable') return null;
  return { appuserKey: household.appuser.appuserKey, tenantKey: household.tenant.tenantKey };
}

/**
 * Whether the person still has nothing of their own to look at: their household has no account
 * they can see, which is when Home offers the ways in. Counted with the tenant filter armed, so
 * another member's private account is not given away by the answer.
 */
export async function isWithoutAccounts(em: EntityManager, person: Appuser): Promise<boolean> {
  const membership = await em.getRepository(AppuserTenant).getAppuserTenantByAppuser(person);
  if (!membership) return false;
  const { tenantKey } = membership.tenantKey;
  return withTenantContext(em, { appuserKey: person.appuserKey, tenantKey }, async (scoped) =>
    (await scoped.count(Account, { deletedAt: null, tenantKey: { tenantKey } })) === 0);
}

const REMEMBER_MS = 60_000;

/**
 * Whether there is an example household to offer, for the public `GET /v1/instance`, which anyone
 * may ask as often as they like: the answer is remembered for a minute, and calls that arrive
 * together share one lookup. A lookup that fails is not remembered. Only the offer reads this:
 * entering the example (`enterExampleHousehold`) looks the household up every time.
 */
export function exampleHouseholdOffer(find: () => Promise<unknown>): () => Promise<boolean> {
  let remembered: undefined | { answer: Promise<boolean>; until: number };
  return () => {
    if (remembered && Date.now() < remembered.until) return remembered.answer;
    const asked = { answer: find().then((household) => household !== null), until: Date.now() + REMEMBER_MS };
    remembered = asked;
    asked.answer.catch(() => {
      if (remembered === asked) remembered = undefined;
    });
    return asked.answer;
  };
}
