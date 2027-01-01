import * as SecureStore from 'expo-secure-store'
import { z } from 'zod'

import { isValidApiBaseUrl } from '@/lib/api/fetch-transport'
import { knownValues, tolerantEnum } from '@/lib/api/runtime-schema'
import { DeadlineExceededError, withDeadline } from '@/lib/async/with-deadline'

/**
 * Which WonderMoney server the app talks to. The build has a default (EXPO_PUBLIC_API_BASE_URL);
 * someone running their own server can point the app at it from the sign-in screen. The choice
 * is kept in SecureStore and read synchronously at startup, before the API clients are built.
 */

const SERVER_URL_KEY = 'wondermoney.serverUrl'

export function readSavedServerUrl(): string | null {
  try {
    return SecureStore.getItem(SERVER_URL_KEY)
  } catch {
    return null
  }
}

export async function saveServerUrl(url: string | null): Promise<void> {
  if (url) await SecureStore.setItemAsync(SERVER_URL_KEY, url)
  else await SecureStore.deleteItemAsync(SERVER_URL_KEY)
}

/** An address as typed (`money.example.com/`) to a base URL (`https://money.example.com`), or null. */
export function normalizeServerUrl(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const url = new URL(withScheme)
    if (!isValidApiBaseUrl(withScheme)) return null
    if (!url.hostname.includes('.') && url.hostname !== 'localhost' && !/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)) return null
    return url.origin
  } catch {
    return null
  }
}

/** A base URL's host as people read it (`https://money.example.com:8443/api` → `money.example.com:8443`). */
export function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

const instanceSchema = z.object({
  apiVersion: z.number().int().positive(),
  supportEmail: z.string().email().nullable().optional().catch(undefined),
  // The web app's address (`APP_URL`), for a link opened on another device ("Finish on a
  // computer"). Absent on an older server, and malformed, it reads as absent.
  appUrl: z.string().min(1).optional().catch(undefined),
  // Which build the server runs. Optional so an older server that doesn't report them still
  // parses; the More screen leaves the server line out then.
  commit: z.string().nullable().optional(),
  features: z.object({
    ai: z.object({ assistant: z.boolean(), csvMapping: z.boolean(), enrichment: z.boolean(), monthlyStory: z.boolean(), ocr: z.boolean() }),
    // Whether the server can email the bank key setup's web link. Missing on an older server, which
    // has no endpoint for it: the setup offers the share sheet there.
    bankKeySetupEmail: z.boolean().optional().catch(undefined),
    bankSync: z.boolean(),
    // `instance` when the operator set a shared Enable Banking credential; absent on an older
    // server, which reads as `user` (everyone adds their own key).
    bankSyncCredentials: tolerantEnum(['instance', 'user'], 'user').optional(),
    // The bank-data providers the operator turned on (`simplefin` only when enabled). Optional,
    // and malformed reads as absent, so an older server still parses and offers none of them.
    bankSyncProviders: z.array(z.string()).optional().catch(undefined),
    contactForm: z.boolean(),
    // The chains whose crypto wallets the server can read (an explorer is configured for each);
    // empty when the feature is off. A chain this build doesn't know is dropped; an older server,
    // or a malformed value, reads as none.
    cryptoWalletChains: knownValues(['bitcoin', 'ethereum']).optional().catch(undefined),
    // The public read-only demo ("Try the demo" on the sign-in screen). Optional so an older
    // server that doesn't report it still parses; missing reads as off.
    demo: z.boolean().optional(),
    email: z.boolean(),
    // Whether someone without an account can look around the server's demo household as example
    // data. Absent on an older server, and malformed, it reads as absent: not offered.
    exampleData: z.boolean().optional().catch(undefined),
    fileStorage: z.boolean(),
    // Whether an amount for a goal can name its currency. Absent on an older server, which refuses
    // a body with it.
    goalAmountCurrency: z.boolean().optional().catch(undefined),
    // The same for a note with it.
    goalMoneyNotes: z.boolean().optional().catch(undefined),
    // Optional so an older server that doesn't report it still parses; the app reads a
    // missing value as "not offered" (see use-instance.ts).
    googleSignIn: z.boolean().optional(),
    marketData: z.boolean(),
    // What the server's market-data providers answer (`quote`, `dividends`). Absent on an older
    // server, and malformed, it reads as absent: `marketData` alone then says.
    marketDataCapabilities: z.array(z.string()).optional().catch(undefined),
    // Single sign-on through the operator's OIDC provider ("Sign in with <name>"); null when
    // off, absent on a server older than it.
    oidc: z.object({ name: z.string().min(1) }).nullable().optional(),
    // Passkey sign-in (better-auth's passkey plugin) and the hostname passkeys belong to, the web
    // app's. Absent on an older server: no passkeys. A malformed hostname reads as absent.
    passkey: z.boolean().optional(),
    passkeyRpId: z.string().min(1).optional().catch(undefined),
    // False under OIDC_ONLY: no password sign-in or sign-up. Absent on an older server (on).
    passwordSignIn: z.boolean().optional(),
    // Mobile push notifications. False or absent on an older server, which needed a setting: off.
    push: z.boolean().optional(),
    // PDF statement import: null when the server has no model for it. Absent on
    // an older server, and malformed, it reads as absent.
    statementImport: z.object({ maxBytes: z.number().int().positive(), maxPages: z.number().int().positive() }).nullable().optional().catch(undefined),
  }),
  // What to enter in Enable Banking's Control Panel to register an application for this server.
  // Null when Enable Banking is off; absent on an older server, and malformed, it reads as absent.
  enableBankingSetup: z.object({
    applicationDescription: z.string(),
    applicationName: z.string(),
    privacyUrl: z.string(),
    redirectUrl: z.string().min(1),
    termsUrl: z.string(),
  }).nullable().optional().catch(undefined),
  minAppVersion: z.string().nullable(),
  name: z.string().min(1),
  // True while the server has no accounts yet: the signed-out screen offers to set it up, and
  // the first account becomes the server's admin. Absent on an older server, and malformed, it
  // reads as false, so sign-in looks as it always has.
  setupRequired: z.boolean().optional().catch(undefined),
  // A mode this build doesn't know reads as 'unknown' instead of rejecting the server as
  // "not WonderMoney".
  signupMode: tolerantEnum(['open', 'invite', 'closed'], 'unknown'),
  // The release version (`dev` for a local build); absent on an older server.
  version: z.string().optional(),
})

