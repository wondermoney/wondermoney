import { isPrivateHttpHostname } from '@/lib/api/fetch-transport'
import { type AppEnvironment, isAppEnvironment } from '@/lib/env/env'

export const externalDestinations = {
  privacy: 'https://docs.wonder.money/about/privacy-policy',
  terms: 'https://docs.wonder.money/about/terms-of-service',
  // Where a person creates the one-time setup token Connect with SimpleFIN asks for.
  simplefinBridge: 'https://bridge.simplefin.org/',
  // Where a person ends a bank consent WonderMoney could not end itself.
  bankConsents: 'https://enablebanking.com/data-sharing-consents/',
} as const

const helpDocs = {
  de: 'https://docs.wonder.money/de',
  en: 'https://docs.wonder.money/en',
  es: 'https://docs.wonder.money/es',
  fr: 'https://docs.wonder.money/fr',
  it: 'https://docs.wonder.money/it',
  pt: 'https://docs.wonder.money/pt',
} as const

function docsLanguage(locale: string): keyof typeof helpDocs {
  const base = locale.trim().toLowerCase().split(/[-_]/)[0]
  return base === 'de' || base === 'pt' || base === 'es' || base === 'fr' || base === 'it' ? base : 'en'
}

/** The bare docs URL follows the browser language, which may differ from the app's. */
export function helpDocsUrl(locale: string): string {
  return helpDocs[docsLanguage(locale)]
}

/** Italian, German and French keep their navigation and show a notice above the English guide until it is translated. */
export const selfHostingDocs = {
  de: `${helpDocs.de}/docs/self-hosting`,
  en: `${helpDocs.en}/docs/self-hosting`,
  es: `${helpDocs.es}/docs/self-hosting`,
  fr: `${helpDocs.fr}/docs/self-hosting`,
  it: `${helpDocs.it}/docs/self-hosting`,
  pt: `${helpDocs.pt}/docs/self-hosting`,
} as const

export function selfHostingDocsUrl(locale: string): string {
  return selfHostingDocs[docsLanguage(locale)]
}

/** The docs' page for each release. The Italian, German and French addresses show the English pages under their own navigation. */
export const whatsNewDocs = {
  de: `${helpDocs.de}/docs/whats-new`,
  en: `${helpDocs.en}/docs/whats-new`,
  es: `${helpDocs.es}/docs/whats-new`,
  fr: `${helpDocs.fr}/docs/whats-new`,
  it: `${helpDocs.it}/docs/whats-new`,
  pt: `${helpDocs.pt}/docs/whats-new`,
} as const

export function whatsNewUrl(locale: string): string {
  return whatsNewDocs[docsLanguage(locale)]
}

export type AppDisplayInfo = Readonly<{
  version: string
  environment: AppEnvironment
}>

const approvedExternalDestinations = new Set<string>([
  ...Object.values(externalDestinations),
  ...Object.values(helpDocs),
  ...Object.values(selfHostingDocs),
  ...Object.values(whatsNewDocs),
])
const approvedVersion = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

export function isApprovedExternalDestination(candidate: string): boolean {
  try {
    const parsed = new URL(candidate)
    if (parsed.protocol !== 'https:') return false
    if (parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash) return false
    return approvedExternalDestinations.has(candidate) && parsed.href === candidate
  } catch {
    return false
  }
}

/**
 * Whether a data export's `downloadUrl`, as the signed-in server answered it, may be opened outside
 * the app. That link is not one of the approved pages above: it is a short-lived link to the
 * export file, signed for the server's file storage (`S3_PUBLIC_ENDPOINT`, or the storage
 * provider's own host), a host the app is never told. So, for this one flow only, it must be https,
 * or plain http on a host only the local network answers for (the rule the app applies to its own
 * server, `isPrivateHttpHostname`: storage such as MinIO on a home network), without credentials,
 * and either on the API's own origin or a presigned storage link (the AWS Signature Version 4
 * query the API's S3 client signs every such link with). Anything else, such as another scheme,
 * http on a public host or a plain address on another host, is refused.
 */
export function isExportDownloadDestination(candidate: string, apiBaseUrl: string | null): boolean {
  try {
    const parsed = new URL(candidate)
    const secure = parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isPrivateHttpHostname(parsed.hostname))
    if (!secure || parsed.username || parsed.password || parsed.hash) return false
    if (apiBaseUrl !== null && parsed.origin === new URL(apiBaseUrl).origin) return true
    const query = parsed.searchParams
    return query.get('X-Amz-Algorithm') === 'AWS4-HMAC-SHA256'
      && Boolean(query.get('X-Amz-Credential'))
      && Boolean(query.get('X-Amz-Signature'))
  } catch {
    return false
  }
}

export const SUPPORT_EMAIL = 'support@wonder.money'

export function buildSupportMailDestination(info: AppDisplayInfo): string | null {
  if (!approvedVersion.test(info.version)) return null
  if (!isAppEnvironment(info.environment)) return null
  const subject = encodeURIComponent('WonderMoney support')
  const body = encodeURIComponent(
    `App version: ${info.version}\nEnvironment: ${info.environment}`,
  )
  return `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`
}

export type FeedbackCategory = 'bug' | 'feature_request' | 'other'

const feedbackCategoryLabels: Readonly<Record<FeedbackCategory, string>> = {
  bug: 'Bug',
  feature_request: 'Feature request',
  other: 'Other',
}

/**
 * Builds the non-network support-mail channel with the category and the user's own
 * message.
 *
 * The telemetry ADR (docs/telemetry-adr.md) allows a `feedback_submitted` event, but
 * with `category` as its only property. The message text stays here, in the mail
 * channel it was written for, and never reaches PostHog; unlike web's Feedback.tsx,
 * the event carries no free text. The capture sits at the submit call site
 * (more-route.tsx), not in this pure builder.
 */
export function buildFeedbackMailDestination(
  info: AppDisplayInfo,
  feedback: { category: FeedbackCategory; message: string },
): string | null {
  if (!approvedVersion.test(info.version)) return null
  if (!isAppEnvironment(info.environment)) return null
  const trimmedMessage = feedback.message.trim()
  if (!trimmedMessage) return null

  const categoryLabel = feedbackCategoryLabels[feedback.category]
  const subject = encodeURIComponent(`WonderMoney feedback: ${categoryLabel}`)
  const body = encodeURIComponent(
    `Category: ${categoryLabel}\n\n${trimmedMessage}\n\nApp version: ${info.version}\nEnvironment: ${info.environment}`,
  )
  return `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`
}
