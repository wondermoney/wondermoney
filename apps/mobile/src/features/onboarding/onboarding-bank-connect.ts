import type { Href } from 'expo-router'

/**
 * Onboarding's "Connect a bank" opens the bank picker under (app) with the journey's version.
 * The onboarding gate leaves that picker alone while the journey is required, and the picker
 * completes the journey once the bank says the connection went through.
 */
const BANK_CONNECT_PATH = '/more/banking/connect'
const VERSION_PARAM = 'onboarding'

export function onboardingBankConnectHref(version: number): Href {
  return `${BANK_CONNECT_PATH}?${VERSION_PARAM}=${version}` as Href
}

/** True on the bank picker, the one (app) screen the journey opens before it is completed. */
export function isOnboardingBankConnectPath(pathname: string | null | undefined): boolean {
  return pathname === BANK_CONNECT_PATH
}

/** The journey version the picker was opened with, or null when it was not opened from onboarding. */
export function parseOnboardingVersionParam(raw: string | string[] | undefined): number | null {
  const value = Array.isArray(raw) ? raw[0] : raw
  if (value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null
}
