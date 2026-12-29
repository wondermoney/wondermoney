import type { EntityManager } from '@mikro-orm/core';

import { type Appuser, AppuserAccountType } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import { type Tenant, TenantType } from '@entity/Tenant';
import { isDemoAccountEmail } from '@service/auth/demo-session';
import { isDemoCompanionProfile } from '@service/demo-data/demo-companion';
import { type DemoRefreshIdentityMissingReason, resolveDemoRefreshIdentity } from '@service/demo-data/demo-data-refresh-identity';

export type DemoHouseholdResolution =
  | { appuser: Appuser; companions: Appuser[]; status: 'found'; tenant: Tenant }
  | { reason: DemoHouseholdUnavailableReason; status: 'unavailable' };

export type DemoHouseholdUnavailableReason =
  | 'ambiguous-demo-identity'
  | 'auth-user-mismatch'
  | 'demo-household-shared'
  | DemoRefreshIdentityMissingReason;

/**
 * The seeded demo household, or why nobody may be shown it. Whoever hands it to a stranger (the
 * demo sign-in, the example household) goes through here, so it is only ever the fictional one:
 *
 * - there is exactly one active demo `Appuser` (account type `demo`, the canonical demo address)
 *   and exactly one active demo household it owns;
 * - the demo user belongs to that household only, with only the seeded companion allowed beside
 *   it, who belongs nowhere else either. A real person in it would have their data shown.
 */
export async function resolveDemoHousehold(em: EntityManager): Promise<DemoHouseholdResolution> {
  let identity: Awaited<ReturnType<typeof resolveDemoRefreshIdentity>>;
  try {
    identity = await resolveDemoRefreshIdentity(em);
  } catch {
    // More than one demo user, household or link, or a household owned by someone else.
    return { reason: 'ambiguous-demo-identity', status: 'unavailable' };
  }
  if (identity.status === 'missing') return { reason: identity.reason, status: 'unavailable' };

  const { appuser, tenant } = identity;
  if (
    appuser.accountType !== AppuserAccountType.DEMO ||
    tenant.tenantType !== TenantType.DEMO ||
    !isDemoAccountEmail(appuser.emailAddress)
  ) {
    return { reason: 'auth-user-mismatch', status: 'unavailable' };
  }

  const members = await em.find(AppuserTenant, { deletedAt: null, recordActive: true, tenantKey: tenant }, { populate: ['appuserKey'] });
  const companions = members.map((member) => member.appuserKey).filter((member) => member.appuserKey !== appuser.appuserKey);
  if (companions.length > 1 || companions.some((companion) => !isDemoCompanionProfile(companion))) {
    return { reason: 'demo-household-shared', status: 'unavailable' };
  }
  for (const member of [appuser, ...companions]) {
    if ((await em.count(AppuserTenant, { appuserKey: member, deletedAt: null, recordActive: true })) !== 1) {
      return { reason: 'demo-household-shared', status: 'unavailable' };
    }
  }
  return { appuser, companions, status: 'found', tenant };
}
