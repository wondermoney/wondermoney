import { routing } from "@/i18n/routing";

import { getBaseUrl } from "../utils/url";

export function resolveAuthLocale(locale: string) {
  return routing.locales.includes(locale as (typeof routing.locales)[number])
    ? locale
    : routing.defaultLocale;
}

export function deriveAuthLocaleFromPathname(pathname: string) {
  return resolveAuthLocale(pathname.split("/")[1] ?? "");
}

export function buildLocalizedAuthErrorPath(locale: string) {
  return `/${resolveAuthLocale(locale)}/auth/auth-code-error`;
}

export function buildLocalizedCheckEmailPath(locale: string) {
  return `/${resolveAuthLocale(locale)}/auth/check-email`;
}

export function buildLocalizedLoginPath(locale: string) {
  return `/${resolveAuthLocale(locale)}/auth/login`;
}

export function buildSafeAuthOrigin(_requestOrigin: string) {
  const configuredOrigin = getBaseUrl().replace(/\/$/, ""); // Remove trailing slash if present
  if (
    configuredOrigin &&
    configuredOrigin !== "undefined" &&
    configuredOrigin !== "null"
  ) {
    return configuredOrigin;
  }

  return "";
}
