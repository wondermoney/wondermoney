import * as Crypto from 'expo-crypto'
import * as SecureStore from 'expo-secure-store'
import { z } from 'zod'

import { getApiOrigin } from './cookie-prefix'
import { parseInviteDeepLink } from './parse-invite-deep-link'
import { parseRecoveryDeepLink } from './parse-recovery-deep-link'

/*
 * Which server each invite and password-reset link belongs to. A link names no server, so it is
 * bound to the one in use when the app first sees it. The record outlives the app: reopened from
 * Recents, Android starts it with the same link again, by then perhaps on another server, which
 * must never see the first one's token. Only a digest of the token is kept.
 */

const KEY = 'wondermoney.linkServers'
/** Longer than a server keeps an invite (7 days) or a password reset good. */
const KEPT_MS = 30 * 24 * 60 * 60 * 1000
/** Keeps the record under the 2 kB Android's keychain is meant for. */
const KEPT_LINKS = 10

const recordsSchema = z.array(z.object({
  digest: z.string(),
  server: z.string(),
  /** The person was told that the link belongs to another server (`isFirstRefusal`). */
  told: z.boolean().optional(),
  until: z.number(),
}))
type LinkRecord = z.infer<typeof recordsSchema>[number]

/**
 * `tapped`: the person tapped it just now, so it belongs to the server in use.
 * `replayable`: the link the phone holds, which may be an old one Android started the app with.
 */
export type LinkSighting = 'tapped' | 'replayable'

/** `unknown`: the record can't tell, so the link is not followed. */
export type LinkVerdict = 'usable' | 'other-server' | 'unknown'

/** The one-time token a link carries; null for every other link. */
export function linkToken(url: string | null): string | null {
  const invite = parseInviteDeepLink(url)
  if (invite.type === 'invite') return invite.token
  const recovery = parseRecoveryDeepLink(url)
  return recovery.type === 'recovery' ? recovery.token : null
}

/**
 * Binds a token to `server` and says whether the app may use it there. A replayable link keeps the
 * server it was first seen on. When the keychain can't be read or written the answer is no: the
 * next start could not tell where the token belongs. A record that is there and makes no sense
 * stays that way, so a tap, which needs nothing from it, starts it again.
 */
export async function bindTokenToServer(token: string, server: string, sighting: LinkSighting): Promise<LinkVerdict> {
  try {
    const origin = getApiOrigin(server)
    const digest = await digestOf(token)
    // From here on nothing waits, so two links can't overwrite each other's record.
    const now = Date.now()
    const records = readRecords()
    if (records === null && sighting === 'replayable') return 'unknown'
    const kept = (records ?? []).filter((record) => record.until > now)
    const bound = kept.find((record) => record.digest === digest)
    if (sighting === 'replayable' && bound) return bound.server === origin ? 'usable' : 'other-server'
    const others = kept.filter((record) => record !== bound)
    writeRecords([{ digest, server: origin, until: now + KEPT_MS }, ...others])
    return 'usable'
  } catch {
    return 'unknown'
  }
}

/**
 * Whether a link of another server is refused for the first time since it was tapped. Android
 * replays it at every start for as long as the app stays in Recents, so it is said once.
 */
export async function isFirstRefusal(token: string): Promise<boolean> {
  try {
    const digest = await digestOf(token)
    const records = readRecords() ?? []
    if (!records.some((record) => record.digest === digest && !record.told)) return false
    writeRecords(records.map((record) => (record.digest === digest ? { ...record, told: true } : record)))
    return true
  } catch {
    return false
  }
}

const digestOf = (token: string) => (
  Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, token, { encoding: Crypto.CryptoEncoding.HEX })
)

/** Null for a record that makes no sense. Throws while the keychain can't be read. */
function readRecords(): LinkRecord[] | null {
  const stored = SecureStore.getItem(KEY)
  if (!stored) return []
  try {
    return recordsSchema.parse(JSON.parse(stored))
  } catch {
    return null
  }
}

function writeRecords(records: readonly LinkRecord[]): void {
  SecureStore.setItem(KEY, JSON.stringify(records.slice(0, KEPT_LINKS)))
}
