import { randomUUID } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';

import { DI } from '@app/database/di';
import { EnableBankingReturnTo } from '@app/types/enable-banking-return-to';
import { AccountFinancialInstitutionProvider } from '@entity/AccountFinancialInstitution';
import { Appuser } from '@entity/Appuser';
import { AppuserTenant } from '@entity/AppuserTenant';
import { BankConnection } from '@entity/BankConnection';
import { EnableBankingConnection, EnableBankingConnectionStatus } from '@entity/EnableBankingConnection';
import { Tenant } from '@entity/Tenant';
import { enableBankingPlatform } from '@service/analytics/bank-connection-events';
import { recordAccountCreated } from '@service/analytics/service-events.service';
import { createEnableBankingClient, type EnableBankingClient } from '@service/enable-banking/enable-banking-client.service';
import { enableBankingCredentialService } from '@service/enable-banking/enable-banking-credential.service';
import { enableBankingErrorOf, isEnableBankingApplicationInactive, isEnableBankingCallFailure, isEnableBankingKeyNotAccepted, isEnableBankingKeyRefused } from '@service/enable-banking/enable-banking-error';
import { createInitialEnableBankingAccounts } from '@service/enable-banking/enable-banking-initial-accounts.service';
import { resolveReconnectTarget } from '@service/enable-banking/enable-banking-reconnect-target';
import { revokeDeletedEnableBankingSession } from '@service/enable-banking/enable-banking-revocation';
import { createEnableBankingSyncAdapter } from '@service/enable-banking/enable-banking-sync-adapter';
import { stageLegacyBankMigration } from '@service/enable-banking/legacy-bank-migration.service';
import { lockTenant } from '@service/household/household-membership.service';
import { householdCan } from '@service/household/household-permissions';
import { errorText } from '@utils/database-error';
import { getRef } from '@utils/em-helpers';
import { buildEnableBankingInstitutionRecordId, decodeEnableBankingInstitutionId, encodeEnableBankingInstitutionId } from '@utils/enable-banking-institution-id';
import { BadRequestError, ConflictError, ERROR_CODE, ForbiddenError, GatewayTimeoutError, InternalServerError, NotFoundError } from '@utils/errors';
import { isNetworkFailure, isNetworkTimeout } from '@utils/network-failure';

import { AccountUnavailableError, BankConnectionNotFoundError, BankProviderError, ConsentExpiredError, InstitutionUnavailableError, ProviderApplicationInactiveError, ProviderCredentialRefusedError, ProviderForbiddenError, ProviderTimeoutError, RateLimitedError, RequestRejectedError, UnavailableError, UserActionRequiredError } from './errors';
import type {
  BankAccountsResult,
  BankCompleteConnectionInput,
  BankCompleteConnectionResult,
  BankConnectionInstitution,
  BankConnectionRef,
  BankInstitution,
  BankProvider,
  BankProviderBalance,
  BankProviderTransactions,
  BankSessionStatus,
  BankStartConnectionInput,
  BankStartConnectionResult,
  BankTransactionsInput,
} from './types';

/**
 * Enable Banking behind the `BankProvider` interface. It is the first implementation and must
 * keep the behaviour the sync services had before the seam existed: the shape translation
 * stays in `enable-banking-sync-adapter.ts`, and every provider failure is mapped to one of the
 * typed errors here so the sync path never sees an Axios or Enable Banking shape.
 */
export interface EnableBankingProviderDeps {
  /** Builds the API client for a connection; tests pass a stubbed Enable Banking client. */
  clientFor?: (connection: EnableBankingConnection) => EnableBankingClient;
}

type ConsentExchangeOutcome =
  | { accounts: unknown[]; connection: EnableBankingConnection; result: BankCompleteConnectionResult }
  | { error: unknown }
  | { result: BankCompleteConnectionResult };

export class EnableBankingProvider implements BankProvider {
  readonly id = 'enable_banking';
  readonly institutionProvider = AccountFinancialInstitutionProvider.ENABLE_BANKING;
  readonly transactionIdentity = { column: 'enableBankingTransactionId' as const, prefix: 'enable_banking' as const };

