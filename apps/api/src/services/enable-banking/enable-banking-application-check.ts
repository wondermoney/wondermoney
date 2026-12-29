import { isEnableBankingSandboxAllowed } from '@config/enable-banking-instance';
import { BadRequestError, ERROR_CODE } from '@utils/errors';

import { createEnableBankingClient, type EnableBankingApplication, type EnableBankingClient } from './enable-banking-client.service';
import type { DecryptedEnableBankingCredential } from './enable-banking-credential.service';
import { enableBankingErrorOf, isEnableBankingKeyMismatch } from './enable-banking-error';
import { signEnableBankingJwt } from './enable-banking-jwt.service';

/** Enable Banking's application IDs are UUIDs (`GetApplicationResponse.kid`, "string (uuid4)"). */
const APPLICATION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Enable Banking's own code for a restricted application with no linked account, from any call. */
const NOT_ACTIVATED_CODES = new Set(['NO_ACCOUNTS_ADDED']);

/** Codes that mean Enable Banking does not accept this key for this `kid`. */
const UNKNOWN_APPLICATION_CODES = new Set(['UNAUTHORIZED_ACCESS', 'WRONG_CREDENTIALS_PROVIDED']);
const UNKNOWN_APPLICATION_STATUSES = new Set([401, 403, 404]);

/** `GET /application` answering these means the endpoint is not there for this application. */
const APPLICATION_ENDPOINT_MISSING_STATUSES = new Set([404, 405]);

export interface CheckEnableBankingCredentialOptions {
  /** Accept a Sandbox application (`ENABLE_BANKING_ALLOW_SANDBOX`, for development). */
  allowSandbox?: boolean;
  /** Builds the client; tests pass a stub. */
  createClient?: (credential: DecryptedEnableBankingCredential) => EnableBankingClient;
}

export class EnableBankingApplicationNotActivatedError extends BadRequestError {
  constructor() {
    super('This Enable Banking application is not activated yet. In the Control Panel, choose "Activate by linking accounts" and link one of your own bank accounts, then try again.', ERROR_CODE.ENABLE_BANKING_APPLICATION_NOT_ACTIVATED);
  }
}

export class EnableBankingApplicationNotFoundError extends BadRequestError {
  constructor() {
    super("Enable Banking does not recognise this application ID with this key. Check the ID, that the application was registered with this certificate or key, and that this server's clock is right.", ERROR_CODE.ENABLE_BANKING_APPLICATION_NOT_FOUND);
  }
}

export class EnableBankingApplicationSandboxError extends BadRequestError {
  constructor() {
    super('This Enable Banking application is a Sandbox application, which never connects to a real bank. Register a Production application instead.', ERROR_CODE.ENABLE_BANKING_APPLICATION_SANDBOX);
  }
}

export class EnableBankingCredentialRefusedError extends BadRequestError {
  constructor() {
    // Not "register the application again": that replaces the application just set up, and a new
    // one can take a few minutes to be accepted too (#1591).
    super('Enable Banking refused this key. A new application can take a few minutes to be accepted: try again in a few minutes.', ERROR_CODE.ENABLE_BANKING_CREDENTIAL_REFUSED);
  }
}

/**
 * The signed test calls a credential must pass before it is saved or activated, so that each wrong
 * application gets its own error:
 *
 * 1. The ID must be a UUID, and the key must sign a JWT; otherwise
 *    {@link EnableBankingApplicationNotFoundError}.
 * 2. `GET /application`, for its `environment`: one other than `PRODUCTION` is a Sandbox
 *    application ({@link EnableBankingApplicationSandboxError}), unless sandboxes are allowed. An
 *    absent field decides nothing, and a 404 or 405 (the endpoint not offered to this application)
 *    skips this step. Its `active` field is not trusted: a Restricted Production application
 *    activated by linking its owner's accounts may not report it.
 * 3. `GET /aspsps`, scoped to one country reported by the application when available. Only
 *    the outcome matters for activation, so there is no need to download the whole catalogue.
 *
 * From either call: `NO_ACCOUNTS_ADDED` is {@link EnableBankingApplicationNotActivatedError}; a 401,
 * 403 or 404 with a code saying the key is not accepted, or a 401 "Wrong signature" (which has no
 * code), is {@link EnableBankingApplicationNotFoundError}; any other 4xx but 429 is
 * {@link EnableBankingCredentialRefusedError}. A rate limit, a timeout or an outage is rethrown as
 * the client mapped it: the application may be fine.
 */
export async function checkEnableBankingCredential(credential: DecryptedEnableBankingCredential, options: CheckEnableBankingCredentialOptions = {}): Promise<void> {
  if (!APPLICATION_ID_PATTERN.test(credential.applicationId)) throw new EnableBankingApplicationNotFoundError();
  try {
    await signEnableBankingJwt(credential.applicationId, credential.privateKeyPem);
  } catch {
    // A pasted PEM that is not an RSA private key: no call can be signed with it.
    throw new EnableBankingApplicationNotFoundError();
  }

  const client = (options.createClient ?? createEnableBankingClient)(credential);
  const allowSandbox = options.allowSandbox ?? isEnableBankingSandboxAllowed();

  let application: EnableBankingApplication = {};
  try {
    application = await client.getApplication();
  } catch (error) {
    if (!APPLICATION_ENDPOINT_MISSING_STATUSES.has(providerStatusOf(error) ?? 0) || isUnknownApplication(error)) throw classifyCallError(error);
  }
  if (application.environment !== undefined && application.environment !== 'PRODUCTION' && !allowSandbox) throw new EnableBankingApplicationSandboxError();

  try {
    await client.listInstitutions({ country: application.countries?.[0] });
  } catch (error) {
    throw classifyCallError(error);
  }
}

/**
 * Our own error for what Enable Banking answered. A classified one keeps Enable Banking's error
 * code and HTTP status (`enableBankingError`, without its message), so the activation's analytics
 * can say which refusal it was (`bankKeyActivationProviderCode`); the response carries neither.
 */
function classifyCallError(error: unknown): unknown {
  const code = enableBankingErrorOf(error)?.code;
  if (code && NOT_ACTIVATED_CODES.has(code)) return keepProviderAnswer(new EnableBankingApplicationNotActivatedError(), error);
  if (isUnknownApplication(error)) return keepProviderAnswer(new EnableBankingApplicationNotFoundError(), error);
  const status = providerStatusOf(error);
  if (status !== undefined && status >= 400 && status < 500 && status !== 429) return keepProviderAnswer(new EnableBankingCredentialRefusedError(), error);
  return error;
}

function isUnknownApplication(error: unknown): boolean {
  const info = enableBankingErrorOf(error);
  if (isEnableBankingKeyMismatch(info)) return true;
  return Boolean(info?.code && UNKNOWN_APPLICATION_CODES.has(info.code) && UNKNOWN_APPLICATION_STATUSES.has(info.status ?? 0));
}

function keepProviderAnswer<E extends Error>(classified: E, error: unknown): E {
  const info = enableBankingErrorOf(error);
  if (!info) return classified;
  return Object.assign(classified, {
    enableBankingError: { ...(info.code === undefined ? {} : { code: info.code }), ...(info.status === undefined ? {} : { status: info.status }) },
  });
}

/** The HTTP status Enable Banking answered, as the client recorded it. */
function providerStatusOf(error: unknown): number | undefined {
  return enableBankingErrorOf(error)?.status;
}
