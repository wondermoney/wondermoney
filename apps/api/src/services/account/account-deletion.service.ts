import type { EntityManager } from '@mikro-orm/postgresql';
import * as Sentry from '@sentry/node';

import { DI } from '@app/database/di';
import { AppuserAccountType } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import { AssistantConsent } from '@entity/AssistantConsent';
import { EmailNotificationPreference } from '@entity/EmailNotificationPreference';
import { NordigenRequisition } from '@entity/NordigenRequisition';
import { PushDevice } from '@entity/PushDevice';
import { PushNotificationClaim } from '@entity/PushNotificationClaim';
import { SentEmail } from '@entity/SentEmail';
import { SignInDevice } from '@entity/SignInDevice';
import { recordAccountDeleted } from '@service/analytics/service-events.service';
import type { AccountDeletedConfirmationInput, RenderedEmailOutcome } from '@service/email/email';
import { isEmailConfigured } from '@service/email/email-transport';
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
  signupCountry?: null | string;
}

interface AccountDeletedEmailData {
  appuserKey: number;
  deletedAt: Date;
  userEmail: string;
}

type AccountDeletedEmailSender = (data: AccountDeletedEmailData) => Promise<unknown> | void;

/** The facts the person's confirmation is sent with, captured inside the deletion before it anonymises them. */
export type AccountDeletedConfirmation = AccountDeletedConfirmationInput;

interface Deps {
  adminEmail?: AccountDeletedEmailSender;
  authAdmin?: { deleteUser: (userId: string) => Promise<void> };
  confirmationEmail?: (data: AccountDeletedConfirmation) => Promise<RenderedEmailOutcome>;
  now?: Date;
  sentry?: { captureException: (error: unknown) => void };
}

/** The account row as the deletion locks it, before changing anything. */
interface LockedAccount {
  accountType: AppuserAccountType;
  deletedAt: Date | null;
  emailAddress: string;
  firstName: null | string;
  language: AccountDeletedConfirmation['language'];
}

export async function deleteWonderMoneyAccount(appuser: Account, deps: Deps = {}) {
  const now = deps.now ?? new Date();
  const adminEmail = deps.adminEmail ?? (async (data: AccountDeletedEmailData) => {
    const { sendAccountDeletedEmail } = await import('../email/email');
    return sendAccountDeletedEmail(data);
  });
  const confirmationEmail = deps.confirmationEmail ?? (async (data: AccountDeletedConfirmation) => {
    const { sendAccountDeletedConfirmationEmail } = await import('../email/email');
    return sendAccountDeletedConfirmationEmail(data);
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
  // Only the deletion that finds the account live deletes it: a second request for the same deletion
  // waits on the row lock, then finds it deleted and changes and sends nothing, so the deletion time
  // (and the 30-day erasure that counts from it) stays the first one's.
  const outcome = await DI.em.transactional(async (txEm: EntityManager): Promise<{ alreadyDeleted: false; confirmation?: AccountDeletedConfirmation } | { alreadyDeleted: true }> => {
    // On the transaction's own connection: anywhere else the row lock ends before the deletion starts.
    const locked = await txEm.getConnection().execute<LockedAccount>(
      `select "account_type" as "accountType", "deleted_at" as "deletedAt", "email_address" as "emailAddress",
              "first_name" as "firstName", "language"
         from "appuser" where "appuser_key" = ? for update`,
      [appuser.appuserKey],
      'get',
      txEm.getTransactionContext(),
    ) as LockedAccount | undefined;
    if (locked?.deletedAt) return { alreadyDeleted: true };
    const toConfirm = confirmationFor(appuser.appuserKey, locked, now);
    await recordAccountDeleted(txEm, appuser.appuserKey);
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
    appuser.signupCountry = null;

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
    return { alreadyDeleted: false, ...(toConfirm ? { confirmation: toConfirm } : {}) };
  });
  if (outcome.alreadyDeleted) return;
  const { confirmation } = outcome;

  if (externalUserId) {
    await bestEffort(() => authAdmin.deleteUser(externalUserId), 'Failed to delete better-auth user', sentry);
  }

  await Promise.all([
    bestEffort(
      () =>
        adminEmail({
          appuserKey: appuser.appuserKey,
          deletedAt: now,
          userEmail: originalEmailAddress,
        }),
      'Failed to send account deleted admin email',
      sentry,
    ),
    confirmation && confirmationDeliverable(confirmation)
      ? bestEffort(() => sendConfirmation(confirmationEmail, confirmation), 'Failed to send the account deletion confirmation email', sentry)
      : undefined,
  ]);
}

async function bestEffort(fn: () => Promise<unknown> | void, errorLabel: string, sentry: { captureException: (error: unknown) => void }) {
  try {
    await fn();
  } catch (error) {
    logger.error({ error }, errorLabel);
    sentry.captureException(error);
  }
}

/**
 * Whether the confirmation goes out at all: only through a real email provider. The `log` driver
 * would write the deleted address into the API log, so without a provider it is neither rendered
 * nor sent.
 */
function confirmationDeliverable(confirmation: AccountDeletedConfirmation): boolean {
  if (isEmailConfigured()) return true;
  logger.info({ appuserKey: confirmation.appuserKey }, 'Account deletion confirmation not sent: no email provider is configured');
  return false;
}

/**
 * The confirmation a deletion sends, from the account as it was locked: none for the demo account,
 * or without an address.
 */
function confirmationFor(appuserKey: number, locked: LockedAccount | undefined, deletedAt: Date): AccountDeletedConfirmation | undefined {
  if (!locked || locked.accountType === AppuserAccountType.DEMO || !locked.emailAddress) return undefined;
  const firstName = locked.firstName?.trim();
  return { appuserKey, deletedAt, emailAddress: locked.emailAddress, ...(firstName ? { firstName } : {}), language: locked.language };
}

/**
 * Sends the confirmation once the deletion is saved. It is never retried: a refusal is thrown to be
 * reported, and a send whose outcome is unknown is only logged, as it may have gone out.
 */
async function sendConfirmation(send: NonNullable<Deps['confirmationEmail']>, confirmation: AccountDeletedConfirmation) {
  const outcome = await send(confirmation);
  if (outcome.type === 'rejected') throw new Error(`The email provider refused the account deletion confirmation (${outcome.errorCode ?? 'provider_rejected'})`);
  if (outcome.type === 'unknown') logger.warn({ appuserKey: confirmation.appuserKey }, 'Account deletion confirmation: the email provider did not say whether it was sent');
}