  constructor(private readonly deps: EnableBankingProviderDeps = {}) {}

  async completeConnection(input: BankCompleteConnectionInput): Promise<BankCompleteConnectionResult> {
    // Serialize callbacks so the one-time authorization code is exchanged once, even if the
    // bank's redirect is opened twice while the first request is still in flight.
    const outcome = await DI.em.transactional((em) => this.exchangeConsent(em, input));
    if ('error' in outcome) throw outcome.error;
    if (!('accounts' in outcome)) return outcome.result;

    const { accounts, connection, result } = outcome;
    let accountResult;
    try {
      accountResult = await createInitialEnableBankingAccounts(DI.em, connection, accounts);
    } catch (error) {
      return { ...result, postLinkError: error };
    }
    for (let added = 0; added < accountResult.accountsAdded; added += 1) {
      await recordAccountCreated(DI.em, connection.appuserKey, { method: 'bank_connection', platform: enableBankingPlatform(connection.returnTo) });
    }
    return { ...result, accountsCreated: accountResult.accountsCreated, offersHeld: accountResult.offersHeld, questionsHeld: accountResult.questionsHeld };
  }

  private async exchangeConsent(em: EntityManager, input: BankCompleteConnectionInput): Promise<ConsentExchangeOutcome> {
    const repository = em.getRepository(EnableBankingConnection);
    // The household before the connection, as everyone who ends or completes a bank link takes them.
    // Leaving the household ends the links it finds, so it waits until this one is saved, or finds it
    // gone. Both stay locked while the bank answers: the code it exchanges works only once.
    const pending = await repository.findByState(input.state);
    if (pending?.tenantKey) await lockTenant(em, pending.tenantKey.tenantKey);
    const connection = pending && await repository.lockByState(input.state);
    if (!connection) throw new NotFoundError('Enable Banking connection not found');
    const result = { accountsCreated: 0, bankConnectionKey: bankConnectionKeyOf(connection), returnTo: connection.returnTo ?? null };
    if (connection.status === EnableBankingConnectionStatus.LINKED) return { result };
    if (
      connection.status === EnableBankingConnectionStatus.ERROR
      || connection.status === EnableBankingConnectionStatus.EXPIRED
    ) {
      throw new ConflictError('Enable Banking connection is no longer pending');
    }
    // The callback has no session: the link creates the household's accounts on behalf of the
    // person who started it, so only while they may still change the household's shared data.
    // Checked before the code is exchanged, so a refused link never fetches the bank's data.
    if (!(await initiatorMayWrite(em, connection))) {
      await repository.changeToError(connection);
      return { error: new ForbiddenError('The person who started this bank link can no longer change this household.', ERROR_CODE.HOUSEHOLD_READ_ONLY) };
    }

    const migrationReview = { result: { ...result, migrationReviewKey: connection.enableBankingConnectionKey } };
    if (connection.status === EnableBankingConnectionStatus.AUTHORIZED && connection.sessionId) return migrationReview;

    let session;
    try {
      session = await this.clientFor(connection).exchangeSession(input.code);
    } catch (error) {
      await repository.changeToError(connection);
      return { error: mapEnableBankingError(error) };
    }

    if (session.accounts.length === 0) {
      await repository.changeToNoAccountsShared(connection, session.sessionId, new Date(session.access.validUntil));
      // Best-effort: a failure leaves the session to the revocation sweep.
      await revokeDeletedEnableBankingSession(em, connection);
      return { result: { ...result, noAccountsShared: true } };
    }

    const accessValidUntil = new Date(session.access.validUntil);
    if (await stageLegacyBankMigration(em, connection, { accessValidUntil, accounts: session.accounts, sessionId: session.sessionId })) {
      return migrationReview;
    }
    await repository.changeToLinked(connection, session.sessionId, accessValidUntil, connection.maxConsentValiditySeconds);
    return { accounts: session.accounts, connection, result };
  }

