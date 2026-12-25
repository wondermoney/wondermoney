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

const recordsSchema = z.array(z.object({ digest: z.string(), server: z.string(), until: z.number() }))

/**
 * `tapped`: the person tapped it just now, so it belongs to the server in use.
 * `replayable`: the link the phone holds, which may be an old one Android started the app with.
 */
export type LinkSighting = 'tapped' | 'replayable'

/** The one-time token a link carries; null for every other link. */
export function linkToken(url: string | null): string | null {
  const invite = parseInviteDeepLink(url)
  if (invite.type === 'invite') return invite.token
  const recovery = parseRecoveryDeepLink(url)
  return recovery.type === 'recovery' ? recovery.token : null
}

/**
 * Binds a token to `server` and says whether the app may use it there. A replayable link keeps the
 * server it was first seen on. When the record can't be read or written the answer is no: the next
 * start could not tell where the token belongs.
 */
export async function bindTokenToServer(token: string, server: string, sighting: LinkSighting): Promise<boolean> {
  try {
    const origin = getApiOrigin(server)
    const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, token, { encoding: Crypto.CryptoEncoding.HEX })
    // From here on nothing waits, so two links can't overwrite each other's record.
    const now = Date.now()
    const kept = readRecords().filter((record) => record.until > now)
    const bound = kept.find((record) => record.digest === digest)
    if (sighting === 'replayable' && bound) return bound.server === origin
    const others = kept.filter((record) => record !== bound)
    SecureStore.setItem(KEY, JSON.stringify([{ digest, server: origin, until: now + KEPT_MS }, ...others].slice(0, KEPT_LINKS)))
    return true
  } catch {
    return false
  }
}

function readRecords() {
  const stored = SecureStore.getItem(KEY)
  return stored ? recordsSchema.parse(JSON.parse(stored)) : []
}