export type InstanceDescription = z.infer<typeof instanceSchema>

export type ServerCheck =
  | { instance: InstanceDescription; status: 'ok' }
  | { minAppVersion: string; status: 'update-required' }
  | { status: 'not-wondermoney' }
  | { status: 'unreachable' }

export function isOlderVersion(version: string, minimum: string): boolean {
  const parse = (value: string) => value.split('.').map((part) => Number.parseInt(part, 10) || 0)
  const [a, b] = [parse(version), parse(minimum)]
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    if (diff !== 0) return diff < 0
  }
  return false
}

type InstanceFetch =
  | { instance: InstanceDescription; status: 'ok' }
  | { status: 'not-wondermoney' }
  | { status: 'unreachable' }

/** `GET /v1/instance` on `baseUrl`, parsed with the tolerant schema above. */
export async function fetchInstance(baseUrl: string, fetchImpl: typeof fetch = fetch): Promise<InstanceFetch> {
  let response: Response
  try {
    response = await withDeadline(fetchImpl(`${baseUrl}/v1/instance`, { headers: { Accept: 'application/json' } }))
  } catch {
    return { status: 'unreachable' }
  }
  if (!response.ok) return { status: 'not-wondermoney' }
  let parsed
  try {
    parsed = instanceSchema.safeParse(await withDeadline(response.json()))
  } catch (error: unknown) {
    if (error instanceof DeadlineExceededError) return { status: 'unreachable' }
    return { status: 'not-wondermoney' }
  }
  if (!parsed.success) return { status: 'not-wondermoney' }
  return { instance: parsed.data, status: 'ok' }
}

/** Asks a server to describe itself (`GET /v1/instance`) and whether this app version can use it. */
export async function checkServer(
  baseUrl: string,
  deps: { appVersion: string; fetchImpl?: typeof fetch },
): Promise<ServerCheck> {
  const fetched = await fetchInstance(baseUrl, deps.fetchImpl ?? fetch)
  if (fetched.status !== 'ok') return fetched
  const { minAppVersion } = fetched.instance
  if (minAppVersion && isOlderVersion(deps.appVersion, minAppVersion)) return { minAppVersion, status: 'update-required' }
  return fetched
}
