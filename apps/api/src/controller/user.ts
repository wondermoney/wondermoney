import { createHash } from 'node:crypto';

import { UniqueConstraintViolationException } from '@mikro-orm/core';
import type { NextFunction, Request, Response } from 'express';
import { sql } from 'kysely';
import { pick } from 'lodash-es';

import { sqlQuery } from '@app/database/sql';
import { zParse } from '@app/validators/parser';
import { completeOnboardingStepSchema, getRequisitionRequestSchema, updateUserDataRequestSchema } from '@app/validators/user';
import type { Account } from '@entity/Account';
import { AccountFinancialInstitution, AccountFinancialInstitutionProvider } from '@entity/AccountFinancialInstitution';
import { Appuser, AppuserAccountType } from '@entity/Appuser';
import { EnableBankingConnection } from '@entity/EnableBankingConnection';
import { NordigenRequisition } from '@entity/NordigenRequisition';
import { Onboarding } from '@entity/Onboarding';
import { authedUser } from '@middleware/authed-context';
import { deleteWonderMoneyAccount } from '@service/account/account-deletion.service';
import { effectiveAiCapabilities } from '@service/ai/ai-availability';
import { aiProviderLabel } from '@service/ai/ai-provider';
import { bankSyncCredentialsFor } from '@service/bank-providers/registry';
import { enableBankingConsentOf } from '@service/enable-banking/enable-banking-consent';
import { householdCan } from '@service/household/household-permissions';
import { accountNameOrNull } from '@utils/account-name';
import { ERROR } from '@utils/constants';
import { errorText } from '@utils/database-error';
import { buildEnableBankingInstitutionRecordId } from '@utils/enable-banking-institution-id';
import { BadRequestError, ConflictError, InternalServerError, NotFoundError } from '@utils/errors';

import { DI } from '../app';

/**
 * Permanently delete the authenticated user's account.
 *
 * Behind `requireSensitiveSession`: a fresh session, plus TOTP when the user has it enabled.
 */
export async function deleteCurrentUserAccount(req: Request, res: Response) {
  const user = authedUser(req);
  await deleteWonderMoneyAccount(user);
  return res.sendStatus(204);
}

/**
 * @description Get user account information
 *
 * @param {Request} req Express request object derived from http.incomingMessage
 * @param {Response} res Express response object
 */
export function getUserAccountInformation(req: Request, res: Response) {
  // Select required data from user enitty
  const userDataToSend = pick(req.user, [
    'emailAddress',
    'firstName',
    'lastName',
    'twofactorEnabled',
  ]);
  return res.json(userDataToSend);
}

/** Return the authenticated user's profile using the mobile profile contract. */
export async function getCurrentUserProfile(req: Request, res: Response) {
  const profile = {
    emailAddress: req.user?.emailAddress,
    firstName: req.user?.firstName ?? null,
    lastName: req.user?.lastName ?? null,
  };
  const bankSyncCredentials = req.tenant ? await bankSyncCredentialsFor(DI.em, req.tenant.tenantKey) : 'user';
  return res.json({
    profile: {
      ...profile,
      // The bank-sync limiter runs before its admin gate, so two 429s tell the web server
      // nothing about access. Confirm only the current session, never a household role,
      // a token or a user selected by the caller. Ordinary profiles omit this field.
      ...(req.user?.accountType === AppuserAccountType.ADMIN && !req.apiToken && req.authUser?.user.id
        && req.authUser.user.id === req.user.externalUserId && req.query['include'] === 'instanceAdmin'
        ? { instanceAdmin: true }
        : {}),
      // Local UI state only. The profile already knows both sides of the membership.
      // Never send the last visit or the underlying identifiers to the client.
      reviewScope: req.user?.externalUserId && req.tenant && req.user.accountType !== AppuserAccountType.DEMO && householdCan(req.householdRole, 'writeSharedData')
        ? createHash('sha256').update(`review:${req.user.externalUserId}:${req.tenant.tenantKey}`).digest('hex')
        : undefined,
      // The effective per-user AI capabilities: every feature off once this person hid AI, so a
      // client can gate on the profile alone instead of combining it with `/v1/instance`.
      ai: effectiveAiCapabilities(req.user),
      // Who PDF statement pages go to, for the consent line the person reads before uploading one;
      // null while the feature is off for them. An OpenAI-compatible endpoint is named only by its
      // family: its address may be an internal host.
      aiProviders: { statementImport: effectiveAiCapabilities(req.user).statementImport ? aiProviderLabel('statementImport') : null },
      // `instance` when this person's household may link a bank with the instance-wide Enable
      // Banking credential, so the clients skip the credential step; `user` when they need their
      // own (`services/enable-banking/instance-credential-policy.ts`). Their own credential, when
      // they have one, is used either way.
      bankSyncCredentials,
      // The shared read-only demo account: clients show the demo banner and its links.
      demo: req.user?.accountType === AppuserAccountType.DEMO,
      // better-auth is the source of truth for MFA state; `getAuthSession` copies
      // `twoFactorEnabled` onto `req.authUser`. The `Appuser` row has no MFA column.
      mfaEnabled: req.authUser?.user.twoFactorEnabled ?? false,
    },
  });
}