  /** The ASPSP name and country stored on each Enable Banking row; its id is the one the sync records. */
  async describeInstitutions(em: EntityManager, bankConnectionKeys: number[]): Promise<Map<number, BankConnectionInstitution>> {
    const institutions = new Map<number, BankConnectionInstitution>();
    if (bankConnectionKeys.length === 0) return institutions;
    const rows = await em.find(
      EnableBankingConnection,
      { bankConnectionKey: { bankConnectionKey: { $in: bankConnectionKeys } } },
      { fields: ['aspspCountry', 'aspspName', 'bankConnectionKey'] },
    );
    for (const row of rows) {
      const key = (row.bankConnectionKey as unknown as undefined | { bankConnectionKey?: number })?.bankConnectionKey;
      if (!key) continue;
      institutions.set(key, {
        country: row.aspspCountry,
        id: buildEnableBankingInstitutionRecordId({ country: row.aspspCountry, name: row.aspspName }),
        name: row.aspspName,
      });
    }
    return institutions;
  }

  async getBalances(connection: BankConnectionRef, accountId: string): Promise<BankProviderBalance[]> {
    const detail = await this.detailOf(connection);
    if (!detail) throw new NotFoundError('Enable Banking connection not found');
    try {
      const response = await this.adapterFor(detail).account(accountId).getBalances();
      return response.balances ?? [];
    } catch (error) {
      throw mapEnableBankingError(error);
    }
  }

  async getSessionStatus(connection: BankConnectionRef): Promise<BankSessionStatus> {
    const detail = await this.detailOf(connection);
    if (!detail?.sessionId) return 'unknown';
    try {
      const { status } = await this.clientFor(detail).getSession(detail.sessionId);
      return status === 'AUTHORIZED' ? 'active' : 'ended';
    } catch {
      // A failed session lookup says nothing about the consent.
      return 'unknown';
    }
  }

  async getTransactions(connection: BankConnectionRef, accountId: string, input?: BankTransactionsInput): Promise<BankProviderTransactions> {
    const detail = await this.detailOf(connection);
    if (!detail) throw new BankConnectionNotFoundError('Enable Banking connection not found');
    try {
      const response = await this.adapterFor(detail).account(accountId).getTransactions(input);
      return { ...response.transactions, ...(response.fetchedFrom ? { fetchedFrom: response.fetchedFrom } : {}) };
    } catch (error) {
      throw mapEnableBankingError(error);
    }
  }

  async listAccounts(connection: BankConnectionRef): Promise<BankAccountsResult> {
    const detail = await this.detailOf(connection);
    if (!detail) throw new NotFoundError('Enable Banking connection not found');
    const adapter = this.adapterFor(detail);
    const requisition = await adapter.requisition.getRequisitionById(detail.sessionId ?? detail.state);
    const accounts = await Promise.all((requisition.accounts ?? []).map(async (accountId) => {
      const [details, metadata] = await Promise.all([
        adapter.account(accountId).getDetails(),
        adapter.account(accountId).getMetadata(),
      ]);
      return {
        currency: details.account?.currency,
        externalId: accountId,
        iban: metadata.iban,
        institutionId: metadata.institution_id,
        name: details.account?.name,
        ownerName: details.account?.ownerName,
      };
    }));
    return {
      accounts,
      institutionId: requisition.institution_id,
      providerStatus: (requisition as { status?: string }).status,
    };
  }

  async listInstitutions(input: { appuserId: number; country?: string; tenantId?: number }): Promise<BankInstitution[]> {
    const resolved = await enableBankingCredentialService.resolveForNewLink(input.appuserId, input.tenantId);
    if (!resolved) throw new BadRequestError('No Enable Banking credential configured');
    const client = createEnableBankingClient(resolved.credential);
    try {
      const institutions = await client.listInstitutions({ country: input.country });
      return institutions.map((institution) => ({
        country: institution.country,
        id: encodeEnableBankingInstitutionId({ country: institution.country, name: institution.name }),
        logo: institution.logo ?? '',
        name: institution.name,
      }));
    } catch (error) {
      throw mapSessionlessCallError(error);
    }
  }

  async preflight(connection: BankConnectionRef): Promise<void> {
    const detail = await this.detailOf(connection);
    if (!detail) throw new UserActionRequiredError('Enable Banking connection not found');
    try {
      enableBankingCredentialService.decryptForConnection(detail);
    } catch (error) {
      throw new UserActionRequiredError(error instanceof Error ? error.message : 'Enable Banking credential could not be decrypted');
    }
  }

