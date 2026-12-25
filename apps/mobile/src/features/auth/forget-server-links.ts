import * as Linking from 'expo-linking'

import { takePendingInviteToken } from '@/lib/auth/invite-token-store'
import { takeJoinInviteToken } from '@/lib/auth/join-invite-token-store'
import { takeEarlyLink } from '@/lib/navigation/early-link'

import { takePendingRecoveryTokens } from './recovery-token-store'

/**
 * Drops every link and one-time token the app holds from the server it is leaving. A link names no
 * server, so it belongs to the one in use when it was tapped: an invite whose sign-up failed, or
 * one still waiting because that server could not be reached, must never be sent to the next.
 */
export function forgetServerLinks(): void {
  Linking.clearInitialURL()
  takePendingInviteToken()
  takeJoinInviteToken()
  takePendingRecoveryTokens()
  takeEarlyLink()
}
