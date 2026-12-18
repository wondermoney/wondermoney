import { isPrivateHttpHostname } from '@/lib/api/fetch-transport'

import type { EnableBankingCredential } from './enable-banking-credential-contract'
import { ENABLE_BANKING_SETUP_STEP, type EnableBankingSetupScreenStepId } from './enable-banking-setup-view-model'

/**
 * The setup steps that move to a computer ("Finish on a computer"): creating the application and
 * activating it, both done in Enable Banking's Control Panel with the certificate at hand.
 */
export type BankKeyHandoffStep = typeof ENABLE_BANKING_SETUP_STEP.createApplication | typeof ENABLE_BANKING_SETUP_STEP.activate

export function isBankKeyHandoffStep(step: EnableBankingSetupScreenStepId): step is BankKeyHandoffStep {
  return step === ENABLE_BANKING_SETUP_STEP.createApplication || step === ENABLE_BANKING_SETUP_STEP.activate
}

/** The web app's locales; the app's pt-PT reads `pt`, and anything else it has no copy in reads `en`. */
const WEB_LOCALES = ['en', 'pt', 'es', 'it'] as const

function webLocale(language: string): (typeof WEB_LOCALES)[number] {
  const base = language.trim().toLowerCase().split(/[-_]/)[0]
  return WEB_LOCALES.find((locale) => locale === base) ?? 'en'
}

/**
 * The web app's link to the same setup step, for the person to open on a computer: its home in the
 * app's language, with `?bankKeyStep=<step>`, which opens the Enable Banking setup there (web's
 * `BankKeyWaitingCard`). Null without a web address the link can use: the server's `appUrl` must
 * be https (or plain http on a local-network host, as the app allows its own server), with no
 * credentials. An older server that does not report its web address gives null, and the action
 * is not offered.
 */
export function bankKeySetupWebUrl(appUrl: string | null | undefined, language: string, step: BankKeyHandoffStep): string | null {
  if (!appUrl) return null
  let base: URL
  try {
    base = new URL(appUrl)
  } catch {
    return null
  }
  const allowed = base.protocol === 'https:' || (base.protocol === 'http:' && isPrivateHttpHostname(base.hostname))
  if (!allowed || base.username || base.password) return null
  const url = new URL(`${base.pathname.replace(/\/+$/, '')}/${webLocale(language)}`, base.origin)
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
