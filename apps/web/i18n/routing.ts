import { defineRouting } from "next-intl/routing";

/** Remembers the language a visitor last used. */
export const LOCALE_COOKIE_NAME = "WONDERMONEY_LOCALE";

export const routing = defineRouting({
  // A list of all locales that are supported
  locales: ["en", "pt", "es", "it", "fr", "de"],
  // Used when no locale matches
  defaultLocale: "en",
  localePrefix: "always",
  localeDetection: true,
  localeCookie: {
    name: LOCALE_COOKIE_NAME,
    // Expire in one year
    maxAge: 60 * 60 * 24 * 365,
  },
});