/**
 * @description Update user data. Can update single or multiple properties.
 *
 * @param {Request} req Express request object derived from http.incomingMessage
 * @param {Response} res Express response object
 */
export async function updateData(req: Request, res: Response, next: NextFunction) {
  const authedUser_ = authedUser(req);
  const {
    body: { firstName, language, lastName, mobileNumber, mobileNumberPrefix },
  } = await zParse(updateUserDataRequestSchema, req);
  const user = await DI.em.getRepository(Appuser).getUserById(authedUser_.appuserKey);
  if (!user) {
    next(new BadRequestError(ERROR.AUTH.INVALID_USER));
    return;
  }
  if (lastName === null && !firstName && !user.firstName?.trim()) {
    next(new BadRequestError('First name is required'));
    return;
  }
  if (firstName) {
    user.firstName = firstName;
  }
  if (language) {
    user.language = language;
  }
  if (lastName === null || lastName) {
    user.lastName = lastName ?? undefined;
  }
  if (mobileNumber) {
    user.mobileNumber = mobileNumber;
  }
  if (mobileNumberPrefix) {
    user.mobileNumberPrefix = mobileNumberPrefix;
  }
  // The account email is intentionally not updatable here — see `updateUserDataRequestSchema`.
  // It is owned by the verified Supabase identity and reconciled on `/v1/auth/callback`.
  //
  // TODO: Not implemented. This should trigger a recalculation of the user's balances, trxs, etc.
  // if (currency) {
  //   const currencyKey = await DI.em.getRepository(Currency).getById(currency);
  //   if (!currencyKey) {
  //     return next(new BadRequestError('Invalid currency'));
  //   }
  //   user.currencyKey = currencyKey;
  // }
  try {
    await DI.em.persist(user).flush();
  } catch (error) {
    // A unique-index collision is a conflict, not a server fault. Returning 500 here made the
    // endpoint an oracle for "is this value already registered?" via the status differential.
    if (error instanceof UniqueConstraintViolationException) {
      next(new ConflictError('Could not save profile: a conflicting value already exists'));
      return;
    }
    throw error;
  }
  return res.sendStatus(200);
}

/**
 * @description Get user requisitions
 *
 * Returns the user's `EnableBankingConnection` rows in the same array as their legacy
 * GoCardless `NordigenRequisition` rows, discriminated by `provider`.
 *
 * Enable Banking's real provider-returned `accessValidUntil` is mapped onto the same
 * `expiresAt` field the GoCardless items carry (rather than a second,
 * differently-named expiry field) so the frontend can render "expires in N days"
 * uniformly regardless of provider.
 *
 * @param {Request} req Express request object derived from http.incomingMessage
 * @param {Response} res Express response object
 */
