import { type Request, type Response } from 'express';

import { DI } from '@app/app';
import { enqueueAnalyticsVisitorAlias } from '@app/jobs/analytics-visitor-alias.queue';
import { Appuser, AppuserAccountType } from '@entity/Appuser';
import { analyticsInviteRole, type AnalyticsPlatform, analyticsSignInMethod, loginEventId, recordServiceEvent, requestPlatform } from '@service/analytics/service-events.service';
import { signupCountryOfSession } from '@service/analytics/signup-country';
import { isAppError, provisionHomeTenant } from '@service/auth/auth-callback.service';
import { getAuthUserFullName } from '@service/auth/auth-callback.utils';
import { type AuthContext, betterAuthUserExists, getPrimaryAuthProvider, sendReconnectVerificationEmail } from '@service/auth/better-auth';
import { signupAdminFromGroups } from '@service/auth/instance-admin.service';
import { reconnectLegacyAppuser } from '@service/auth/legacy-account-reconnect.service';
import { recordSignup } from '@service/auth/signup-record.service';
import { sendSignupEmail } from '@service/email/email';
import { sendWelcomeEmailOnce } from '@service/email/welcome-email.service';
import { consumeInvite, validateInviteForEmail } from '@service/household/household-invite.service';
import { joinScope } from '@service/household/join-scope';
import { ERROR } from '@utils/constants';
import { BadRequestError, ERROR_CODE, InternalServerError } from '@utils/errors';
import { fireAndForget } from '@utils/fire-and-forget';
import logger from '@utils/logger';
import { authCallbackRequestSchema, mapRouteLocaleToEmailLanguage } from '@validators/auth';
import { zParse } from '@validators/parser';

export async function authCallback(req: Request, res: Response) {
  const { body } = await zParse(authCallbackRequestSchema, req);

  const authUser = req.authUser;
  const externalUserId = authUser?.user.id;
  const email = authUser?.user.email;
  const fullName = getAuthUserFullName(authUser?.user);

  if (!externalUserId || !email) {
    throw new BadRequestError('Auth user identity is required');
  }

  const method = await getAuthMethod(externalUserId);
  const platform = requestPlatform(req);
  let committedSignupAppuserKey: number | undefined;
  let provisioningStage = 'tenant';

  try {
    const existingUserByExternalId = await DI.em.getRepository(Appuser).getUserByExternalId(externalUserId);
    if (existingUserByExternalId) {
      logger.info({ appuserKey: existingUserByExternalId.appuserKey }, 'Existing user logging in');
      // An `inviteToken` on a sign-in joins nothing: an existing user moves household only by
      // confirming on the /join screen (`POST /v1/household/invites/:token/accept`).
      await recordLoginAnalytics(existingUserByExternalId, externalUserId, getAuthSessionId(authUser), method, platform);

      if (isDemoAccount(existingUserByExternalId)) {
        return sendAuthCallbackSuccess(res, existingUserByExternalId.appuserKey, method, 'demo');
      }

      committedSignupAppuserKey = existingUserByExternalId.appuserKey;
      provisioningStage = 'tenant';
      await provisionHomeTenant(DI.em, existingUserByExternalId);
      return sendAuthCallbackSuccess(res, existingUserByExternalId.appuserKey, method, 'login');
    }

    const existingUserByEmail = await DI.em.getRepository(Appuser).getUserByEmail(email);
    if (existingUserByEmail) {
      if (isDemoAccount(existingUserByEmail)) {
        logger.info({ appuserKey: existingUserByEmail.appuserKey }, 'Demo user logging in via alternate provider');
        return sendAuthCallbackSuccess(res, existingUserByEmail.appuserKey, method, 'demo');
      }

      const reconnect = await reconnectLegacyAppuser(
        DI.em,
        { appuser: existingUserByEmail, emailVerified: authUser.user.emailVerified, externalUserId },
        { authUserExists: betterAuthUserExists },
      );
      if (reconnect === 'reconnected') {
        logger.info({ appuserKey: existingUserByEmail.appuserKey }, 'Reconnected an account from before better-auth to a new login');
        const reconnected = await DI.em.getRepository(Appuser).getUserByExternalId(externalUserId);
        if (!reconnected) throw new InternalServerError('Reconnected account not found');
        committedSignupAppuserKey = reconnected.appuserKey;
        provisioningStage = 'tenant';
        await provisionHomeTenant(DI.em, reconnected);
        await recordLoginAnalytics(reconnected, externalUserId, getAuthSessionId(authUser), method, platform);
        return sendAuthCallbackSuccess(res, reconnected.appuserKey, method, 'login');
      }
      if (reconnect === 'email-unverified') {
        await sendReconnectVerificationEmail(email, body.locale, body.next);
        throw new BadRequestError(
          'This email has an account from before the sign-in change. We emailed you a link: follow it, then sign in again to reconnect it.',
          ERROR_CODE.ACCOUNT_RECONNECT_EMAIL_UNVERIFIED,
        );
      }

      logger.warn(
        {
          email,
          existingExternalUserId: existingUserByEmail.externalUserId,
          newExternalUserId: externalUserId,
        },
        'User attempted to register with different provider for existing email',
      );
      throw new BadRequestError(
        'An account with this email already exists. Please use your original sign-in method or contact support.',
      );
    }

    // Validate the invite before creating anything, so an invalid/expired
    // token or an email mismatch aborts the signup cleanly.
    const validatedInvite = body.inviteToken ? await validateInviteForEmail(DI.em, body.inviteToken, email) : null;

    // The app sends the same request again, without asking, to create the account.
    if (body.askBeforeCreating) return res.status(200).json({ method, outcome: 'new' });

    const [firstName, lastName] = fullName ? fullName.split(' ') : [undefined, undefined];
    const { appuser: appUser, created: signupCreated, visitorAliases } = await recordSignup({
      // From the address the session was created from, never stored itself.
      country: await signupCountryOfSession(getAuthSessionId(authUser)),
      // With OIDC_ADMIN_GROUPS, the identity provider's groups at sign-in (services/auth/oidc.ts),
      // kept in step at every later OIDC sign-in; without, null: the first account on the instance
      // is its admin (instance-admin.service.ts).
      admin: signupAdminFromGroups(authUser.user.oidcAdmin),
      email,
      externalUserId,
      firstName: firstName ?? email.split('@')[0],
      fromDemo: body.fromDemo,
      landingSource: body.landingSource,
      landingVisitorId: body.landingVisitorId,
      language: mapRouteLocaleToEmailLanguage(body.locale),
      lastName,
      method,
      platform,
      referrerClass: body.referrerClass,
      signupVisitorId: body.signupVisitorId,
    });
    committedSignupAppuserKey = appUser.appuserKey;
    for (const visitorAlias of visitorAliases ?? []) {
      fireAndForget(enqueueAnalyticsVisitorAlias(visitorAlias, { enqueue: req.enqueue }), { task: 'analyticsVisitorAlias' });
    }

    if (validatedInvite) {
      // Household member: join the owner's tenant as a member, so skip creating a
      // tenant of their own.
      provisioningStage = 'household-join';
      const joined = await consumeInvite(DI.em, validatedInvite, appUser);
      const role = analyticsInviteRole(validatedInvite.role);
      if (role) await recordServiceEvent(DI.em, appUser, 'household_invite_accepted', { platform, role, via: 'signup' });
      if (signupCreated) sendSignupEmails(appUser);
      return sendAuthCallbackSuccess(res, appUser.appuserKey, method, signupCreated ? 'signup' : 'login', joinScope(getAuthSessionId(authUser), appUser.appuserKey, joined.tenantKey));
    }

    provisioningStage = 'tenant';
    await provisionHomeTenant(DI.em, appUser);
    if (signupCreated) sendSignupEmails(appUser);
    return sendAuthCallbackSuccess(res, appUser.appuserKey, method, signupCreated ? 'signup' : 'login');
  } catch (error) {
    if (committedSignupAppuserKey !== undefined) {
      logger.error(
        {
          appuserKey: committedSignupAppuserKey,
          errorType: error instanceof Error ? error.constructor.name : typeof error,
          stage: provisioningStage,
        },
        'Auth callback provisioning failed after canonical signup',
      );
      if (isAppError(error)) throw error;
      throw new InternalServerError('Post-signup provisioning failed');
    }

    const duplicateRecord = error !== null
      && typeof error === 'object'
      && 'code' in error
      && error.code === ERROR.DB.DUPLICATE_RECORD_CODE;
    if (duplicateRecord) {
      logger.warn({ email, error }, 'Existing user tried to register again');
      throw new BadRequestError('Existing user tried to register again');
    } else if (isAppError(error)) {
      throw error;
    } else {
      logger.error(
        {
          email,
          error,
          externalUserId,
          fullName,
        },
        'Error creating user during auth callback',
      );
      throw new InternalServerError(
        error instanceof Error ? error.message : 'Unknown error occurred during user creation',
      );
    }
  }
}

