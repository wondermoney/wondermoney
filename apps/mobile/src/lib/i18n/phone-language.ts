import { requireOptionalNativeModule } from 'expo'
import { getLocales } from 'expo-localization'

/** `modules/app-language`: what the phone's settings say about languages, for this app and in general. */
type AppLanguageModule = {
  /** iOS, and Android 13 or later: the phone has a language setting for each app. */
  hasSetting: boolean
  getSetting: () => string | null
  /** `null` clears the setting, so the app follows the phone's languages. */
  setSetting: (language: string | null) => void
  getPhoneLanguages: () => string[]
  getPhoneRegion: () => string | null
}

const native = requireOptionalNativeModule<AppLanguageModule>('AppLanguage')

/**
 * The language set for this app alone in the phone's settings, or `null` where phones have none. A
 * phone that fails to give or take it must not stop the app: `app-language.ts` checks what it took.
 */
export const phoneLanguageSetting = native?.hasSetting
  ? {
      get: () => {
        try {
          return native.getSetting()
        } catch {
          return null
        }
      },
      set: (language: string | null) => {
        try {
          native.setSetting(language)
        } catch {
          // Read back by the caller.
        }
      },
    }
  : null

/**
 * The phone's own languages, in the person's order. While a language is set for this app alone, iOS
 * lists that one first; Android leaves it out.
 */
export function phoneLanguages(): string[] {
  try {
    return native ? native.getPhoneLanguages() : getLocales().map((locale) => locale.languageTag)
  } catch {
    return []
  }
}

/**
 * The phone's country. Never the one a language set for this app brings: "Português (Portugal)" on
 * a phone in France is still France, and Android lists it first with its own region.
 */
export function phoneRegion(): string | null {
  try {
    return native ? native.getPhoneRegion() : getLocales()[0]?.regionCode ?? null
  } catch {
    return null
  }
}
