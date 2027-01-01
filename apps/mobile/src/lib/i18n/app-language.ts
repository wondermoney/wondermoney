import * as SecureStore from 'expo-secure-store'
import { AppState } from 'react-native'

import type { LanguagePreference, SupportedLocale } from '@/components/providers/session-preferences-provider'
import { hasSignedInBefore } from '@/lib/auth/first-run-intro'

import { phoneLanguages, phoneLanguageSetting } from './phone-language'

/** The choice while the phone's settings don't hold it: Android 12 and older, or a phone that failed to take it. */
export const LANGUAGE_KEY = 'wondermoney.language-preference'
/** Who is signed in on this phone, and the app language their account last heard of. */
export const ACCOUNT_LANGUAGE_KEY = 'wondermoney.account-language'

const LANGUAGES: Readonly<Record<string, SupportedLocale>> = { de: 'de', en: 'en', es: 'es', fr: 'fr', it: 'it', pt: 'pt-PT' }

/** The app's language for a tag (`pt-BR` → `pt-PT`, `de_AT` → `de`), or `null` for one it does not have. */
export const supportedLocale = (tag: string | null | undefined): SupportedLocale | null =>
  LANGUAGES[tag?.trim().toLowerCase().split(/[-_]/)[0] ?? ''] ?? null

/**
 * `person` is the last one signed in here (server and id), `null` before anyone was. `language` is
 * what their account knows, `pending` when it has to hear of the language in use, `null` when that
 * is not known yet.
 */
type AccountLanguageRecord = Readonly<{ person: string | null; language: string | null }>
const PENDING = 'pending'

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
  let started = false
  /** Who is signed in now: `null` for nobody, `undefined` until the app knows. */
  let person: string | null | undefined
  // Kept in memory too: a failed write keeps the choice for this session.
  const kept = new Map<string, string | null>()

  const load = (key: string): string | null => {
    const known = kept.get(key)
    if (known !== undefined) return known
    const value = store.get(key)
    kept.set(key, value)
    return value
  }
  const read = (key: string): string | null => {
    try {
      return load(key)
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

  // A stored choice counts first: the phone's setting took over every other one.
  const chosen = (): SupportedLocale | null => supportedLocale(read(LANGUAGE_KEY)) ?? supportedLocale(setting?.get())
  const deviceLanguage = (): SupportedLocale => languages().map(supportedLocale).find((locale) => locale !== null) ?? 'en'
  const inUse = () => chosen() ?? deviceLanguage()
  const save = (language: SupportedLocale | null) => {
    setting?.set(language)
    const taken = setting !== null && supportedLocale(setting.get()) === language
    write(LANGUAGE_KEY, taken || !language ? 'device' : language)
  }

  const account = (): AccountLanguageRecord | null => {
    try {
      const value: unknown = JSON.parse(read(ACCOUNT_LANGUAGE_KEY) ?? 'null')
      return typeof value === 'object' ? value as AccountLanguageRecord | null : null
    } catch {
      return null
    }
  }
  const keepAccount = (record: AccountLanguageRecord) => write(ACCOUNT_LANGUAGE_KEY, JSON.stringify(record))

  /**
   * Signing in changes no account's language, whoever chose the one the phone is in: only a change
   * from here on is for the person who signs in. What the start left without a name is for the
   * person who was signed in already, never for the next one.
   */
  const settlePerson = () => {
    if (!started || person === undefined) return
    const record = account()
    if (person === null) {
      if (!record?.person && record?.language !== null) keepAccount({ person: null, language: null })
    } else if (record?.person !== person) {
      keepAccount({ person, language: (record?.person ? null : record?.language) ?? inUse() })
    }
  }

  /**
   * Runs when the app starts. A choice an earlier version kept to itself moves to the phone's
   * setting and wins over it, as does one made before the phone was updated to Android 13. Nobody's
   * language changes with that update: earlier versions looked only at the phone's first
   * language, so where a later one would now count, the language the person saw becomes their choice.
   * Accepted: someone who never signed in here can't be told from a new installation, and follows the phone.
   */
  const start = () => {
    try {
      const stored = load(LANGUAGE_KEY)
      const firstStart = load(ACCOUNT_LANGUAGE_KEY) === null
      const storedChoice = supportedLocale(stored)
      // Earlier versions never told the account of a language set in the iPhone's settings.
      const unheard = !storedChoice && chosen() !== null

      if (storedChoice && setting) {
        save(storedChoice)
      } else if (firstStart && (stored !== null || signedInBefore()) && !chosen()) {
        const seen = supportedLocale(languages()[0]) ?? 'en'
        if (seen !== deviceLanguage()) save(seen)
      }
      if (firstStart) keepAccount({ person: null, language: unheard ? PENDING : inUse() })
      started = true
      settlePerson()
    } catch {
      // Storage can't be read (the phone was not unlocked yet): done when the app comes to the foreground.
    }
  }

  const watch = () => {
    if (watching) return
    watching = true
    // The phone's settings can only have changed while the app was away.
    onForeground(() => {
      if (!started) start()
      notify()
    })
  }

  return {
    start() {
      start()
      if (!started) watch()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      watch()
      return () => { listeners.delete(listener) }
    },
    preference: (): LanguagePreference => chosen() ?? 'device',
    deviceLanguage,
    /** A choice made in the app. The account hears of it even when the app was in that language already. */
    choose(value: LanguagePreference) {
      save(value === 'device' ? null : value)
      if (person !== null) keepAccount({ person: person ?? account()?.person ?? null, language: PENDING })
      notify()
    },
    /** Who is signed in, as server and id; `null` for nobody. */
    signedIn(who: string | null) {
      person = who
      settlePerson()
    },
    /** The language the signed-in person's account has yet to hear of, or `null`. */
    owedToAccount(): SupportedLocale | null {
      const record = account()
      if (!started || !person || record?.person !== person) return null
      const language = inUse()
      return record.language === language ? null : language
    },
    accountHeardOf(who: string, locale: SupportedLocale) {
      if (account()?.person === who) keepAccount({ person: who, language: locale })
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