  async startConnection(input: BankStartConnectionInput): Promise<BankStartConnectionResult> {
    const institutionRef = decodeEnableBankingInstitutionId(input.institutionId);
    if (!institutionRef) throw new BadRequestError('Invalid institution id');
    // Checked before anything reaches Enable Banking: a connection the person may not Reconnect is a 404.
    const reconnects = await resolveReconnectTarget(DI.em, {
      appuserId: input.appuserId,
      institution: institutionRef,
      reconnectConnectionId: input.reconnectConnectionId,
      returnTo: input.returnTo,
      tenantId: input.tenantId,
    });

    // The user's own credential wins; otherwise the instance one, when this household may use it.
    const resolved = await enableBankingCredentialService.resolveForNewLink(input.appuserId, input.tenantId);
    if (!resolved) throw new BadRequestError('No Enable Banking credential configured');
    const client = createEnableBankingClient(resolved.credential);

    // `maximum_consent_validity` varies per bank and is never hardcoded.
    let institution;
    try {
      const institutions = await client.listInstitutions({ country: institutionRef.country });
      institution = institutions.find((candidate) => candidate.name === institutionRef.name);
    } catch (error) {
      throw mapSessionlessCallError(error);
    }
    if (!institution) throw new NotFoundError('Institution not found');
    const maxConsentValiditySeconds = institution.maximum_consent_validity;
    if (!maxConsentValiditySeconds) throw new InternalServerError('Enable Banking did not return a maximum consent validity for this institution');

    const tenant = await DI.em.findOne(Tenant, { tenantKey: input.tenantId });
    if (!tenant) throw new NotFoundError('Tenant not found');
    const appuser = await DI.em.findOneOrFail(Appuser, { appuserKey: input.appuserId });
    const state = randomUUID();
    const validUntil = new Date(Date.now() + maxConsentValiditySeconds * 1000).toISOString();

    let authorization;
    try {
      authorization = await client.startAuthorization({
        aspsp: { country: institutionRef.country, name: institutionRef.name },
        psuType: 'personal',
        redirectUrl: input.redirectUrl,
        state,
        validUntil,
      });
    } catch (error) {
      throw mapSessionlessCallError(error);
    }

    await DI.em.getRepository(EnableBankingConnection).createConnection(
      appuser,
      tenant,
      resolved.entity,
      state,
      institutionRef.name,
      institutionRef.country,
      maxConsentValiditySeconds,
      input.returnTo === EnableBankingReturnTo.MOBILE ? EnableBankingReturnTo.MOBILE : null,
      reconnects,
    );

    return { redirectUrl: authorization.url };
  }

  private adapterFor(connection: EnableBankingConnection) {
    return createEnableBankingSyncAdapter(connection, this.deps.clientFor ? { client: this.deps.clientFor(connection) } : {});
  }

  private clientFor(connection: EnableBankingConnection) {
    return this.deps.clientFor?.(connection) ?? createEnableBankingClient(enableBankingCredentialService.decryptForConnection(connection));
  }

  private detailOf(connection: BankConnectionRef): Promise<EnableBankingConnection | null> {
    return DI.em.findOne(
      EnableBankingConnection,
      { bankConnectionKey: getRef(DI.em, BankConnection, connection.bankConnectionKey), deletedAt: undefined },
      { populate: ['appuserKey', 'bankConnectionKey', 'enableBankingCredentialKey', 'tenantKey'] },
    );
  }
}

/**
 * Whether the person who started a link is still an active member of its household with a role
 * that changes shared data. Read fresh: their role may have changed while they were at the bank.
 */
async function initiatorMayWrite(em: EntityManager, connection: EnableBankingConnection): Promise<boolean> {
  if (!connection.tenantKey) return false;
  const membership = await em.findOne(
    AppuserTenant,
    { appuserKey: connection.appuserKey, deletedAt: null, recordActive: true, tenantKey: connection.tenantKey },
    { filters: false, refresh: true },
  );
  return householdCan(membership?.role, 'writeSharedData');
}

