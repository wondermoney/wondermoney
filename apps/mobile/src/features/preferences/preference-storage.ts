import * as SecureStore from 'expo-secure-store'

import type { ThemePreference } from '@/components/providers/session-preferences-provider'

/**
 * Device-local theme and privacy-mode choices; the language is in `lib/i18n/app-language.ts`.
 * Plain, non-secret values kept in SecureStore only because it is the one key-value store
 * already wired into this app (see `lib/security/app-lock-preference.ts`).
 */
const THEME_KEY = 'wondermoney.theme-preference'
const PRIVACY_MODE_KEY = 'wondermoney.privacy-mode'

const THEMES: readonly ThemePreference[] = ['system', 'light', 'dark']

export type StoredPreferences = Readonly<{
  theme: ThemePreference | null
  /** Whether amounts are masked. `null` when nothing was stored yet. */
  privacyMode: boolean | null
}>

export type PreferenceStorage = Readonly<{
  load: () => Promise<StoredPreferences>
  saveTheme: (value: ThemePreference) => Promise<void>
  savePrivacyMode: (value: boolean) => Promise<void>
}>

const pick = <Value extends string>(allowed: readonly Value[], raw: string | null): Value | null =>
  raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as Value) : null

const pickBoolean = (raw: string | null): boolean | null => raw === 'on' ? true : raw === 'off' ? false : null

async function read(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key)
  } catch {
    return null
  }
}

async function write(key: string, value: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(key, value)
  } catch {
    // A failed write keeps the choice for this session; nothing to surface.
  }
}

export const secureStorePreferenceStorage: PreferenceStorage = {
  load: async () => {
    const [theme, privacyMode] = await Promise.all([read(THEME_KEY), read(PRIVACY_MODE_KEY)])
    return { theme: pick(THEMES, theme), privacyMode: pickBoolean(privacyMode) }
  },
  saveTheme: (value) => write(THEME_KEY, value),
  savePrivacyMode: (value) => write(PRIVACY_MODE_KEY, value ? 'on' : 'off'),
}