export async function getRequisitions(req: Request, res: Response) {
  const [nordigenRequisitions, enableBankingConnections] = await Promise.all([
    DI.em.find(
      NordigenRequisition,
      {
        appuserKey: req.user,
      },
      { populate: ['accounts'] },
    ),
    // Deliberately scoped to `deletedAt: undefined` (unlike the GoCardless query above,
    // which has no such filter). `unlinkRequisition` soft-deletes `EnableBankingConnection`
    // rows, and an unlinked connection must not show back up in this list.
    DI.em.find(
      EnableBankingConnection,
      {
        appuserKey: req.user,
        deletedAt: undefined,
      },
      { populate: ['accounts'] },
    ),
  ]);

  // Best-effort logo lookup: `AccountFinancialInstitution.id` for an Enable Banking
  // institution is deterministically derived from {country, name} by the same helper
  // used when the row is first created during account sync (see
  // `account-initial-sync-account.service.ts`), so this look-up needs no extra
  // population of `accounts.accountFinancialInstitutionKey`.
  const institutionRecordIds = [
    ...new Set(enableBankingConnections.map((connection) => buildEnableBankingInstitutionRecordId({ country: connection.aspspCountry, name: connection.aspspName }))),
  ];
  const enableBankingInstitutions = institutionRecordIds.length > 0
    ? await DI.em.find(AccountFinancialInstitution, {
      id: { $in: institutionRecordIds },
      provider: AccountFinancialInstitutionProvider.ENABLE_BANKING,
    })
    : [];
  const institutionByRecordId = new Map(enableBankingInstitutions.map((institution) => [institution.id, institution]));

  const nordigenItems = nordigenRequisitions.map(toGoCardlessRequisitionDto);
  const enableBankingItems = enableBankingConnections.map((connection) => {
    const institution = institutionByRecordId.get(buildEnableBankingInstitutionRecordId({ country: connection.aspspCountry, name: connection.aspspName }));
    // The consent's state (`expiring` within 14 days, `revoked` when the bank ended it early) is
    // decided here, once, so the web never recomputes the reconnect window itself.
    const consent = enableBankingConsentOf(connection);
    return {
      accounts: connectedAccountsOf(connection.accounts.getItems()),
      aspspCountry: connection.aspspCountry,
      aspspName: connection.aspspName,
      consentStatus: consent.state,
      createdAt: connection.createdAt,
      daysUntilExpiry: consent.daysUntilExpiry,
      enableBankingConnectionKey: connection.enableBankingConnectionKey,
      expiresAt: connection.accessValidUntil,
      institution: {
        country: connection.aspspCountry,
        logoUrl: institution?.logoUrl ?? null,
        name: connection.aspspName,
      },
      provider: 'EnableBanking' as const,
      status: connection.status,
      updatedAt: connection.updatedAt,
    };
  });

  return res.json({ requisitions: [...nordigenItems, ...enableBankingItems] });
}

/** The accounts a bank connection brought in, by key and name. */
function connectedAccountsOf(accounts: Account[]) {
  return accounts.map((account) => ({ accountKey: account.accountKey, accountName: accountNameOrNull(account.accountName) }));
}

/** A legacy GoCardless requisition: its keys, status and expiry, and its accounts. Populate `accounts` first. */
function toGoCardlessRequisitionDto(requisition: NordigenRequisition) {
  return {
    accounts: connectedAccountsOf(requisition.accounts.getItems()),
    createdAt: requisition.createdAt,
    expiresAt: requisition.expiresAt,
    nordigenRequisitionKey: requisition.nordigenRequisitionKey,
    provider: 'GoCardless' as const,
    requisitionId: requisition.requisitionId,
    status: requisition.status,
    updatedAt: requisition.updatedAt,
  };
}

/** Mark an active onboarding step as done for the signed-in person. */
export async function completeOnboardingStep(req: Request, res: Response, next: NextFunction) {
  try {
    const {
      params: { step },
    } = await zParse(completeOnboardingStepSchema, req);

    // Find the onboarding step
    const onboardingStep = await DI.em.findOne(Onboarding, { active: true, step });
    if (!onboardingStep) {
      next(new NotFoundError('Onboarding step not found'));
      return;
    }

    const appuser = await DI.em.findOne(Appuser, { appuserKey: req.user?.appuserKey });
    if (!appuser) {
      next(new NotFoundError('User not found'));
      return;
    }

    // Add the onboarding step
    await DI.em.getRepository(Appuser).addOnboardingStep(appuser, onboardingStep);

    return res.sendStatus(200);
  } catch (error) {
    next(new InternalServerError(`Failed to complete onboarding step: ${errorText(error)}`));
    return;
  }
}

export async function getOnboarding(req: Request, res: Response) {
  const user = authedUser(req);
  const onboarding = (await sqlQuery(DI.em)
    .selectFrom('onboarding')
    .leftJoin('appuser_onboarding', (join) =>
      join
        .onRef('appuser_onboarding.onboarding_key', '=', 'onboarding.onboarding_key')
        .on('appuser_onboarding.appuser_key', '=', user.appuserKey))
    .select([
      'onboarding.step',
      'onboarding.description',
      sql<boolean>`case when appuser_onboarding.onboarding_key is null then false else true end`.as('done'),
    ])
    .orderBy('onboarding.step', 'asc')
    .execute()) as {
    done: boolean;
    step: number;
  }[];

  return res.json({ onboarding });
}

export async function getRequisition(req: Request, res: Response) {
  // Identity comes from `req.user`, never from `:userId`; `:requisitionId` is validated rather
  // than read raw off `req.params` so the only caller-controlled value on this route is bounded.
  const {
    params: { requisitionId },
  } = await zParse(getRequisitionRequestSchema, req);
  const requisition = await DI.em.findOne(
    NordigenRequisition,
    {
      appuserKey: req.user,
      requisitionId,
    },
    { populate: ['accounts'] },
  );
  if (!requisition) throw new NotFoundError('Requisition not found');
  return res.json({ requisition: toGoCardlessRequisitionDto(requisition) });
}
