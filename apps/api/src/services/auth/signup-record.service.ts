import { IsolationLevel } from '@mikro-orm/core';
import type { AnalyticsReferrerClass } from '@wondermoney/shared';
import { z } from 'zod';

import { DI } from '@app/database/di';
import type { AnalyticsVisitorAliasPayload } from '@app/jobs/analytics-visitor-alias.queue';
import { AnalyticsOutbox } from '@entity/AnalyticsOutbox';
import { Appuser, AppuserAccountType, SupportedLanguages } from '@entity/Appuser';
import { LANDING_VISITOR_ID_PATTERN } from '@service/analytics/analytics-ids';
import { analyticsOutboxRowProperties, isAnalyticsOutboxEnabled } from '@service/analytics/analytics-outbox.service';
import { type AnalyticsPlatform, analyticsSignInMethod } from '@service/analytics/service-events.service';
import { claimFirstAccount } from '@service/auth/instance-admin.service';
import { ERROR } from '@utils/constants';
import logger from '@utils/logger';

const SIGNUP_EVENT_ID_PREFIX = 'signup.v1:';
const externalUserIdSchema = z.guid().brand<'ExternalUserId'>();

export type SignupRecordInput = Readonly<{
  /**
   * Whether the identity provider put this person in an admin group, when its groups decide
   * (`OIDC_ADMIN_GROUPS`; `signupAdminFromGroups`). Null or absent when they don't: the first
   * account on the instance is then its admin, and every later one is a regular account.
   */
  admin?: boolean | null;
  /** The country the sign-up came from (`signup-country.ts`), kept only while analytics delivery is on. */
  country?: null | string;
  email: string;
  externalUserId: string;
  firstName?: string;
  /** Whether the person reached sign-up from the shared demo account. */
  fromDemo?: boolean;
  /** The landing tool or list route id the signup came from, sent only with analytics consent. */
  landingSource?: string;
  /** The website visitor's PostHog id, sent only with analytics consent on the website and the app. */
  landingVisitorId?: string;
  language?: SupportedLanguages;
  lastName?: string;
  method: string;
  /** Which app the person signed up in (`requestPlatform`). */
  platform: AnalyticsPlatform;
  /** Where the visitor came to the website from (a coarse class), sent only with analytics consent. */
  referrerClass?: AnalyticsReferrerClass;
  /** The app's signup page's own PostHog id, sent only with the app's analytics consent. */
  signupVisitorId?: string;
}>;

export type SignupRecordResult = Readonly<{
  appuser: Appuser;
  created: boolean;
  /**
   * The PostHog links from the website visit and from the signup page to the new account, one per
   * distinct visitor id, for the caller to queue (`enqueueAnalyticsVisitorAlias`): only for an
   * account this call created (absent otherwise), and empty unless delivery is on.
   */
  visitorAliases?: readonly AnalyticsVisitorAliasPayload[];
}>;

/**
 * Creates the appuser for a new better-auth identity, idempotently.
 *
 * A replayed callback for an identity that already has an appuser returns it with
 * `created: false`. Two simultaneous callbacks for the same identity both succeed: the loser's
 * flush hits the unique external-id constraint, and it re-reads the winner's row.
 *
 * The `signup` analytics event commits in the same transaction, so it exists exactly when the
 * appuser does (and only while analytics delivery is on). It carries no email or name; its
 * `landing_source` is the landing page the signup came from and `referrer_class` where the visitor
 * came to the website from, each only when the visitor consented. The website visitor's and the
 * signup page's PostHog ids sent with a new signup come back as `visitorAliases`, so the visit, the
 * signup page and the account become one person in PostHog; a replayed signup links nothing.
 */
export async function recordSignup(input: SignupRecordInput): Promise<SignupRecordResult> {
  const externalUserId = externalUserIdSchema.parse(input.externalUserId);

  try {
    // At READ COMMITTED whatever the database's default: `claimFirstAccount` looks again after its
    // lock, and only a fresh snapshot sees the app user a racing sign-up committed meanwhile.
    return await DI.em.transactional(async (em) => {
      const appuserRepository = em.getRepository(Appuser);
      const existingAppuser = await appuserRepository.getUserByExternalId(externalUserId);
      if (existingAppuser) return { appuser: existingAppuser, created: false };

      // The identity provider's groups decide when they are set; otherwise the first account on
      // the instance is its admin (instance-admin.service.ts).
      const admin = input.admin ?? await claimFirstAccount(em);
      const appuser = await appuserRepository.createUser({
        accountType: admin ? AppuserAccountType.ADMIN : AppuserAccountType.REGULAR,
        email: input.email,
        externalUserId,
        firstName: input.firstName,
        language: input.language ?? SupportedLanguages.EN,
        lastName: input.lastName,
        receiveUpdates: false,
      });
      // Only for analytics: without delivery there is nothing to send it with, so nothing is kept.
      if (isAnalyticsOutboxEnabled() && input.country) appuser.signupCountry = input.country;
      const eventId = `${SIGNUP_EVENT_ID_PREFIX}${externalUserId}`;
      const properties = isAnalyticsOutboxEnabled()
        ? signupEventProperties(externalUserId, eventId, {
          from_demo: input.fromDemo ? true : undefined,
          landing_source: input.landingSource,
          locale: appuser.language,
          method: analyticsSignInMethod(input.method),
          platform: input.platform,
          referrer_class: input.referrerClass,
        })
        : undefined;
      if (properties) {
        const outbox = new AnalyticsOutbox();
        outbox.distinctId = externalUserId;
        outbox.eventId = eventId;
        outbox.eventName = 'signup';
        outbox.properties = properties;
        em.persist(outbox);
      }
      await em.flush();

      return {
        appuser,
        created: true,
        visitorAliases: visitorAliasesFor(externalUserId, [input.landingVisitorId, input.signupVisitorId]),
      };
    }, { isolationLevel: IsolationLevel.READ_COMMITTED });
  } catch (error) {
    const uniqueViolation = z.object({ code: z.literal(ERROR.DB.DUPLICATE_RECORD_CODE) }).safeParse(error);
    if (!uniqueViolation.success) throw error;

    const winner = await DI.em.transactional((em) => em.getRepository(Appuser).getUserByExternalId(externalUserId));
    if (!winner) throw error;
    return { appuser: winner, created: false };
  }
}

function visitorAliasesFor(externalUserId: string, visitorIds: readonly (string | undefined)[]): AnalyticsVisitorAliasPayload[] {
  if (!isAnalyticsOutboxEnabled()) return [];
  const aliases = new Set(visitorIds.filter((id): id is string => (
    id !== undefined && LANDING_VISITOR_ID_PATTERN.test(id) && id !== externalUserId
  )));
  return [...aliases].map((alias) => ({ alias, distinctId: externalUserId }));
}

/**
 * What the signup's outbox row stores, the same as every other outbox write
 * (`analyticsOutboxRowProperties`). A signup event the catalogue would refuse is dropped, never
 * the signup.
 */
function signupEventProperties(distinctId: string, eventId: string, properties: Record<string, unknown>): Record<string, unknown> | undefined {
  try {
    return analyticsOutboxRowProperties({ distinctId, eventId, eventName: 'signup', properties });
  } catch (error) { // no-excuse-ok: catch -- analytics must never fail the signup
    logger.warn({ error }, 'Signup analytics event not recorded');
    return undefined;
  }
}
