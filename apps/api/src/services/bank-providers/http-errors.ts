import { BadGatewayError, BadRequestError, ERROR_CODE, TooManyRequestsError } from '@utils/errors';

import { AccountUnavailableError, ConsentExpiredError, ProviderApplicationInactiveError, ProviderCredentialRefusedError, ProviderForbiddenError, RateLimitedError, RequestRejectedError, UnavailableError, UserActionRequiredError } from './errors';

const APPLICATION_INACTIVE_MESSAGE = 'Enable Banking says this application is not active. Reactivate it in the Enable Banking Control Panel, or register a new one and add its key in Settings → Bank Provider.';
const CREDENTIAL_REFUSED_MESSAGE = 'Enable Banking refused this key. Check the application in the Enable Banking Control Panel, or add a new key in Settings → Bank Provider.';

/**
 * Translate the interface's typed provider failures into the HTTP errors the controllers and
 * the global handler already speak. The sync path uses the typed errors directly (they carry the
 * incident code); a request path needs a status and, for a rate limit, `Retry-After`. Never a 401:
 * the clients read that as their own session having ended.
 */
export function toHttpError(error: unknown): unknown {
  if (error instanceof RateLimitedError) return new TooManyRequestsError(error.message, error.retryAfterSeconds);
  if (error instanceof ProviderCredentialRefusedError) return new BadRequestError(CREDENTIAL_REFUSED_MESSAGE, ERROR_CODE.ENABLE_BANKING_CREDENTIAL_REFUSED);
  // An application the provider says is not active (or not activated yet) is the household's to fix
  // there: a 400 with the code the key setup already uses, so the bank list and a new bank link say
  // what to fix instead of failing as a generic error.
  if (error instanceof ProviderApplicationInactiveError) return new BadRequestError(APPLICATION_INACTIVE_MESSAGE, ERROR_CODE.ENABLE_BANKING_APPLICATION_NOT_ACTIVATED);
  // An account the bank no longer gives access to is a refused request on a request path: a 400, as
  // a `RequestRejectedError` gets, never the 410 the sync path's error carries. A refusal as
  // forbidden is the household's to act on, as a `UserActionRequiredError` is.
  if (error instanceof ConsentExpiredError || error instanceof UserActionRequiredError || error instanceof ProviderForbiddenError || error instanceof RequestRejectedError || error instanceof AccountUnavailableError) return new BadRequestError(error.message);
  if (error instanceof UnavailableError) return new BadGatewayError(error.message);
  return error;
}
