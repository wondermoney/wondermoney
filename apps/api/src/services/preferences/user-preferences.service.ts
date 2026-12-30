import { LockMode } from '@mikro-orm/core';
import type { EntityManager } from '@mikro-orm/postgresql';
import { type DashboardLayoutEntry, dashboardLayoutForGoals, offersFirstAnswer } from '@wondermoney/shared';

import { DI } from '@app/database/di';
import { Appuser } from '@entity/Appuser';
import { NotFoundError } from '@utils/errors';
import { type UserPreferences, userPreferencesSchema } from '@validators/preferences';

import { ONBOARDING_REQUIRED_FOR_USERS_CREATED_FROM } from '../../onboarding-version.js';

export const USER_PREFERENCES_ERROR = {
  USER_NOT_FOUND: 'USER_PREFERENCES_USER_NOT_FOUND',
} as const;

/**
 * Read and write the `appuser.preferences` document for one user.
 *
 * The document is always parsed through `userPreferencesSchema` on the way in
 * and out: reads merge in defaults for keys an older row does not have, and
 * writes drop anything the schema does not know. A patch is a read-modify-write
 * under a row lock so two settings changed at once cannot drop each other.
 *
 * The goals a person saves in onboarding also set their home layout
 * (`dashboardLayoutForGoals`) until onboarding ends; see `goalsLayoutApplies`.
 */
export class UserPreferencesService {
  private get em(): EntityManager {
    return this.injectedEm ?? DI.em;
  }

  constructor(private readonly injectedEm?: EntityManager) {}

  async getForAppuser(appuserKey: number): Promise<UserPreferences> {
    const appuser = await this.em.findOne(Appuser, { appuserKey });
    if (!appuser) throw new NotFoundError(USER_PREFERENCES_ERROR.USER_NOT_FOUND);
    return userPreferencesSchema.parse(appuser.preferences);
  }

  async patchForAppuser(appuserKey: number, patch: Partial<UserPreferences>): Promise<UserPreferences> {
    return this.em.transactional(async (tx) => {
      const appuser = await tx.findOne(Appuser, { appuserKey }, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!appuser) throw new NotFoundError(USER_PREFERENCES_ERROR.USER_NOT_FOUND);
      const current = userPreferencesSchema.parse(appuser.preferences);
      const next = userPreferencesSchema.parse({ ...current, ...patch });
      if (goalsLayoutApplies(appuser, current, patch)) {
        next.dashboardLayout = dashboardLayoutForGoals(next.onboardingGoals);
      }
      if (offersFirstAnswer(current.previewFeatures, current.onboardingGoals) && !offersFirstAnswer(next.previewFeatures, next.onboardingGoals)) {
        await tx.execute('update appuser_tenant set weekly_device_key = null where appuser_key = ? and weekly_device_key is not null', [appuserKey]);
      }
      appuser.preferences = next;
      await tx.flush();
      return next;
    });
  }
}

/**
 * Whether this patch sets the home layout from the onboarding goals. While onboarding is not
 * finished, the layout follows the goals: a goals save replaces the stored layout when it is still
 * empty or still exactly what the goals held before would set. A layout the person arranged
 * (anything else) is never touched, and a patch that sends its own layout wins. Once onboarding is
 * finished, or for an account that predates it (treated as finished, `controller/onboarding.ts`),
 * nothing changes: goals a device kept from an earlier onboarding are uploaded later and must not
 * rearrange that person's home. The result is an ordinary saved layout, so Customize home shows it
 * and can reset it.
 */
function goalsLayoutApplies(
  appuser: Appuser,
  current: UserPreferences,
  patch: Partial<UserPreferences>,
): boolean {
  if (patch.onboardingGoals === undefined || patch.dashboardLayout !== undefined) return false;
  const onboardingFinished =
    appuser.onboardingCompletedAt != null || appuser.createdAt < ONBOARDING_REQUIRED_FOR_USERS_CREATED_FROM;
  if (onboardingFinished) return false;
  return (
    current.dashboardLayout.length === 0 ||
    sameLayout(current.dashboardLayout, dashboardLayoutForGoals(current.onboardingGoals))
  );
}

function sameLayout(a: readonly DashboardLayoutEntry[], b: readonly DashboardLayoutEntry[]): boolean {
  const key = (layout: readonly DashboardLayoutEntry[]) =>
    layout.map((entry) => `${entry.id}:${entry.hidden ? 'hidden' : 'shown'}`).join(',');
  return key(a) === key(b);
}

export const userPreferencesService = new UserPreferencesService();
