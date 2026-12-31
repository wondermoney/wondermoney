import * as SecureStore from 'expo-secure-store'
import { AppState } from 'react-native'

import type { LanguagePreference, SupportedLocale } from '@/components/providers/session-preferences-provider'
import { hasSignedInBefore } from '@/lib/auth/first-run-intro'

import { phoneLanguages, phoneLanguageSetting } from './phone-language'

/** The choice on a phone without a language setting per app; on the others the phone keeps it. */
export const LANGUAGE_KEY = 'wondermoney.language-preference'
/** The app language the account last heard of, `''` when it has to hear of the one in use. */
export const ACCOUNT_LANGUAGE_KEY = 'wondermoney.account-language'

const LANGUAGES: Readonly<Record<string, SupportedLocale>> = { de: 'de', en: 'en', es: 'es', fr: 'fr', it: 'it', pt: 'pt-PT' }

/** The app's language for a tag (`pt-BR` → `pt-PT`, `de_AT` → `de`), or `null` for one it does not have. */
export const supportedLocale = (tag: string | null | undefined): SupportedLocale | null =>
  LANGUAGES[tag?.trim().toLowerCase().split(/[-_]/)[0] ?? ''] ?? null

/** What the app reads and writes, so tests can stand in for the phone. */
export type AppLanguagePorts = Readonly<{
  /** `null` on Android 12 and older, which have no language setting for one app. */
  setting: Readonly<{ get: () => string | null; set: (language: string | null) => void }> | null
  phoneLanguages: () => readonly string[]
  store: Readonly<{ get: (key: string) => string | null; set: (key: string, value: string) => void }>
  signedInBefore: () => boolean
  onForeground: (listener: () => void) => void
}>

/**
 * The language chosen for the app. The phone's own setting for this app holds it, so the choice in
 * the app and the one in the phone's settings are the same, and the latest one counts.
 */
export function createAppLanguage({ setting, phoneLanguages: languages, store, signedInBefore, onForeground }: AppLanguagePorts) {
  const listeners = new Set<() => void>()
  let watching = false
  // Kept in memory too: a failed write keeps the choice for this session.
  const kept = new Map<string, string | null>()

  const read = (key: string): string | null => {
    const known = kept.get(key)
    if (known !== undefined) return known
    try {
      const value = store.get(key)
      kept.set(key, value)
      return value
    } catch {
      return null
    }
  }
  const write = (key: string, value: string) => {
    kept.set(key, value)
    try {
      store.set(key, value)
    } catch {
      // Nothing to surface.
    }
  }
  const notify = () => listeners.forEach((listener) => listener())

  const chosen = (): SupportedLocale | null => supportedLocale(setting ? setting.get() : read(LANGUAGE_KEY))
  const deviceLanguage = (): SupportedLocale => languages().map(supportedLocale).find((locale) => locale !== null) ?? 'en'
  const save = (language: SupportedLocale | null) => {
    if (setting) setting.set(language)
    write(LANGUAGE_KEY, setting || !language ? 'device' : language)
  }

  return {
    /**
     * Runs once when the app starts. A choice an earlier version kept to itself moves to the phone's
     * setting and wins over it, as does one made before the phone was updated to Android 13. Nobody's
     * language changes with that update: earlier versions looked only at the phone's first
     * language, so where a later one would now count, the language the person saw becomes their choice.
     */
    start() {
      try {
        const stored = store.get(LANGUAGE_KEY)
        const firstStart = store.get(ACCOUNT_LANGUAGE_KEY) === null
        const updated = firstStart && (stored !== null || signedInBefore())
        const storedChoice = supportedLocale(stored)

        if (storedChoice && setting) {
          save(storedChoice)
        } else if (updated && !chosen()) {
          const seen = supportedLocale(languages()[0]) ?? 'en'
          if (seen !== deviceLanguage()) save(seen)
        }
        // An account already knows the language of someone who updates. On a new phone it hears of a
        // choice made in the phone's settings, not of the language the phone happens to have.
        if (firstStart) write(ACCOUNT_LANGUAGE_KEY, updated || !chosen() ? chosen() ?? deviceLanguage() : '')
      } catch {
        // Storage can't be read (the phone was not unlocked yet): the next start does this.
      }
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (!watching) {
        watching = true
        // The phone's settings can only have changed while the app was away.
        onForeground(notify)
      }
      return () => { listeners.delete(listener) }
    },
    preference: (): LanguagePreference => chosen() ?? 'device',
    deviceLanguage,
    /** A choice made in the app. The account hears of it even when the app was in that language already. */
    choose(value: LanguagePreference) {
      save(value === 'device' ? null : value)
      write(ACCOUNT_LANGUAGE_KEY, '')
      notify()
    },
    accountLanguage: () => read(ACCOUNT_LANGUAGE_KEY),
    accountHeardOf(locale: SupportedLocale) {
      write(ACCOUNT_LANGUAGE_KEY, locale)
      notify()
    },
  }
}

export type AppLanguage = ReturnType<typeof createAppLanguage>

export const appLanguage: AppLanguage = createAppLanguage({
  setting: phoneLanguageSetting,
  phoneLanguages,
  store: {
    get: (key) => {
      const value: unknown = SecureStore.getItem(key)
      return typeof value === 'string' ? value : null
    },
    set: (key, value) => SecureStore.setItem(key, value),
  },
  signedInBefore: hasSignedInBefore,
  onForeground: (listener) => {
    AppState.addEventListener('change', (state) => { if (state === 'active') listener() })
  },
})
