import { ApiError } from '@/lib/api/errors'
import { isPrivateHttpHostname } from '@/lib/api/fetch-transport'

import type { EnableBankingCredential } from './enable-banking-credential-contract'
import type { EnableBankingSetupScreenStepId } from './enable-banking-setup-view-model'

/** What came of asking for the link by email: where it went, or why it did not. */
export type BankKeyLinkEmailResult =
  | Readonly<{ status: 'sent'; emailAddress: string }>
  | Readonly<{ status: 'rate-limited' | 'failed' }>

/** Why the email did not go: the account asked too often (429), or anything else. */
export function bankKeyLinkEmailFailure(error: unknown): BankKeyLinkEmailResult {
  return { status: error instanceof ApiError && error.status === 429 ? 'rate-limited' : 'failed' }
}

/** The web app's locales; the app's pt-PT reads `pt`, and anything else it has no copy in reads `en`. */
const WEB_LOCALES = ['en', 'pt', 'es', 'it', 'fr', 'de'] as const

function webLocale(language: string): (typeof WEB_LOCALES)[number] {
  const base = language.trim().toLowerCase().split(/[-_]/)[0]
  return WEB_LOCALES.find((locale) => locale === base) ?? 'en'
}

/**
 * Languages the web app may not have yet: a self-hosted one can be older than this app, and then
 * `/de` is a page not found. Their links name no language, and the web app sends the person to the
 * one their browser asks for, with the step kept.
 */
const NEW_WEB_LOCALES: readonly string[] = ['de']

/**
 * The web app's link to the same setup step, for the person to open on a computer: its home in the
 * app's language (or none, see `NEW_WEB_LOCALES`), with `?bankKeyStep=<step>`, which opens the
 * Enable Banking setup there (web's `BankKeyWaitingCard`). Null without a web address the link can
 * use: the server's `appUrl` must be https (or plain http on a local-network host, as the app allows
 * its own server), with no credentials. An older server that does not report its web address gives
 * null, and neither the email nor the share sheet is offered.
 */
export function bankKeySetupWebUrl(appUrl: string | null | undefined, language: string, step: EnableBankingSetupScreenStepId): string | null {
  if (!appUrl) return null
  let base: URL
  try {
    base = new URL(appUrl)
  } catch {
    return null
  }
  const allowed = base.protocol === 'https:' || (base.protocol === 'http:' && isPrivateHttpHostname(base.hostname))
  if (!allowed || base.username || base.password) return null
  const locale = webLocale(language)
  const home = base.pathname.replace(/\/+$/, '')
  const url = new URL(NEW_WEB_LOCALES.includes(locale) ? home || '/' : `${home}/${locale}`, base.origin)
  url.searchParams.set('bankKeyStep', step)
  return url.toString()
}

/**
 * Whether Home shows the waiting-key card: a key WonderMoney generated waits for its activation
 * and the person has no active key. Web's `isBankKeyWaiting`.
 */
export function isBankKeyWaiting(credential: EnableBankingCredential | undefined): boolean {
  return Boolean(credential?.pending) && credential?.status !== 'active'
}
