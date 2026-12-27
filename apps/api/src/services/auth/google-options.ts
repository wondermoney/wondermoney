import type { GoogleOptions } from 'better-auth/social-providers';

import { ConfigurationError } from '@config/configuration';

/** Google Sign-in subset of the validated auth configuration (`config.auth`). */
export interface GoogleAuthConfig {
  readonly googleClientId?: null | string;
  readonly googleClientSecret?: null | string;
  readonly googleNativeAudience?: null | string;
}

/**
 * The browser flow uses `GOOGLE_CLIENT_ID`. The mobile app sends an ID token whose audience is the
 * client ID compiled into the app, which can be a different client; `GOOGLE_NATIVE_AUDIENCE` allows
 * it. The web client stays first: better-auth runs the browser flow with the first ID.
 */
export const configuredGoogleOptions = (input: GoogleAuthConfig = {}): GoogleOptions | undefined => {
  const clientId = input.googleClientId?.trim();
  const clientSecret = input.googleClientSecret?.trim();
  const audience = input.googleNativeAudience?.trim();
  if (audience && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(audience)) {
    throw new ConfigurationError('api', [{
      code: 'invalid-format',
      message: 'GOOGLE_NATIVE_AUDIENCE must be one Google OAuth client ID, ending in .apps.googleusercontent.com.',
      path: 'GOOGLE_NATIVE_AUDIENCE',
    }]);
  }
  if (!clientId || !clientSecret) return undefined;
  return { clientId: audience && audience !== clientId ? [clientId, audience] : clientId, clientSecret };
};
