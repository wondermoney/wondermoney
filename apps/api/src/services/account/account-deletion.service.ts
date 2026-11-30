import type { EntityManager } from '@mikro-orm/postgresql';
import * as Sentry from '@sentry/node';

import { DI } from '@app/database/di';
import { AppuserTenant } from '@entity/AppuserTenant';
import { AssistantConsent } from '@entity/AssistantConsent';
import { EmailNotificationPreference } from '@entity/EmailNotificationPreference';
import { NordigenRequisition } from '@entity/NordigenRequisition';
import { PushDevice } from '@entity/PushDevice';
import { PushNotificationClaim } from '@entity/PushNotificationClaim';
import { SentEmail } from '@entity/SentEmail';
import { SignInDevice } from '@entity/SignInDevice';
import { retireEnableBankingCredentialsOf } from '@service/enable-banking/enable-banking-credential.service';
import logger from '@utils/logger';

import { revokeBankConnectionsOf, tearDownHouseholdOnOwnerDeletion } from '../household/household-membership.service';

interface Account {
  appuserKey: number;
  deletedAt?: Date;
  emailAddress: string;
  externalUserId: string;
  firstName?: string;
  lastName?: string;
  marketingOptIn?: Date | null;
  marketingOptOut?: Date | null;
  mobileNumber?: null | string;
  mobileNumberPrefix?: null | string;
  recordActive: boolean;
  signInDevicesBaselinedAt?: Date | null;
}

interface AccountDeletedEmailData {
  appuserKey: number;
  deletedAt: Date;
  userEmail: string;
}

type AccountDeletedEmailSender = (data: AccountDeletedEmailData) => Promise<unknown> | void;

interface Deps {
  adminEmail?: AccountDeletedEmailSender;
  authAdmin?: { deleteUser: (userId: string) => Promise<void> };
  now?: Date;
  sentry?: { captureException: (error: unknown) => void };
}

export async function deleteWonderMoneyAccount(appuser: Account, deps: Deps = {}) {
  const now = deps.now ?? new Date();
  const adminEmail = deps.adminEmail ?? (async (data: AccountDeletedEmailData) => {
    const { sendAccountDeletedEmail } = await import('../email/email');
    return sendAccountDeletedEmail(data);
  });
  const sentry = deps.sentry ?? Sentry;
  const authAdmin = deps.authAdmin ?? {
    deleteUser: async (userId: string) => {
      const { deleteBetterAuthUser } = await import('@service/auth/better-auth');
      return deleteBetterAuthUser(userId);
    },
  };

  const requisitions: NordigenRequisition[] = [];
  const assistantConsents: AssistantConsent[] = [];
  const sentEmails: SentEmail[] = [];

  const externalUserId = appuser.externalUserId;
  const originalEmailAddress = appuser.emailAddress;

  await DI.em.transactional(async (txEm: EntityManager) => {
    // On the transaction's own connection: anywhere else the row lock ends before the deletion starts.
    await txEm.getConnection().execute('select "appuser_key" from "appuser" where "appuser_key" = ? for update', [appuser.appuserKey], 'get', txEm.getTransactionContext());
    const tenantMemberships = await txEm.find(AppuserTenant, { appuserKey: appuser });
    const foundRequisitions = await txEm.find(NordigenRequisition, { appuserKey: appuser });
    const foundAssistantConsents = await txEm.find(AssistantConsent, { appuserKey: appuser });
    await txEm.nativeDelete(EmailNotificationPreference, { appuserKey: appuser });
    // A deleted account's phones get nothing more; its push dedupe has nothing left to dedupe.
    await txEm.nativeDelete(PushDevice, { appuserKey: appuser });
    await txEm.nativeDelete(PushNotificationClaim, { appuserKey: appuser });
    // The devices it signed in from go with its sign-in record.
    await txEm.nativeDelete(SignInDevice, { appuserKey: appuser });
    const foundSentEmails = await txEm.find(SentEmail, {
      $or: [
        { status: { $in: ['sending', 'failed', 'unknown'] } },
        { emailType: { $like: 'ba:%' } },
        { emailType: { $like: 'wi:%' } },
        { emailType: { $like: 'welcome:%' } },
      ],
      appuser,
    });

    requisitions.push(...foundRequisitions);
    assistantConsents.push(...foundAssistantConsents);
    sentEmails.push(...foundSentEmails);

    await tearDownHouseholdOnOwnerDeletion(txEm, appuser.appuserKey, now);
    // The person's own bank connections, every provider, in every household they belonged to,
    // as leaving a household does: the scheduled refresh stops and SimpleFIN access is destroyed.
    const tenants = new Map(tenantMemberships.map((membership) => [membership.tenantKey.tenantKey, membership.tenantKey]));
    for (const tenant of tenants.values()) await revokeBankConnectionsOf(txEm, tenant, appuser.appuserKey, now);
    // Their Enable Banking keys, as removing a key does: a pending one goes now, an activated one is
    // retired and deleted by the retention purge 30 days on, once no live connection signs with it.
    await retireEnableBankingCredentialsOf(txEm, appuser.appuserKey, now);
    appuser.deletedAt = now;
    appuser.emailAddress = `deleted+${appuser.appuserKey}@deleted.invalid`;
    appuser.externalUserId = `deleted:${appuser.appuserKey}`;
    appuser.firstName = 'Deleted';
    appuser.mobileNumber = null;
    appuser.mobileNumberPrefix = null;
    appuser.marketingOptIn = null;
    appuser.marketingOptOut = now;
    appuser.recordActive = false;
    appuser.lastName = 'User';
    appuser.signInDevicesBaselinedAt = null;

    for (const membership of tenantMemberships) {
      membership.deletedAt = now;
      membership.recordActive = false;
    }
    for (const requisition of foundRequisitions) requisition.deletedAt = now;
    for (const consent of foundAssistantConsents) {
      consent.assistantEnabled = false;
      consent.disabledAt = now;
      consent.deletedAt = now;
    }
    for (const email of foundSentEmails) {
      if (typeof email.emailType === 'string' && ['ba:', 'wi:', 'welcome:'].some((prefix) => email.emailType.startsWith(prefix))) {
        email.errorMessage = undefined;
        email.metadata = undefined;
        email.providerMessageIds = undefined;
        email.providerOutcome = undefined;
        email.providerRequestStartedAt = undefined;
        email.retryable = false;
        email.terminalReason = undefined;
      }
      email.deletedAt = now;
    }

    await txEm.flush();
  });

  if (externalUserId) {
    await bestEffort(() => authAdmin.deleteUser(externalUserId), 'Failed to delete better-auth user', sentry);
  }

  await bestEffort(
    () =>
      adminEmail({
        appuserKey: appuser.appuserKey,
        deletedAt: now,
        userEmail: originalEmailAddress,
      }),
    'Failed to send account deleted admin email',
    sentry,
  );
}

async function bestEffort(fn: () => Promise<unknown> | void, errorLabel: string, sentry: { captureException: (error: unknown) => void }) {
  try {
    await fn();
  } catch (error) {
    logger.error({ error }, errorLabel);
    sentry.captureException(error);
  }
}
