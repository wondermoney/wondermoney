import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native'
import type { ComponentProps, ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'

import { AccountEditScreen } from './account-edit-screen'
import { basisPointsOf, initialOwnershipState, ownershipDiffers, ownershipRequest, ownershipTotal, type AccountOwnershipDto, type AccountOwnershipMemberDto } from './account-ownership-contract'
import type { AccountSharesDto } from './account-sharing-contract'
import { classifyAccountOwnershipFailure, useAccountOwnership, useAccountOwnershipMutation } from './use-account-ownership'

jest.mock('expo-router', () => ({ useIsFocused: () => true }))
const mockRead = jest.fn()
const mockWrite = jest.fn()
const mockRuntime = { epochId: 8, apiClient: { read: mockRead, write: mockWrite } }
const mockBlockAccess = jest.fn()
jest.mock('@/components/providers/product-runtime-provider', () => ({ useProductRuntime: () => ({ runtime: mockRuntime, blockAccess: mockBlockAccess }) }))

const member = (appuserKey: number, firstName: string, change: Partial<AccountOwnershipMemberDto> = {}): AccountOwnershipMemberDto => (
  { appuserKey, canSee: true, displayName: firstName, firstName, lastName: null, isAccountOwner: false, percent: 0, ...change }
)
const ana = member(3, 'Ana', { isAccountOwner: true })
const rui = member(4, 'Rui')
const eva = member(5, 'Eva')
const ownership: AccountOwnershipDto = { accountKey: 12, canManage: true, formerMembersPercent: 0, isJoint: false, isSplit: false, members: [ana, rui] }
const split = (left: number, right: number, change: Partial<AccountOwnershipDto> = {}): AccountOwnershipDto => (
  { ...ownership, isSplit: true, members: [{ ...ana, percent: left }, { ...rui, percent: right }], ...change }
)

describe("the rules, which are web's", () => {
  it.each([['60', 6000], ['33.33', 3333], ['12,5', 1250], ['', 0], ['33.333', null], ['100.01', null], ['-5', null], ['abc', null]])('reads %s as %s', (text, basisPoints) => {
    expect(basisPointsOf(text)).toBe(basisPoints)
  })

  it('starts from the shares, and offers the owner 100% or a joint account an even split', () => {
    expect(initialOwnershipState(split(66.67, 33.33), 'pt-PT')).toEqual({ split: true, percents: { 3: '66,67', 4: '33,33' } })
    expect(initialOwnershipState(ownership, 'en')).toEqual({ split: false, percents: { 3: '100', 4: '0' } })
    expect(initialOwnershipState({ isJoint: true, isSplit: false, members: [ana, rui, eva] }, 'en')).toEqual({ split: false, percents: { 3: '33.34', 4: '33.33', 5: '33.33' } })
  })

  it('sends shares that add up to 100%, leaves out 0%, and names only those who see the account', () => {
    const members = [ana, rui, member(6, 'Zoe', { canSee: false, percent: 20 })]
    expect(ownershipRequest(members, { split: true, percents: { 3: '33,34', 4: '66.66', 6: '5' } })).toEqual({ ok: true, body: [{ appuserKey: 3, percent: 33.34 }, { appuserKey: 4, percent: 66.66 }] })
    expect(ownershipRequest(members, { split: true, percents: { 3: '100', 4: '' } })).toEqual({ ok: true, body: [{ appuserKey: 3, percent: 100 }] })
    expect(ownershipRequest(members, { split: true, percents: { 3: '60', 4: '30' } })).toEqual({ ok: false, error: 'total' })
    expect(ownershipRequest(members, { split: true, percents: { 3: 'x', 4: '100' } })).toEqual({ ok: false, error: 'invalid' })
    expect(ownershipRequest(members, { split: false, percents: { 3: 'x' } })).toEqual({ ok: true, body: [] })
    expect(ownershipTotal(members, { split: true, percents: { 3: '60', 4: 'x', 6: '5' } })).toBe(6000)
  })

  it('has changed only when it would be saved differently', () => {
    const state = (left: string, on = true) => ({ split: on, percents: { 3: left, 4: '40' } })
    expect(ownershipDiffers([ana, rui], state('60'), state('60,00'))).toBe(false)
    expect(ownershipDiffers([ana, rui], state('60'), state('50'))).toBe(true)
    expect(ownershipDiffers([ana, rui], state('60', false), state('50', false))).toBe(false)
    expect(ownershipDiffers([ana, rui], state('60'), state('60', false))).toBe(true)
  })
})

describe('the requests', () => {
  const setup = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } } })
    return { client, wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> }
  }
  beforeEach(() => { mockRead.mockReset(); mockWrite.mockReset() })

  it('reads the split, and a 404 as an API from before it', async () => {
    const { client, wrapper } = setup()
    mockRead.mockResolvedValueOnce(ownership).mockRejectedValueOnce(new ApiError('http', 404))
    const hook = await renderHook(({ id }: { id: number }) => useAccountOwnership(id, { enabled: true }), { initialProps: { id: 12 }, wrapper })
    await waitFor(() => expect(hook.result.current.data).toEqual(ownership))
    expect(mockRead.mock.calls[0][0]).toMatchObject({ method: 'GET', path: '/v1/account/12/ownership' })
    await hook.rerender({ id: 13 })
    await waitFor(() => expect(hook.result.current.isUnsupported).toBe(true))
    await hook.unmount(); client.clear()
  })

  it("saves the split, keeps the answer and refreshes each member's net worth", async () => {
    const { client, wrapper } = setup()
    const moved = [['net-worth', 8, 'member', '4'], ['net-worth', 8, 'history', 12], ['reports', 8, 'net-worth-history', 'x'], ['accounts', 8], ['account', 8, 12]]
    const still = [['transactions', 8], ['budgets', 'list', 8], ['net-worth', 9]]
    for (const key of [...moved, ...still]) client.setQueryDefaults(key, { gcTime: 60_000 })
    for (const key of [...moved, ...still]) client.setQueryData(key, {})
    mockWrite.mockImplementation(async (_endpoint, { commit }) => { commit(split(60, 40)) })
    const hook = await renderHook(() => useAccountOwnershipMutation(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ accountId: 12, value: [{ appuserKey: 3, percent: 60 }, { appuserKey: 4, percent: 40 }] }) })
    expect(mockWrite.mock.calls[0][0]).toMatchObject({ method: 'PUT', path: '/v1/account/12/ownership' })
    expect(mockWrite.mock.calls[0][1].body).toEqual([{ appuserKey: 3, percent: 60 }, { appuserKey: 4, percent: 40 }])
    expect(client.getQueryData(['account', 8, 12, 'ownership'])).toEqual(split(60, 40))
    expect(moved.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual(moved.map(() => true))
    expect(still.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual(still.map(() => false))
    await hook.unmount(); client.clear()
  })

  it.each([
    ['reads who can have a share again after a refusal, but no net worth', new ApiError('http', 400, { serverCode: 'account_ownership_invalid' }), true, false],
    ['reads again who may change it', new ApiError('http', 403, { serverCode: 'account_ownership_manager_required' }), true, false],
    ['refreshes net worth too when no answer came, as it may be saved', new ApiError('network'), true, true],
    ['reads nothing again when the household is view only', new ApiError('household-read-only', 403), false, false],
  ])('%s', async (_what, error, list, netWorth) => {
    const { client, wrapper } = setup()
    const keys = [['account', 8, 12, 'ownership'], ['net-worth', 8, 'history', 12]]
    for (const key of keys) { client.setQueryDefaults(key, { gcTime: 60_000 }); client.setQueryData(key, {}) }
    mockWrite.mockRejectedValue(error)
    const hook = await renderHook(() => useAccountOwnershipMutation(), { wrapper })
    await act(async () => { await hook.result.current.mutateAsync({ accountId: 12, value: [{ appuserKey: 3, percent: 100 }] }).catch(() => undefined) })
    expect(keys.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([list, netWorth])
    await hook.unmount(); client.clear()
  })

  it('tells a refused split apart', () => {
    expect(classifyAccountOwnershipFailure(new ApiError('http', 400, { serverCode: 'account_ownership_invalid' }))).toBe('invalid')
    expect(classifyAccountOwnershipFailure(new ApiError('http', 403, { serverCode: 'account_ownership_manager_required' }))).toBe('manager-required')
    expect(classifyAccountOwnershipFailure(new ApiError('network'))).toBe('network-ambiguous')
    expect(classifyAccountOwnershipFailure(new ApiError('http', 500))).toBe('network-ambiguous')
    expect(classifyAccountOwnershipFailure(new ApiError('household-read-only', 403))).toBe('read-only')
  })
})