async function getAuthMethod(userId: string): Promise<string> {
  return getPrimaryAuthProvider(userId);
}

function getAuthSessionId(authUser: AuthContext | undefined): string | undefined {
  return authUser?.session.id;
}

function getBaseAnalyticsProperties(appUser: Appuser, method: string, platform: AnalyticsPlatform) {
  return { locale: appUser.language, method: analyticsSignInMethod(method), platform };
}

function isDemoAccount(appuser: Appuser) {
  return appuser.accountType === AppuserAccountType.DEMO;
}

async function recordLoginAnalytics(appuser: Appuser, externalUserId: string, sessionId: string | undefined, method: string, platform: AnalyticsPlatform): Promise<void> {
  if (!sessionId) {
    logger.warn({ appuserKey: appuser.appuserKey }, 'Skipping login analytics because the auth session id is missing');
    return;
  }
  await recordServiceEvent(DI.em, { analyticsObjectedAt: appuser.analyticsObjectedAt, externalUserId }, 'login', getBaseAnalyticsProperties(appuser, method, platform), {
    eventId: loginEventId(sessionId),
  });
}

function sendAuthCallbackSuccess(res: Response, appuserKey: number, method: string, outcome: 'demo' | 'login' | 'signup', scope?: string) {
  return res.status(200).json({ appuserKey, ...(scope && { joinScope: scope }), method, outcome });
}

/**
 * The emails a new account sets off, both fire-and-forget so neither can fail the sign-up: the
 * team's signup notice and, once per account, the person's welcome.
 */
function sendSignupEmails(appUser: Appuser) {
  fireAndForget(sendSignupEmail({ userEmail: appUser.emailAddress }, appUser.language), { appuserKey: appUser.appuserKey, task: 'sendSignupEmail' });
  fireAndForget(sendWelcomeEmailOnce(DI.em, appUser), { appuserKey: appUser.appuserKey, task: 'sendWelcomeEmail' });
}