/** The `bankConnectionKey` of an Enable Banking row, throwing if the backfill has not run. */
function bankConnectionKeyOf(connection: EnableBankingConnection): number {
  const key = (connection.bankConnectionKey as unknown as undefined | { bankConnectionKey?: number })?.bankConnectionKey;
  if (!key) throw new Error('Enable Banking connection has no BankConnection row; run the start-up backfill');
  return key;
}

/**
 * Enable Banking `ErrorCode`s that say the session (the consent) is over, whatever the HTTP status
 * (https://enablebanking.com/docs/api/reference/#errorcode). Only these, and a 401, ask the user to
 * reconnect.
 */
const SESSION_ENDED_CODES = new Set(['CLOSED_SESSION', 'EXPIRED_SESSION', 'REVOKED_SESSION', 'SESSION_DOES_NOT_EXIST', 'WRONG_SESSION_STATUS']);

/** The bank's own rate limit, relayed by Enable Banking under whatever HTTP status. */
const RATE_LIMIT_CODES = new Set(['ASPSP_RATE_LIMIT_EXCEEDED']);

/**
 * The bank no longer serves the account asked for ("Account not found"): closed at the bank, or no
 * longer in the consent. Sent as a 400, but it is about this account, not the request or the session.
 */
const ACCOUNT_GONE_CODES = new Set(['ASPSP_ACCOUNT_NOT_ACCESSIBLE']);

/** Enable Banking's own call to the bank timed out ("Timeout interacting with ASPSP"). */
const TIMEOUT_CODES = new Set(['ASPSP_TIMEOUT']);

/**
 * The bank failed the call Enable Banking made to it ("Error interacting with ASPSP"), whatever the
 * HTTP status: seen as a 400 on `/balances` and `/transactions` while the session answered as
 * authorized. Of the other bank-side codes in the `ErrorCode` list, `ASPSP_TIMEOUT`,
 * `ASPSP_RATE_LIMIT_EXCEEDED` and `ASPSP_ACCOUNT_NOT_ACCESSIBLE` have their own meaning above,
 * `ASPSP_PSU_ACTION_REQUIRED` asks the person to act (below), and `ASPSP_PAYMENT_NOT_ACCESSIBLE` is
 * about payments; none of them says the bank is failing.
 */
const INSTITUTION_FAILURE_CODES = new Set(['ASPSP_ERROR']);

/** The bank needs the person to act before it answers ("PSU action is required to proceed"). */
const PSU_ACTION_REQUIRED_CODES = new Set(['ASPSP_PSU_ACTION_REQUIRED']);

/**
 * Map Enable Banking/Axios failures onto the interface's typed errors. `status` is kept so the
 * pre-existing `provider-failure.ts` classifiers keep working unchanged.
 *
 * A 400 is a rejected request, not a lost consent: a bank whose balances endpoint answers 400 on
 * every call still serves transactions, and a reconnect does not change that. The consent is over
 * only on a 401 that is not about the key, or a session-ended code. A 400 that says the bank itself failed (`ASPSP_ERROR`) is
 * the bank's outage, not a rejection. Enable Banking's own code and message ride along on
 * `providerError` for the sync's logs.
 *
 * Only a failed call is the provider's failure: an error answer from Enable Banking, or a network
 * failure on the way (a reset connection, a failed DNS lookup, a socket that timed out). Anything
 * else (a `TypeError` in the adapter, its own pagination guard, a credential that cannot be read)
 * is returned as it is, so the caller throws it as our own error: the sync reports it at once
 * instead of grouping it with the run's outages (`runBankSyncPhases`).
 */
export function mapEnableBankingError(error: unknown) {
  if (error instanceof BankProviderError) return error;
  if (!isEnableBankingCallFailure(error) && !isNetworkFailure(error)) return error;
  const mapped = mapToProviderError(error);
  const info = enableBankingErrorOf(error);
  if (info) mapped.providerError = info;
  return mapped;
}

