import type { Lang } from "@/lib/i18nLocale";

/** The public repository. */
export const GITHUB_URL = "https://github.com/wondermoney/wondermoney";

/** The community server. */
export const DISCORD_URL = "https://discord.gg/9qKZ7gEaAP";

/** The Stripe Payment Link for voluntary contributions; the payer chooses the amount. */
export const CONTRIBUTE_URL = "https://buy.stripe.com/28E28qezX1Pv8V54dr2VG00";

/** Languages docs.wonder.money is written in; the rest read the English guide. */
const DOCS_LANGS: ReadonlyArray<Lang> = ["en", "pt", "es"];

/** The self-hosting guide on docs.wonder.money, in the page's language when the docs have it. */
export function selfHostingDocsUrl(locale: Lang): string {
  const lang = DOCS_LANGS.includes(locale) ? locale : "en";
  return `https://docs.wonder.money/${lang}/docs/self-hosting`;
}

/** The privacy policy on docs.wonder.money, in the page's language when the docs have it. */
export function privacyPolicyUrl(locale: Lang): string {
  const prefix = locale !== "en" && DOCS_LANGS.includes(locale) ? `/${locale}` : "";
  return `https://docs.wonder.money${prefix}/about/privacy-policy`;
}
