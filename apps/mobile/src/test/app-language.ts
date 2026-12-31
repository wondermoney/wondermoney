import { ACCOUNT_LANGUAGE_KEY, createAppLanguage, LANGUAGE_KEY } from '@/lib/i18n/app-language'

/** The real language store over a phone in memory, whose settings a test reads and changes. */
export function memoryAppLanguage({ languages = ['en-US'], hasSetting = true, setting = null, stored = null, account = null, signedInBefore = false }: {
  languages?: string[]
  /** `false` is Android 12 or older. */
  hasSetting?: boolean
  setting?: string | null
  stored?: string | null
  account?: string | null
  signedInBefore?: boolean
} = {}) {
  const items = new Map<string, string>()
  if (stored !== null) items.set(LANGUAGE_KEY, stored)
  if (account !== null) items.set(ACCOUNT_LANGUAGE_KEY, account)
  const phone = {
    languages,
    setting,
    /** The storage can't be read, as before the phone is first unlocked. */
    locked: false,
    /** The phone neither gives nor takes the app's language. */
    settingFails: false,
  }
  const foreground: (() => void)[] = []
  /** The app started again: only the phone and the storage remember anything. */
  const launch = () => {
    const language = createAppLanguage({
      setting: hasSetting ? {
        get: () => (phone.settingFails ? null : phone.setting),
        set: (value) => { if (!phone.settingFails) phone.setting = value },
      } : null,
      phoneLanguages: () => phone.languages,
      store: {
        get: (key) => {
          if (phone.locked) throw new Error('locked')
          return items.get(key) ?? null
        },
        set: (key, value) => {
          if (phone.locked) throw new Error('locked')
          items.set(key, value)
        },
      },
      signedInBefore: () => signedInBefore,
      onForeground: (listener) => { foreground.push(listener) },
    })
    language.start()
    return language
  }
  return {
    phone,
    items,
    launch,
    /** The person changed something in the phone's settings and came back to the app. */
    changeInSettings: (next: Partial<typeof phone>) => {
      Object.assign(phone, next)
      foreground.forEach((listener) => listener())
    },
  }
}
