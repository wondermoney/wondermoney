import type { Request, Response } from 'express';

import { DI } from '@app/database/di';
import { zParse } from '@app/validators/parser';
import { type Appuser, AppuserAccountType } from '@entity/Appuser';
import { authedContext, authedUser } from '@middleware/authed-context';
import { isAnalyticsOutboxEnabled, isCanonicalExternalUserId } from '@service/analytics/analytics-outbox.service';
import { currentWelcomeCampaign } from '@service/email/welcome-email.service';
import { putServiceAnalyticsSchema } from '@validators/service-analytics';

/**
 * The person's analytics and crash report switches, both on until they turn them off.
 *
 * `enabled` is analytics: the pseudonymous service events the API records on legitimate interest
 * (`packages/shared/lib/analytics/README.md`) and the usage events the web and mobile apps send
 * while the person is signed in; false once the person has objected. `available` says whether this
 * server records service events at all (`ANALYTICS_OUTBOX_MODE=live`). `crashReportsEnabled` is the
 * apps' Sentry crash reports, false once the person turned them off; the server's own error
 * reports do not depend on it.
 *
 * `distinctId` is the id the web and mobile apps identify the person with in their own analytics,
 * so their usage events and the service events are one person: the account's external id, which
 * every service event carries. It is null on a server that records no service analytics (a
 * self-hosted one by default, whose apps keep behaving as before), once the person has objected,
 * for the shared demo account, and for an account with no canonical id; the apps then stay
 * anonymous.
 */
function serviceAnalyticsView(appuser: Pick<Appuser, 'accountType' | 'analyticsObjectedAt' | 'crashReportsObjectedAt' | 'externalUserId'>) {
  const available = isAnalyticsOutboxEnabled();
  const identifiable = available
    && !appuser.analyticsObjectedAt
    && appuser.accountType !== AppuserAccountType.DEMO
    && isCanonicalExternalUserId(appuser.externalUserId);
  return {
    available,
    crashReportsEnabled: !appuser.crashReportsObjectedAt,
    distinctId: identifiable ? appuser.externalUserId : null,
    enabled: !appuser.analyticsObjectedAt,
  };
}

/** `GET /v1/user/me/service-analytics` */
export async function getServiceAnalytics(req: Request, res: Response) {
  const user = authedUser(req);
  const view = serviceAnalyticsView(user);
  if (req.query['include'] !== 'welcome' || !view.distinctId) return res.json(view);
  const welcomeCampaign = await currentWelcomeCampaign(DI.em, user, authedContext(req).tenant);
  return res.json({ ...view, welcomeCampaign });
}

/**
 * `PUT /v1/user/me/service-analytics` with `{ enabled }`, `{ crashReportsEnabled }` or both.
 * Objecting to analytics stops every service event of the person's from then on, including any
 * still waiting in the outbox; allowing them again records only what happens next. Each switch
 * keeps the time it was first turned off while it stays off.
 */
export async function putServiceAnalytics(req: Request, res: Response) {
  const user = authedUser(req);
  const { body: { crashReportsEnabled, enabled } } = await zParse(putServiceAnalyticsSchema, req);
  if (enabled === true) user.analyticsObjectedAt = null;
  else if (enabled === false) {
    user.analyticsObjectedAt ??= new Date();
    // The sign-up's country exists only for analytics: an objection removes it for good.
    user.signupCountry = null;
  }
  if (crashReportsEnabled === true) user.crashReportsObjectedAt = null;
  else if (crashReportsEnabled === false) user.crashReportsObjectedAt ??= new Date();
  await DI.em.persist(user).flush();
  return res.json(serviceAnalyticsView(user));
}
