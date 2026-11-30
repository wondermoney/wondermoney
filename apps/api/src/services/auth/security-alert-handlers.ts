import { DI } from '@app/database/di';
import type { SecurityAlertsHandlers } from '@service/auth/security-alerts';
import { describeUserAgent } from '@service/auth/sign-in-device';
import { handleSignIn, markSignInDeviceSeen } from '@service/auth/sign-in-device.service';
import { sendSecurityEmailOnce } from '@service/email/security-email.service';
import logger from '@utils/logger';

/** better-auth's hooks run outside any request's MikroORM context: each handler forks its own. */
const forkEm = () => {
  if (!DI.orm) throw new Error('The database is not connected');
  return DI.orm.em.fork();
};

/** What the `securityAlerts` plugin does with what it sees: record devices and send the emails. */
export const securityAlertHandlers: SecurityAlertsHandlers = {
  changed: (change) => {
    const device = describeUserAgent(change.userAgent);
    return sendSecurityEmailOnce(forkEm(), {
      authUserId: change.authUserId,
      ...(device ? { device } : {}),
      event: change.event,
      eventKey: change.eventKey,
      occurredAt: change.occurredAt,
    });
  },
  reportError: (error, context) => {
    logger.error({ error, ...context }, 'Security email hook failed');
  },
  seen: (input) => markSignInDeviceSeen(forkEm(), {
    authUserId: input.authUserId,
    now: input.occurredAt,
    recentSessionUserAgents: input.recentSessionUserAgents,
    userAgent: input.userAgent,
  }),
  signedIn: (signIn) => handleSignIn(forkEm(), {
    authUserId: signIn.authUserId,
    now: signIn.occurredAt,
    recentSessionUserAgents: signIn.recentSessionUserAgents,
    sessionId: signIn.sessionId,
    userAgent: signIn.userAgent,
  }),
};
