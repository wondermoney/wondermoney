import * as Linking from 'expo-linking'

import { takePendingInviteToken } from '@/lib/auth/invite-token-store'
import { takeJoinInviteToken } from '@/lib/auth/join-invite-token-store'
import { bindTokenToServer, linkToken } from '@/lib/auth/link-server'
import { getStartLink, setHeardLink, takeEarlyLink } from '@/lib/navigation/early-link'

import { takePendingRecoveryTokens } from './recovery-token-store'

/**
 * Records that the links the phone holds belong to `server`. The ones the app followed are bound
 * already; this is for one still waiting, as when that server could not be reached.
 */
export async function keepLinksWithServer(server: string): Promise<void> {
  for (const link of [getStartLink(), Linking.getLinkingURL()]) {
    const token = linkToken(link)
    if (token) await bindTokenToServer(token, server, 'replayable')
  }
}

/**
 * Drops every link and one-time token the app holds from `server`, which it is leaving. A link
 * names no server, so it belongs to the one in use when it was tapped: an invite whose sign-up
 * failed, or one still waiting because that server could not be reached, must never be sent to the
 * next. Android may start the app with the link again later, so where it belongs is kept.
 */
export async function forgetServerLinks(server: string): Promise<void> {
  await keepLinksWithServer(server)
  Linking.clearInitialURL()
  takePendingInviteToken()
  takeJoinInviteToken()
  takePendingRecoveryTokens()
  takeEarlyLink()
  setHeardLink(null)
}
