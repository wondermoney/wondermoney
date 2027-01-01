import type { ConfigurationSource } from '@config/configuration';
import { readSecretFile } from '@utils/read-secret-file';

/**
 * What a new account must show before `POST /api/auth/sign-up/email` creates it
 * (`services/auth/signup-guard.ts`). Every part is off unless the operator configures it, so a
 * self-hosted server and a development machine sign up exactly as before.
 *
 * - `SIGNUP_RECAPTCHA_ENABLED` with `SIGNUP_RECAPTCHA_SECRET_KEY` (or, without it, the
 *   `RECAPTCHA_SECRET_KEY` the support form uses): a sign-up needs a reCAPTCHA v3 token
 *   (score 0.5 or more), which the web form sends in `x-captcha-response`, issued on the web app's
 *   hostname (from `APP_URL`) or one of `SIGNUP_RECAPTCHA_ALLOWED_HOSTNAMES`.
 * - The mobile app cannot run reCAPTCHA. It proves itself with platform attestation instead:
 *   Apple App Attest (`IOS_APP_TEAM_ID`, `IOS_APP_BUNDLE_ID`) and Google Play Integrity
 *   (`ANDROID_APP_PACKAGE`, `PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER`,
 *   `PLAY_INTEGRITY_SERVICE_ACCOUNT_FILE`, and `PLAY_INTEGRITY_DAILY_DECODE_LIMIT`, the most
 *   tokens sent to Google a day).
 * - `SIGNUP_APP_ATTESTATION_REQUIRED`: until it is on, a sign-up from the app (one that carries
 *   the Expo client's `expo-origin` header) may go without either, so app builds from before
 *   attestation keep working. Any client can send that header, so until then the protection is
 *   partial. Turn it on once the build that attests is the one people have. It changes only
 *   what the captcha asks of the app, so it needs `SIGNUP_RECAPTCHA_ENABLED`. Until then those
 *   sign-ups are held to `SIGNUP_APP_UNATTESTED_HOURLY_LIMIT` an hour across the server.
 *
 * Reading the settings touches no file: the worker imports better-auth too and must start
 * whatever the API's key file holds. The Play Integrity service account key is read when the
 * first token is decoded (`services/auth/play-integrity.ts`), and checked at the API's start-up
 * (`signupGuardProblems`, from `config/env.ts`). Problems never include a secret.
 */

export interface AppAttestConfiguration {
  /** Accept attestations from development-signed builds (Xcode, EAS development). Never in production. */
  allowDevelopment: boolean;
  bundleId: string;
  teamId: string;
}

export interface PlayIntegrityConfiguration {
  /** The Google Cloud project linked to the app in Play Console; the app prepares its token provider with it. */
  cloudProjectNumber: string;
  /** The most integrity tokens the server sends Google to decode in one UTC day, across every API process. */
  dailyDecodeLimit: number;
  packageName: string;
  /** The path of the service account's JSON key, read on first use. */
  serviceAccountFile: string;
}

export interface PlayIntegrityServiceAccount {
  clientEmail: string;
  privateKey: string;
}

export interface RecaptchaConfiguration {
  /** The hostnames a token may have been issued on; empty means the web app's (`signupRecaptchaHostnames`). */
  allowedHostnames: readonly string[];
  secretKey: string;
}

export interface SignupGuardConfiguration {
  appAttest: AppAttestConfiguration | null;
  /** Whether a sign-up from the app needs a verified attestation (it never skips the captcha otherwise). */
  appAttestationRequired: boolean;
  playIntegrity: null | PlayIntegrityConfiguration;
  /** reCAPTCHA on sign-up; null when it is off. */
  recaptcha: null | RecaptchaConfiguration;
  /**
   * The most app sign-ups without an attestation the server admits in one hour, across every API
   * process, while `appAttestationRequired` is off.
   */
  unattestedAppSignupHourlyLimit: number;
}

/**
 * App sign-ups without an attestation, across the server, in one hour. The per-address budget
 * (`appSignupUnattested`) is held by each API process in memory, so it is this that bounds them.
 */