describe("in the account's settings", () => {
  const open = async (dto: AccountOwnershipDto = ownership, overrides: Partial<ComponentProps<typeof AccountEditScreen>> = {}) => {
    const i18n = await initMobileI18n('en')
    const props: ComponentProps<typeof AccountEditScreen> = {
      state: { status: 'loaded', model: { id: 12, name: 'Everyday', isPrivate: false, isOwnedByViewer: true } },
      onBack: jest.fn(), onRetry: jest.fn(), onSaved: jest.fn(),
      onSaveAccount: jest.fn().mockResolvedValue(undefined), onSaveCreditCard: jest.fn().mockResolvedValue(undefined), onDeleteAccount: jest.fn().mockResolvedValue(undefined),
      onSaveOwnership: jest.fn().mockResolvedValue(undefined),
      pending: false, creditCardPending: false, deletePending: false,
      ownership: { status: 'loaded', ownership: dto },
      ...overrides,
    }
    const tree = (change: Partial<typeof props> = {}) => <I18nextProvider i18n={i18n}><AccountEditScreen {...props} {...change} /></I18nextProvider>
    const view = await render(tree())
    return { props, read: (next: AccountOwnershipDto) => view.rerender(tree({ ownership: { status: 'loaded', ownership: next } })) }
  }
  const shareOf = (name: string) => screen.getByLabelText(`Share for ${name}, in percent`)
  const saveButton = () => screen.getByRole('button', { name: 'Save details' })
  const turn = (on: boolean) => fireEvent(screen.getByRole('switch', { name: 'Split between members' }), 'valueChange', on)

  it('splits the account between those who see it', async () => {
    const { props } = await open()
    expect(screen.getByText('Off: the account counts in full for its owner.')).toBeOnTheScreen()
    expect(saveButton()).toBeDisabled()
    await turn(true)
    expect(shareOf('Ana').props.value).toBe('100')
    await fireEvent.changeText(shareOf('Ana'), '60')
    expect(screen.getByText('Total: 60% of 100%')).toBeOnTheScreen()
    await fireEvent.changeText(shareOf('Rui'), '40')
    await fireEvent.press(saveButton())
    expect(props.onSaveOwnership).toHaveBeenCalledWith([{ appuserKey: 3, percent: 60 }, { appuserKey: 4, percent: 40 }])
    expect(props.onSaveAccount).not.toHaveBeenCalled()
    await waitFor(() => expect(props.onSaved).toHaveBeenCalledTimes(1))
  })

  it.each([['30', 'Total: 90% of 100%'], ['12.345', 'Enter each share as a percentage from 0 to 100, with up to two decimals.']])('saves nothing at all with a share of %s', async (typed, note) => {
    const { props } = await open(split(60, 40))
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Renamed')
    await fireEvent.changeText(shareOf('Rui'), typed)
    expect(screen.getByText(note)).toBeOnTheScreen()
    await fireEvent.press(saveButton())
    expect(screen.getByRole('alert')).toHaveTextContent('The shares must add up to 100%.')
    expect(props.onSaveAccount).not.toHaveBeenCalled()
    expect(props.onSaveOwnership).not.toHaveBeenCalled()
  })

  it('stops splitting with an empty list', async () => {
    const { props } = await open(split(60, 40))
    await turn(false)
    await fireEvent.press(saveButton())
    expect(props.onSaveOwnership).toHaveBeenCalledWith([])
  })

  it('saves the split after the sharing, which decides who can have a part', async () => {
    const order: string[] = []
    const shares: AccountSharesDto = { accountKey: 12, isPrivate: false, canManage: true, members: [{ appuserKey: 4, firstName: 'Rui', lastName: null, role: 'member', isAccountOwner: false, share: null, access: 'write' }] }
    await open(split(60, 40), {
      sharing: { status: 'loaded', shares },
      onSaveSharing: async () => { order.push('sharing') },
      onSaveOwnership: async () => { order.push('ownership') },
    })
    await fireEvent.press(screen.getByRole('button', { name: 'Access for Rui, Can edit' }))
    await fireEvent.press(screen.getByRole('radio', { name: 'Can view' }))
    await turn(false)
    await fireEvent.press(saveButton())
    await waitFor(() => expect(order).toEqual(['sharing', 'ownership']))
  })

  it('reads the shares to someone who cannot change them, with the part of those who left', async () => {
    await open(split(60, 25, { canManage: false, formerMembersPercent: 15 }))
    expect(screen.getByLabelText('Ana, 60%')).toBeOnTheScreen()
    expect(screen.getByLabelText('Rui, 25%')).toBeOnTheScreen()
    expect(screen.getByText(/^15% belongs to people who have left the household/)).toBeOnTheScreen()
    expect(screen.getByText("Only the account's owner or the household owner can change this.")).toBeOnTheScreen()
    expect(screen.queryByRole('switch', { name: 'Split between members' })).toBeNull()
  })

  it.each([[false, 'Not split: it counts in full for Ana.'], [true, 'Not split: this joint account counts as Shared.']])('offers no split to someone who can only view the household (joint: %s)', async (isJoint, text) => {
    await open({ ...ownership, isJoint }, { onSaveOwnership: undefined })
    expect(screen.getByText(text)).toBeOnTheScreen()
    expect(screen.queryByRole('switch', { name: 'Split between members' })).toBeNull()
  })

  it('can be split by the household owner on an account they can only view', async () => {
    const { props } = await open(split(60, 40), { state: { status: 'loaded', model: { id: 12, name: 'Everyday', isPrivate: false, isOwnedByViewer: false, myAccess: 'read' } } })
    await turn(false)
    await fireEvent.press(saveButton())
    expect(props.onSaveOwnership).toHaveBeenCalledWith([])
  })

  it('says why a split was refused and sends it alone the next time', async () => {
    const onSaveOwnership = jest.fn().mockRejectedValueOnce(new ApiError('http', 400, { serverCode: 'account_ownership_invalid' })).mockResolvedValue(undefined)
    const { props } = await open(split(60, 40), { onSaveOwnership })
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Renamed')
    await turn(false)
    await fireEvent.press(saveButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('The shares must add up to 100%.')
    expect(props.onSaved).not.toHaveBeenCalled()
    await fireEvent.press(saveButton())
    expect(props.onSaveAccount).toHaveBeenCalledTimes(1)
    expect(onSaveOwnership).toHaveBeenCalledTimes(2)
    expect(props.onSaved).toHaveBeenCalledTimes(1)
  })

  it('keeps the typed shares when a member has left, and saves them for those who remain', async () => {
    const onSaveOwnership = jest.fn().mockRejectedValueOnce(new ApiError('http', 400, { serverCode: 'account_ownership_invalid' })).mockResolvedValue(undefined)
    const three = { ...split(50, 30), members: [...split(50, 30).members, { ...eva, percent: 20 }] }
    const { read } = await open(three, { onSaveOwnership })
    await fireEvent.changeText(shareOf('Ana'), '60')
    await fireEvent.changeText(shareOf('Rui'), '40')
    await fireEvent.changeText(shareOf('Eva'), '0')
    await fireEvent.press(saveButton())
    await screen.findByRole('alert')
    await read(split(50, 30, { formerMembersPercent: 20 }))
    expect(screen.queryByLabelText(/Eva/)).toBeNull()
    expect(shareOf('Ana').props.value).toBe('60')
    await fireEvent.press(saveButton())
    expect(onSaveOwnership).toHaveBeenLastCalledWith([{ appuserKey: 3, percent: 60 }, { appuserKey: 4, percent: 40 }])
  })

  it('sends a split without an answer again, also when it is back as it was', async () => {
    const onSaveOwnership = jest.fn().mockRejectedValueOnce(new ApiError('network')).mockResolvedValue(undefined)
    await open(split(60, 40), { onSaveOwnership })
    await turn(false)
    await fireEvent.press(saveButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(/safely save again/)
    await turn(true)
    await fireEvent.press(saveButton())
    expect(onSaveOwnership).toHaveBeenLastCalledWith([{ appuserKey: 3, percent: 60 }, { appuserKey: 4, percent: 40 }])
  })

  it('follows a newer split until the person changes the one they see', async () => {
    const { read } = await open(split(60, 40))
    await read(split(70, 30))
    expect(shareOf('Ana').props.value).toBe('70')
    expect(saveButton()).toBeDisabled()
    await fireEvent.changeText(shareOf('Ana'), '55')
    await read(split(80, 20))
    expect(shareOf('Ana').props.value).toBe('55')
  })

  it('keeps the rest of the form usable when the split cannot be read', async () => {
    const onRetryOwnership = jest.fn()
    await open(ownership, { ownership: { status: 'error' }, onRetryOwnership })
    expect(screen.getByText('Ownership could not be loaded. Your other changes can still be saved.')).toBeOnTheScreen()
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetryOwnership).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('Name').props.editable).toBe(true)
  })
})
