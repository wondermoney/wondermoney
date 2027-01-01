import { z } from 'zod'

import { readEndpoint, writeEndpoint } from '../../lib/api/runtime-schema'
import { formatNumberInput } from '../../lib/formatters/decimal-input'

import { isValidAccountId } from './accounts-contract'

/** Each member's share of an account, which counts in their net worth only (web's `account-ownership.ts`). */
const accountOwnershipMemberSchema = z.object({
  appuserKey: z.number().int().positive(),
  /** Whether the member can see the account; only they can be given a share. */
  canSee: z.boolean(),
  displayName: z.string(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  isAccountOwner: z.boolean(),
  /** 0 to 100 with up to two decimals; 0 when they hold none. */
  percent: z.number().min(0).max(100),
})

export const accountOwnershipResponseSchema = z.object({
  accountKey: z.number().int().positive(),
  /** The account owner or the household owner; never someone who can only view the household. */
  canManage: z.boolean(),
  /** The part held by people no longer in the household, which counts as Shared. */
  formerMembersPercent: z.number().min(0).max(100),
  isJoint: z.boolean(),
  /** False when the account is not split: it is its owner's, or Shared when joint. */
  isSplit: z.boolean(),
  /** The members who can see the account or hold a share, the account owner first. */
  members: z.array(accountOwnershipMemberSchema),
})

export type AccountOwnershipMemberDto = z.infer<typeof accountOwnershipMemberSchema>
export type AccountOwnershipDto = z.infer<typeof accountOwnershipResponseSchema>

/** The PUT body: shares that add up to 100, or none to stop splitting the account. */
export const accountOwnershipWriteSchema = z.array(z.object({
  appuserKey: z.number().int().positive(),
  percent: z.number().positive().max(100),
}).strict()).max(50)
export type AccountOwnershipWrite = z.infer<typeof accountOwnershipWriteSchema>

const ownershipPath = (accountId: number) => {
  if (!isValidAccountId(accountId)) throw new Error('A positive safe account id is required.')
  return `/v1/account/${accountId}/ownership`
}
export const createAccountOwnershipEndpoint = (accountId: number) => readEndpoint({ method: 'GET', path: ownershipPath(accountId), schema: accountOwnershipResponseSchema })
export const createUpdateAccountOwnershipEndpoint = (accountId: number) => writeEndpoint({ method: 'PUT', path: ownershipPath(accountId), schema: accountOwnershipResponseSchema })

/** 100% in basis points. */
const WHOLE = 10_000
const PERCENT = /^\d{1,3}(?:[.,]\d{1,2})?$/

/** Whether the account is split, and what is typed for each member, by `appuserKey`. */
export type OwnershipState = Readonly<{ split: boolean; percents: Readonly<Record<number, string>> }>
export type OwnershipCheck = Readonly<{ ok: true; body: AccountOwnershipWrite } | { ok: false; error: 'invalid' | 'total' }>

/** The members the control lists: those who can see the account, the only ones a share may name. */
export const ownershipMembers = (members: readonly AccountOwnershipMemberDto[]) => members.filter((member) => member.canSee)

/** A typed percentage in basis points; null when it is not 0 to 100 with at most two decimals. Empty is 0. */
export function basisPointsOf(text: string): number | null {
  const trimmed = text.trim()
  if (trimmed === '') return 0
  if (!PERCENT.test(trimmed)) return null
  const [whole = '0', fraction = ''] = trimmed.replace(',', '.').split('.')
  const basisPoints = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return basisPoints <= WHOLE ? basisPoints : null
}

/**
 * Where the control starts. A split account shows each member's share. One that is not split offers,
 * once switched on, an even split for a joint account and 100% for its owner otherwise.
 */
export function initialOwnershipState({ isJoint, isSplit, members: all }: Pick<AccountOwnershipDto, 'isJoint' | 'isSplit' | 'members'>, locale: string): OwnershipState {
  const members = ownershipMembers(all)
  const even = Math.floor(WHOLE / Math.max(1, members.length))
  const percentOf = (member: AccountOwnershipMemberDto, index: number) => {
    if (isSplit) return member.percent
    if (isJoint) return (even + (index < WHOLE - even * members.length ? 1 : 0)) / 100
    return member.isAccountOwner ? 100 : 0
  }
  return { split: isSplit, percents: Object.fromEntries(members.map((member, index) => [member.appuserKey, formatNumberInput(percentOf(member, index), locale)])) }
}

/** The basis points typed so far, counting what cannot be read as nothing. */
export const ownershipTotal = (members: readonly AccountOwnershipMemberDto[], state: OwnershipState): number => (
  ownershipMembers(members).reduce((total, member) => total + (basisPointsOf(state.percents[member.appuserKey] ?? '') ?? 0), 0)
)

/** The PUT body, or why there is none. Not split sends an empty list; a member at 0% is left out. */
export function ownershipRequest(members: readonly AccountOwnershipMemberDto[], state: OwnershipState): OwnershipCheck {
  if (!state.split) return { ok: true, body: [] }
  const shares = ownershipMembers(members).map((member) => ({ appuserKey: member.appuserKey, basisPoints: basisPointsOf(state.percents[member.appuserKey] ?? '') }))
  if (shares.some(({ basisPoints }) => basisPoints === null)) return { ok: false, error: 'invalid' }
  if (ownershipTotal(members, state) !== WHOLE) return { ok: false, error: 'total' }
  return { ok: true, body: shares.flatMap(({ appuserKey, basisPoints }) => (basisPoints ? [{ appuserKey, percent: basisPoints / 100 }] : [])) }
}

/** Whether two states of the control would be saved differently. */
export function ownershipDiffers(members: readonly AccountOwnershipMemberDto[], left: OwnershipState, right: OwnershipState): boolean {
  if (left.split !== right.split) return true
  return left.split && ownershipMembers(members).some(({ appuserKey }) => basisPointsOf(left.percents[appuserKey] ?? '') !== basisPointsOf(right.percents[appuserKey] ?? ''))
}
