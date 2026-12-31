import { useEffect, useSyncExternalStore } from 'react'
import { z } from 'zod'

import { useOptionalProductRuntime } from '@/components/providers/product-runtime-provider'
import { type SupportedLocale, useOptionalSessionPreferences } from '@/components/providers/session-preferences-provider'
import type { ApiClient } from '@/lib/api/client'
import { isValidationRefusal } from '@/lib/api/errors'
import { writeEndpoint } from '@/lib/api/runtime-schema'
import { type AppLanguage, appLanguage } from '@/lib/i18n/app-language'

/** The account language the API stores: emails and other server-written texts go out in it. */
export type AccountLanguage = 'DE' | 'EN' | 'ES' | 'FR' | 'IT' | 'PT'

const ACCOUNT_LANGUAGE: Readonly<Record<SupportedLocale, AccountLanguage>> = { de: 'DE', en: 'EN', es: 'ES', fr: 'FR', it: 'IT', 'pt-PT': 'PT' }

/** The account language for an app locale (`de` → `DE`, `es` → `ES`, `fr` → `FR`, `it` → `IT`, `pt-PT` → `PT`). */
export const toAccountLanguage = (locale: SupportedLocale): AccountLanguage => ACCOUNT_LANGUAGE[locale]

/**
 * `PATCH /v1/user/:userId` with the account language. The API resolves the account from the
 * session; the path names the current principal only because the route has a segment.
 */
export function accountLanguageEndpoint(userId: string) {
  return writeEndpoint({
    method: 'PATCH',
    path: `/v1/user/${encodeURIComponent(userId)}`,
    schema: z.undefined(),
    successStatuses: [200],
  })
}

/** The languages a server still in use may not know, because it is older than the app. */
const NEWER_LANGUAGES: ReadonlySet<AccountLanguage> = new Set(['FR', 'DE'])

/**
 * Saves the account language. A server that predates French or German refuses it: the account is
 * set to English instead, as a sign-up from a phone in that language is there, and the app stays in
 * the person's language.
 */
export async function saveAccountLanguage(apiClient: ApiClient, userId: string, language: AccountLanguage): Promise<void> {
  const send = (value: AccountLanguage) => apiClient.write(accountLanguageEndpoint(userId), { body: { language: value }, commit: () => undefined })
  try {
    await send(language)
  } catch (error) {
    if (!NEWER_LANGUAGES.has(language) || !isValidationRefusal(error)) throw error
    await send('EN')
  }
}

/**
 * Keeps the signed-in person's account, and so their emails, in the language in use, whether it was
 * chosen in the app or in the phone's settings. It sends a change once, not on every start: a server
 * that refuses the language keeps the one it had, and only a send that got no answer runs again, on
 * the next start. Off for the shared demo account.
 */
export function useAccountLanguageSync(enabled: boolean, language: Pick<AppLanguage, 'accountHeardOf' | 'accountLanguage' | 'subscribe'> = appLanguage): void {
  const runtime = useOptionalProductRuntime()?.runtime
  const locale = useOptionalSessionPreferences()?.resolvedLocale
  const known = useSyncExternalStore(language.subscribe, language.accountLanguage, language.accountLanguage)
  useEffect(() => {
    if (!enabled || !runtime || !locale || known === null || known === locale) return
    let current = true
    const heard = () => { if (current) language.accountHeardOf(locale) }
    saveAccountLanguage(runtime.apiClient, runtime.principalId, toAccountLanguage(locale)).then(heard, (error: unknown) => {
      if (isValidationRefusal(error)) heard()
    })
    return () => { current = false }
  }, [enabled, known, language, locale, runtime])
}
