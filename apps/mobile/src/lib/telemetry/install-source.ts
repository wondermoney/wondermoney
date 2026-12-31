import { STORE_PAGE_IDS } from '@wondermoney/shared/analytics'
import { getInstallReferrerAsync } from 'expo-application'
import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'

import { withDeadline } from '@/lib/async/with-deadline'

import { readTelemetryPreferences } from './telemetry-preference'

export const INSTALL_SOURCE_USED_KEY = 'wondermoney.play-source-used'
/** How often, and for how long in all, a sign-up asks Google Play before it goes on without a page. */
export const PLAY_TRIES = 3
export const PLAY_DEADLINE_MS = 1_500
const PLAY_RETRY_DELAY_MS = 200

const pages = new Set<string>(STORE_PAGE_IDS)
const positions = new Set(['homepage_hero', 'homepage_faq', 'footer'])

/**
 * The website page an install came from, credited to the first account created on the install.
 * Only `provisionAppUser` reads it, and only once the API has said that the account is new.
 */
export type InstallSource = Readonly<{
  /** Whether to ask at all: usage analytics is on here and no account has used the source yet. */
  isOpen: () => boolean
  /** The page's id, or undefined: no tag of ours, no answer from Play, or analytics turned off. */
  read: () => Promise<string | undefined>
  /** The account exists: no later account on this install gets the source. */
  close: () => void
}>

/**
 * The page id in one of the website's own Play links (`apps/landing/src/lib/storeLinks.ts`). Play
 * can hand the tag back percent-encoded and with parameters of its own, which are ignored. Our two
 * must each be there once, with a value the website sends.
 */
export function sourceFromReferrer(raw: string): string | undefined {
  let decoded: string
  try {
    decoded = decodeURIComponent(raw)
  } catch {
    return undefined
  }
  const fields = decoded.split('&')
  const only = (name: string) => {
    const values = fields.filter((field) => field.startsWith(`${name}=`))
    return values.length === 1 ? values[0].slice(name.length + 1) : undefined
  }
  const page = only('utm_source')
  const position = only('utm_campaign')
  return page && pages.has(page) && position && positions.has(position) ? page : undefined
}

async function askPlay(): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await getInstallReferrerAsync()
    } catch (error) {
      if (attempt === PLAY_TRIES) throw error
      await new Promise((resolve) => setTimeout(resolve, PLAY_RETRY_DELAY_MS))
    }
  }
}

export const playInstallSource: InstallSource = {
  isOpen: () => {
    if (Platform.OS !== 'android' || !readTelemetryPreferences().analytics) return false
    try {
      return SecureStore.getItem(INSTALL_SOURCE_USED_KEY) === null
    } catch {
      return false
    }
  },
  read: async () => {
    try {
      const raw = await withDeadline(askPlay(), PLAY_DEADLINE_MS)
      // Turned off while Play was answering.
      return readTelemetryPreferences().analytics ? sourceFromReferrer(raw) : undefined
    } catch {
      return undefined
    }
  },
  close: () => {
    try {
      SecureStore.setItem(INSTALL_SOURCE_USED_KEY, '1')
    } catch {
      // Storage that can't be written must not undo a sign-up.
    }
  },
}