export const DEFAULT_UNATTESTED_APP_SIGNUP_HOURLY_LIMIT = 100;

export const SIGNUP_GUARD_OFF: SignupGuardConfiguration = Object.freeze({
  appAttest: null,
  appAttestationRequired: false,
  playIntegrity: null,
  recaptcha: null,
  unattestedAppSignupHourlyLimit: DEFAULT_UNATTESTED_APP_SIGNUP_HOURLY_LIMIT,
});

/**
 * Google's default Play Integrity quota is 10,000 decodes a day per app; this keeps headroom under
 * it for other uses of the same quota, and for Google's day not starting at midnight UTC.
 * Each address gets a few verify calls an hour (`appAttestationAndroid`), so reaching it takes
 * many addresses.
 */
export const DEFAULT_PLAY_INTEGRITY_DAILY_DECODE_LIMIT = 8_000;

/** A bare, lower-case hostname: labels of letters, digits and hyphens, joined by dots. */
const HOSTNAME = /^(?=.{1,253}$)[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)*$/u;

export class SignupGuardConfigurationError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`Sign-up protection is misconfigured:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    this.name = 'SignupGuardConfigurationError';
    this.problems = problems;
  }
}

function isOn(source: ConfigurationSource, key: string): boolean {
  const setting = value(source, key)?.toLowerCase();
  return setting === '1' || setting === 'true' || setting === 'on' || setting === 'yes';
}

function value(source: ConfigurationSource, key: string): string | undefined {
  return source[key]?.trim() || undefined;
}

/** A whole-number setting of 1 or more, `fallback` when unset; null when it is set to anything else. */
function positiveWholeNumber(source: ConfigurationSource, key: string, fallback: number): null | number {
  const setting = value(source, key);
  if (setting === undefined) return fallback;
  const parsed = Number(setting);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
}

/**
 * The hostnames a sign-up's reCAPTCHA token may have been issued on: the ones the operator lists
 * (`SIGNUP_RECAPTCHA_ALLOWED_HOSTNAMES`), else the web app's own (`appUrl`, from `APP_URL`).
 */
export function signupRecaptchaHostnames(recaptcha: null | Pick<RecaptchaConfiguration, 'allowedHostnames'>, appUrl: string): string[] {
  return recaptcha?.allowedHostnames.length ? [...recaptcha.allowedHostnames] : [new URL(appUrl).hostname];
}

/**
 * Read the Play Integrity service account key at `path`. Throws a
 * {@link SignupGuardConfigurationError} naming the file, never its contents, when it can't be read
 * or isn't a service account key.
 */
export function readPlayIntegrityServiceAccount(path: string, readFile: (path: string) => string = readSecretFile): PlayIntegrityServiceAccount {
  let text: string;
  try {
    text = readFile(path);
  } catch (error) {
    const code = (error as null | { code?: unknown })?.code;
    throw new SignupGuardConfigurationError([
      `PLAY_INTEGRITY_SERVICE_ACCOUNT_FILE: cannot read ${path}${typeof code === 'string' ? ` (${code})` : ''}. Mount the service account's JSON key there, readable by the user the API runs as`,
    ]);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  const key = parsed as null | { client_email?: unknown; private_key?: unknown; type?: unknown };
  if (key?.type !== 'service_account' || typeof key.client_email !== 'string' || typeof key.private_key !== 'string') {
    throw new SignupGuardConfigurationError([
      `PLAY_INTEGRITY_SERVICE_ACCOUNT_FILE: ${path} is not a Google service account JSON key (type service_account, with client_email and private_key)`,
    ]);
  }
  return { clientEmail: key.client_email, privateKey: key.private_key };
}

/**
 * Read and check the sign-up protection settings, without reading any file. Throws a
 * {@link SignupGuardConfigurationError} listing every problem when a part is configured but
 * unusable.
 */
