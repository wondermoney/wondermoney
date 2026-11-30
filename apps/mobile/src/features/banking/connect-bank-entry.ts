import { ANALYTICS_BANK_KEY_SETUP_ENTRIES, type AnalyticsBankKeySetupEntry } from '@wondermoney/shared/analytics'

/**
 * Where the bank picker was opened from, for the key setup's analytics (`bank_key_setup_started`,
 * #737). Each caller opens the picker with its own `?entry=`; first run opens it with the
 * journey's version instead (`features/onboarding/onboarding-bank-connect.ts`), which reads as
 * `first_run`.
 */
export type ConnectBankEntry = Extract<AnalyticsBankKeySetupEntry, 'add_account' | 'home_card' | 'settings'>

const BANK_CONNECT_PATH = '/more/banking/connect'

export function connectBankHref(entry: ConnectBankEntry): `/more/banking/connect?entry=${ConnectBankEntry}` {
  return `${BANK_CONNECT_PATH}?entry=${entry}`
}

/**
 * The entry the picker was opened with. Opened from first run, that wins; a missing or unknown
 * `entry` (an older link, a return after signing in again from an older build) reads as `settings`,
 * where Bank connections lives.
 */
export function parseConnectBankEntry(raw: string | string[] | undefined, onboardingVersion: number | null): AnalyticsBankKeySetupEntry {
  if (onboardingVersion !== null) return 'first_run'
  const value = Array.isArray(raw) ? raw[0] : raw
  return (ANALYTICS_BANK_KEY_SETUP_ENTRIES as readonly string[]).includes(value ?? '') ? (value as AnalyticsBankKeySetupEntry) : 'settings'
}
