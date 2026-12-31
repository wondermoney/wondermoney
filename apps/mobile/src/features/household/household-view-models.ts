import type { GrantableHouseholdRole, HouseholdInvite, HouseholdMemberDto, HouseholdResponseDto, HouseholdRoleValue } from './household-contract'
import {
  canInviteToHousehold,
  canLeaveHousehold,
  canManageInvite,
  grantableRoles,
  householdMemberActions,
  isHouseholdManager,
  type HouseholdMemberActions,
} from './household-permissions'

export type HouseholdMemberRow = HouseholdMemberDto & Readonly<{
  isMe: boolean
  actions: HouseholdMemberActions
}>

export type HouseholdInviteRow = HouseholdInvite & Readonly<{ canManage: boolean }>

export type HouseholdViewModel = Readonly<{
  members: readonly HouseholdMemberRow[]
  pendingInvites: readonly HouseholdInviteRow[]
  me: HouseholdMemberDto | null
  myRole: HouseholdRoleValue | null
  isOwner: boolean
  /** The roles the invite form offers, highest first; empty when the viewer can't invite. */
  inviteRoles: readonly GrantableHouseholdRole[]
  canInvite: boolean
  canLeave: boolean
  maxMembers: number
  /** Places taken, a pending invite holding one; null for someone who can't invite anyway. */
  seatsUsed: number | null
}>

/**
 * Mirrors web's Household page: "me" is the member the API names as the viewer
 * (`viewerAppuserKey`), or, from an older API that doesn't send it, the member with the
 * viewer's email address. Every action comes from `household-permissions`. With `readOnly` nothing
 * can be changed whatever the role, as for the demo account, an owner whose changes the API
 * refuses; leaving is not a change to the household, so a viewer still can.
 */
export function computeHouseholdViewModel(
  household: HouseholdResponseDto,
  viewerEmail: string | null | undefined,
  { readOnly = false }: Readonly<{ readOnly?: boolean }> = {},
): HouseholdViewModel {
  const normalizedViewerEmail = viewerEmail?.trim().toLowerCase() ?? ''
  const me = (household.viewerAppuserKey !== null
    ? household.members.find((member) => member.appuserKey === household.viewerAppuserKey)
    : undefined)
    ?? (normalizedViewerEmail ? household.members.find((member) => member.emailAddress.toLowerCase() === normalizedViewerEmail) : undefined)
    ?? null
  const myRole = me?.role ?? null
  // Who acts: nobody when nothing can be changed.
  const actor = readOnly ? null : me
  const canInvite = canInviteToHousehold(actor?.role, household.members.length, household.pendingInvites.length, household.maxMembers)

  return {
    members: household.members.map((member) => ({
      ...member,
      isMe: member.appuserKey === me?.appuserKey,
      actions: householdMemberActions(actor, member),
    })),
    pendingInvites: household.pendingInvites.map((invite) => ({ ...invite, canManage: canManageInvite(actor?.role, invite.role) })),
    me,
    myRole,
    isOwner: myRole === 'owner',
    inviteRoles: canInvite ? grantableRoles(actor?.role) : [],
    canInvite,
    canLeave: canLeaveHousehold(myRole),
    maxMembers: household.maxMembers,
    seatsUsed: isHouseholdManager(actor?.role) ? Math.min(household.members.length + household.pendingInvites.length, household.maxMembers) : null,
  }
}

export function householdMemberLabel(member: Pick<HouseholdMemberDto, 'firstName' | 'emailAddress'>): string {
  return member.firstName?.trim() || member.emailAddress
}

export function householdMemberInitials(member: Pick<HouseholdMemberDto, 'firstName' | 'emailAddress'>): string {
  const source = member.firstName?.trim()?.[0] ?? member.emailAddress[0] ?? '?'
  return source.toUpperCase()
}