export function loadSignupGuardConfiguration(source: ConfigurationSource): SignupGuardConfiguration {
  const problems: string[] = [];

  const recaptchaOn = isOn(source, 'SIGNUP_RECAPTCHA_ENABLED');
  // The web app's sign-up and the public site's contact form can use different reCAPTCHA keys,
  // so sign-up has its own secret; the shared one is the fallback for a single key.
  const secretKey = value(source, 'SIGNUP_RECAPTCHA_SECRET_KEY') ?? value(source, 'RECAPTCHA_SECRET_KEY');
  if (recaptchaOn && !secretKey) {
    problems.push('SIGNUP_RECAPTCHA_SECRET_KEY (or RECAPTCHA_SECRET_KEY) is required when SIGNUP_RECAPTCHA_ENABLED is on: the reCAPTCHA v3 secret of the site key the web app uses');
  }
  const allowedHostnames = [...new Set((value(source, 'SIGNUP_RECAPTCHA_ALLOWED_HOSTNAMES') ?? '')
    .split(',')
    .map((hostname) => hostname.trim().toLowerCase())
    .filter(Boolean))];
  const notHostnames = allowedHostnames.filter((hostname) => !HOSTNAME.test(hostname));
  if (notHostnames.length > 0) {
    problems.push(`SIGNUP_RECAPTCHA_ALLOWED_HOSTNAMES must list bare hostnames, comma-separated (app.example.com), with no scheme, port or path: ${notHostnames.join(', ')}`);
  }
  const appAttestationRequired = isOn(source, 'SIGNUP_APP_ATTESTATION_REQUIRED');
  if (appAttestationRequired && !recaptchaOn) {
    problems.push('SIGNUP_APP_ATTESTATION_REQUIRED needs SIGNUP_RECAPTCHA_ENABLED: it takes away the app\'s exemption from the sign-up captcha, which is off');
  }
  const unattestedAppSignupHourlyLimit = positiveWholeNumber(source, 'SIGNUP_APP_UNATTESTED_HOURLY_LIMIT', DEFAULT_UNATTESTED_APP_SIGNUP_HOURLY_LIMIT);
  if (unattestedAppSignupHourlyLimit === null) {
    problems.push('SIGNUP_APP_UNATTESTED_HOURLY_LIMIT must be a whole number of 1 or more');
  }

  const teamId = value(source, 'IOS_APP_TEAM_ID');
  const bundleId = value(source, 'IOS_APP_BUNDLE_ID');
  if (Boolean(teamId) !== Boolean(bundleId)) {
    problems.push('IOS_APP_TEAM_ID and IOS_APP_BUNDLE_ID turn on App Attest together: set both, or neither');
  }
  const allowDevelopment = isOn(source, 'APP_ATTEST_ALLOW_DEVELOPMENT');
  if (allowDevelopment && value(source, 'NODE_ENV') === 'production' && !isOn(source, 'APP_ATTEST_ALLOW_DEVELOPMENT_IN_PRODUCTION')) {
    problems.push('APP_ATTEST_ALLOW_DEVELOPMENT is on in production: development-signed iOS builds would pass the sign-up check. Turn it off, or set APP_ATTEST_ALLOW_DEVELOPMENT_IN_PRODUCTION=true if this server is a test server');
  }
  const appAttest = teamId && bundleId ? { allowDevelopment, bundleId, teamId } : null;

  const packageName = value(source, 'ANDROID_APP_PACKAGE');
  const cloudProjectNumber = value(source, 'PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER');
  const serviceAccountFile = value(source, 'PLAY_INTEGRITY_SERVICE_ACCOUNT_FILE');
  const dailyDecodeLimit = positiveWholeNumber(source, 'PLAY_INTEGRITY_DAILY_DECODE_LIMIT', DEFAULT_PLAY_INTEGRITY_DAILY_DECODE_LIMIT);
  if (dailyDecodeLimit === null) {
    problems.push('PLAY_INTEGRITY_DAILY_DECODE_LIMIT must be a whole number of 1 or more');
  }
  let playIntegrity: null | PlayIntegrityConfiguration = null;
  if (cloudProjectNumber || serviceAccountFile) {
    if (!packageName) problems.push('ANDROID_APP_PACKAGE is required for Play Integrity: the Android app\'s package name');
    if (!cloudProjectNumber) problems.push('PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER is required for Play Integrity: the number of the Google Cloud project linked in Play Console');
    else if (!/^\d+$/u.test(cloudProjectNumber)) problems.push('PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER must be the project number (digits), not the project ID');
    if (!serviceAccountFile) problems.push('PLAY_INTEGRITY_SERVICE_ACCOUNT_FILE is required for Play Integrity: the path of a service account JSON key in that project');
    if (packageName && cloudProjectNumber && serviceAccountFile && dailyDecodeLimit !== null) {
      playIntegrity = { cloudProjectNumber, dailyDecodeLimit, packageName, serviceAccountFile };
    }
  }

  if (problems.length > 0 || unattestedAppSignupHourlyLimit === null) throw new SignupGuardConfigurationError(problems);
  return {
    appAttest,
    appAttestationRequired,
    playIntegrity,
    recaptcha: recaptchaOn && secretKey ? { allowedHostnames, secretKey } : null,
    unattestedAppSignupHourlyLimit,
  };
}

