import defaults from './defaults.json';

/**
 * The Enable Banking Control Panel values a server hands out by default, for registering a
 * person's own application (`GET /v1/instance`'s `enableBankingSetup`). The API serves them, the
 * web setup wizard copies them, and the bank setup guide quotes them. They live in
 * `defaults.json` so the docs check (`apps/docs/scripts/check-enable-banking-values.mjs`) can read
 * them too, and fail when the guide drifts from them.
 */

/** WonderMoney's privacy policy, which a person registering an application for personal use can point at. */
export const ENABLE_BANKING_DEFAULT_PRIVACY_URL: string = defaults.privacyUrl;

/** WonderMoney's terms of service, likewise. */
export const ENABLE_BANKING_DEFAULT_TERMS_URL: string = defaults.termsUrl;

/** Where Enable Banking sends the browser back to, on the API's own address. */
export const ENABLE_BANKING_CALLBACK_PATH: string = defaults.callbackPath;

/** Same first UUID as the activation endpoint, including labels and line-wrapped IDs. */
export function extractApplicationId(text: string): string | null {
  return /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(text.replace(/\s+/g, ''))?.[0] ?? null;
}

/** A common mix-up when copying values between the wizard and the Control Panel. */
export function looksLikePem(text: string): boolean {
  return /-----BEGIN [A-Z ]+-----/.test(text);
}

/**
 * The signer accepts PKCS#8 and the API also converts PKCS#1 RSA keys. Check only
 * the envelope and nonempty base64 body here. Signing and matching stay on the server.
 */
export function isPrivateKeyPem(text: string): boolean {
  return /-----BEGIN (RSA )?PRIVATE KEY-----\s*[A-Za-z0-9+/][A-Za-z0-9+/=\s]*-----END \1PRIVATE KEY-----/.test(text);
}