/**
 * {@link mapEnableBankingError} for a call made before there is a session (the bank list, starting an
 * authorization). Nothing but the key signs it, so a 401 is about the key, never about a consent, and
 * so are the codes the key setup reads that way. Not a 401 that relays the bank's own answer: Enable
 * Banking asked the bank, so it took the key.
 */
function mapSessionlessCallError(error: unknown) {
  const mapped = mapEnableBankingError(error);
  if (!(mapped instanceof BankProviderError) || mapped instanceof ProviderApplicationInactiveError) return mapped;
  const info = mapped.providerError;
  const bankAnswered = Boolean(info?.code && (INSTITUTION_FAILURE_CODES.has(info.code) || PSU_ACTION_REQUIRED_CODES.has(info.code)));
  const keyRefused = isEnableBankingKeyNotAccepted(info) || (mapped instanceof ConsentExpiredError && !bankAnswered);
  if (!keyRefused) return mapped;
  const refused = new ProviderCredentialRefusedError('Enable Banking refused the key');
  refused.providerError = info;
  return refused;
}

function mapToProviderError(error: unknown): BankProviderError {
  const status = (error as null | { status?: unknown })?.status;
  const code = enableBankingErrorOf(error)?.code;
  // Before the consent: an application Enable Banking refuses fails every call, and only the
  // household can fix it there, whatever else the answer says.
  if (isEnableBankingApplicationInactive(status, enableBankingErrorOf(error))) return new ProviderApplicationInactiveError('Enable Banking says the application is not active');
  if (isEnableBankingKeyRefused(enableBankingErrorOf(error))) return new ProviderCredentialRefusedError('Enable Banking refused the key');
  if (code && ACCOUNT_GONE_CODES.has(code)) return new AccountUnavailableError('Enable Banking says the bank no longer gives access to this account');
  if (status === 429 || (code && RATE_LIMIT_CODES.has(code))) return new RateLimitedError('Enable Banking rate limit reached', retryAfterOf(error));
  if (status === 401 || (code && SESSION_ENDED_CODES.has(code))) {
    return new ConsentExpiredError('Enable Banking credential or consent is no longer valid', code === 'EXPIRED_SESSION');
  }
  // A slow bank, not Enable Banking being down: either Enable Banking's own call to the bank timed
  // out (it answered `ASPSP_TIMEOUT` or 408), or our request did while Enable Banking waited on the
  // bank (the client's `GatewayTimeoutError`, or a raw socket timeout; an HTTP 5xx from Enable Banking is a `BadGatewayError`).
  if ((code && TIMEOUT_CODES.has(code)) || enableBankingErrorOf(error)?.status === 408) return new ProviderTimeoutError('Enable Banking timed out waiting for the bank');
  if (error instanceof GatewayTimeoutError || isNetworkTimeout(error)) return new ProviderTimeoutError('Enable Banking request timed out waiting for the bank');
  // The bank itself failed, not our request: an outage at the bank, whatever else the status says.
  // A lost consent (401) and a timeout (408) above keep their own meaning.
  if (code && INSTITUTION_FAILURE_CODES.has(code)) return new InstitutionUnavailableError('Enable Banking says the bank failed to answer');
  // The bank needs the person to act (sign in again, confirm at the bank): a reconnect, whatever the status.
  if (code && PSU_ACTION_REQUIRED_CODES.has(code)) return new UserActionRequiredError('Enable Banking says the bank needs the user to act');
  if (status === 400) return new RequestRejectedError('Enable Banking rejected the request');
  // Any other refusal (`ACCESS_DENIED`, an IP the application does not allow): something about the
  // household's application or connection, never an outage that waiting fixes.
  if (status === 403) return new ProviderForbiddenError('Enable Banking refused the request as forbidden');
  if (status === 404) return new UserActionRequiredError('Enable Banking rejected the request; the user must reconnect');
  if (status === 502 || status === 503 || status === 504) return new UnavailableError('Enable Banking is temporarily unavailable');
  return new UnavailableError(errorText(error));
}

function retryAfterOf(error: unknown): number | undefined {
  const retryAfter = (error as null | { retryAfter?: unknown })?.retryAfter;
  return typeof retryAfter === 'number' ? retryAfter : undefined;
}

export const enableBankingProvider = new EnableBankingProvider();