/**
 * Every problem with the sign-up protection settings, for the API's start-up check, including an
 * unreadable Play Integrity key file. Empty when they are fine or off.
 */
export function signupGuardProblems(source: ConfigurationSource, readFile: (path: string) => string = readSecretFile): string[] {
  let config: SignupGuardConfiguration;
  try {
    config = loadSignupGuardConfiguration(source);
  } catch (error) {
    if (error instanceof SignupGuardConfigurationError) return [...error.problems];
    throw error;
  }
  if (!config.playIntegrity) return [];
  try {
    readPlayIntegrityServiceAccount(config.playIntegrity.serviceAccountFile, readFile);
    return [];
  } catch (error) {
    if (error instanceof SignupGuardConfigurationError) return [...error.problems];
    throw error;
  }
}

/** Settings that take no effect as they stand, for a warning at the API's start-up. */
export function signupGuardWarnings(source: ConfigurationSource): string[] {
  const warnings: string[] = [];
  const recaptchaOn = isOn(source, 'SIGNUP_RECAPTCHA_ENABLED');
  const appAttestSet = Boolean(value(source, 'IOS_APP_TEAM_ID') || value(source, 'IOS_APP_BUNDLE_ID'));
  const playIntegritySet = Boolean(value(source, 'PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER') || value(source, 'PLAY_INTEGRITY_SERVICE_ACCOUNT_FILE'));
  if (!recaptchaOn && appAttestSet) {
    warnings.push('App Attest is configured (IOS_APP_TEAM_ID, IOS_APP_BUNDLE_ID) but SIGNUP_RECAPTCHA_ENABLED is off, so sign-up asks the app for nothing');
  }
  if (!recaptchaOn && playIntegritySet) {
    warnings.push('Play Integrity is configured (PLAY_INTEGRITY_*) but SIGNUP_RECAPTCHA_ENABLED is off, so sign-up asks the app for nothing');
  }
  if (value(source, 'ANDROID_APP_PACKAGE') && !playIntegritySet) {
    warnings.push('ANDROID_APP_PACKAGE is set without PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER and PLAY_INTEGRITY_SERVICE_ACCOUNT_FILE, so Play Integrity is off');
  }
  if (!recaptchaOn && value(source, 'SIGNUP_RECAPTCHA_ALLOWED_HOSTNAMES')) {
    warnings.push('SIGNUP_RECAPTCHA_ALLOWED_HOSTNAMES is set but SIGNUP_RECAPTCHA_ENABLED is off, so sign-up checks no reCAPTCHA token');
  }
  if (isOn(source, 'APP_ATTEST_ALLOW_DEVELOPMENT')) {
    warnings.push('APP_ATTEST_ALLOW_DEVELOPMENT is on: development-signed iOS builds pass the sign-up check');
  }
  return warnings;
}
