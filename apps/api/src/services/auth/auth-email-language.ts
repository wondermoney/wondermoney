import { SupportedLanguages } from '@entity/Appuser';
import { accountLocale } from '@utils/account-language';
import logger from '@utils/logger';
import { mapRouteLocaleToEmailLanguage, SIGNUP_ROUTE_LOCALES, type SignupRouteLocale } from '@validators/auth';

export interface AccountProfile { firstName: null | string; language: string }
export type AccountProfileLookup = (user: { email: string; id: string }) => Promise<AccountProfile | null>;

const LANGUAGES: readonly SupportedLanguages[] = Object.values(SupportedLanguages);

/**
 * Greet the current first name in the account's language. Before the account exists, use the
 * sign-up name and the page locale. A failed lookup must have the same fallback, since an
 * error specific to an existing address would reveal which addresses are registered.
 */
export async function authEmailRecipient(
  input: { appUrl: string; link: string; user: { email: string; id: string; name: string } },
  lookup: AccountProfileLookup,
): Promise<{ language: SupportedLanguages | undefined; name: string }> {
  let profile: AccountProfile | null = null;
  try {
    profile = await lookup(input.user);
  } catch (error) {
    logger.warn({ errorType: error instanceof Error ? error.constructor.name : typeof error }, 'Account lookup for an auth email failed; using the sign-up name and page locale');
  }
  const name = profile?.firstName?.trim() || input.user.name;
  const language = LANGUAGES.find((known) => known === profile?.language);
  if (language) return { language, name };
  const pageLocale = callbackLocale(input.link, input.appUrl);
  return { language: pageLocale ? mapRouteLocaleToEmailLanguage(pageLocale) : undefined, name };
}

/**
 * The link with its app `callbackURL` moved to the account's locale (`/en/auth/reset` →
 * `/pt/auth/reset`), so a person lands in the language their email is in. Only a callback on the
 * web app whose path starts with a locale changes; anything else (the mobile app's scheme, a
 * path without a locale) is left as it is, and so is everything outside `callbackURL`, the token
 * included.
 */
export function linkInAccountLocale(link: string, appUrl: string, language: SupportedLanguages): string {
  const url = parse(link);
  const callback = url?.searchParams.get('callbackURL');
  const parts = callback ? appCallbackParts(callback, appUrl) : undefined;
  if (!url || !parts) return link;
  const locale = accountLocale(language);
  if (parts.locale === locale) return link;
  url.searchParams.set('callbackURL', `${parts.base}/${locale}${parts.rest}`);
  return url.toString();
}

/** The web locale a link's app `callbackURL` starts with, if it has one. */
export function callbackLocale(link: string, appUrl: string): SignupRouteLocale | undefined {
  const callback = parse(link)?.searchParams.get('callbackURL');
  return callback ? appCallbackParts(callback, appUrl)?.locale : undefined;
}

/** A callback on the web app, split into the app's base, its locale segment and the rest. */
function appCallbackParts(callback: string, appUrl: string): undefined | { base: string; locale: SignupRouteLocale; rest: string } {
  const app = parse(appUrl);
  const target = parse(callback);
  if (!app || target?.origin !== app.origin) return undefined;
  const basePath = app.pathname.replace(/\/$/u, '');
  if (!target.pathname.startsWith(`${basePath}/`)) return undefined;
  const [segment = '', ...after] = target.pathname.slice(basePath.length + 1).split('/');
  if (!(SIGNUP_ROUTE_LOCALES as readonly string[]).includes(segment)) return undefined;
  const rest = `${after.length ? `/${after.join('/')}` : ''}${target.search}${target.hash}`;
  return { base: `${app.origin}${basePath}`, locale: segment as SignupRouteLocale, rest };
}

function parse(value: string): undefined | URL {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}
