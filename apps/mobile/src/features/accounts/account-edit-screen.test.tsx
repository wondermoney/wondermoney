import path from 'node:path'

import { createCanvas, GlobalFonts } from '@napi-rs/canvas'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Alert, StyleSheet } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { themeTokens } from '@/theme/tokens'

import { AccountEditScreen, createAccountMetadataChanges, createCreditCardChanges, type AccountEditModel } from './account-edit-screen'
import type { AccountSharesDto } from './account-sharing-contract'
import { classifyAccountWriteFailure } from './use-account-metadata-mutation'

jest.mock('expo-router', () => ({ useIsFocused: () => true }))

const ownedModel: AccountEditModel = { id: 12, name: 'Everyday', isPrivate: false, isOwnedByViewer: true }
const sharedModel: AccountEditModel = { id: 13, name: 'Joint savings', isPrivate: false, isOwnedByViewer: false }

const ana = { appuserKey: 3, firstName: 'Ana', lastName: 'Silva', role: 'owner', isAccountOwner: true, share: null, access: 'owner' } as const
const rui = { appuserKey: 4, firstName: 'Rui', lastName: null, role: 'member', isAccountOwner: false, share: null, access: 'write' } as const
const eva = { appuserKey: 5, firstName: 'Eva', lastName: null, role: 'viewer', isAccountOwner: false, share: null, access: 'read' } as const
const shares: AccountSharesDto = { accountKey: 12, isPrivate: false, canManage: true, members: [ana, rui, eva] }
const loadedSharing = (value: Partial<AccountSharesDto> = {}) => ({ status: 'loaded' as const, shares: { ...shares, ...value } })

const renderEditor = async (overrides: Partial<React.ComponentProps<typeof AccountEditScreen>> = {}) => {
  const i18n = await initMobileI18n('en')
  const props: React.ComponentProps<typeof AccountEditScreen> = {
    state: { status: 'loaded', model: ownedModel },
    onBack: jest.fn(),
    onRetry: jest.fn(),
    onSaveAccount: jest.fn().mockResolvedValue(undefined),
    onSaveCreditCard: jest.fn().mockResolvedValue(undefined),
    onSaved: jest.fn(),
    onDeleteAccount: jest.fn().mockResolvedValue(undefined),
    pending: false,
    creditCardPending: false,
    deletePending: false,
    ...overrides,
  }
  return { props, view: await render(<I18nextProvider i18n={i18n}><AccountEditScreen {...props} /></I18nextProvider>) }
}

describe('account metadata editor', () => {
  afterEach(() => jest.restoreAllMocks())

  it('uses the exact API name limit and clears dirty state only after successful save', async () => {
    const save = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderEditor({ onSaveAccount: save })
    expect(view.getByLabelText('Name').props.maxLength).toBe(100)
    await fireEvent.changeText(view.getByLabelText('Name'), 'Main account')
    await fireEvent.press(view.getByRole('button', { name: 'Save details' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ accountName: 'Main account' }))
    await waitFor(() => expect(view.getByRole('button', { name: 'Save details' }).props.accessibilityState.disabled).toBe(true))
  })

  it('on an API from before per-member sharing, shows the owner-only privacy switch and saves it alongside the name', async () => {
    const save = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderEditor({ onSaveAccount: save })
    const toggle = view.getByRole('switch', { name: 'Private account' })
    expect(toggle.props.accessibilityState.checked).toBe(false)
    await fireEvent(toggle, 'valueChange', true)
    await fireEvent.press(view.getByRole('button', { name: 'Save details' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ isPrivate: true }))
  })

  it('hides the privacy switch entirely for a non-owned shared account', async () => {
    const { view } = await renderEditor({ state: { status: 'loaded', model: sharedModel } })
    expect(view.queryByRole('switch', { name: 'Private account' })).not.toBeOnTheScreen()
  })

  it.each([new ApiError('network'), new ApiError('http', 502)])('keeps what was typed after a save without an answer, and says that it may be saved again', async (error) => {
    const save = jest.fn().mockRejectedValue(error)
    const { view } = await renderEditor({ onSaveAccount: save })
    await fireEvent.changeText(view.getByLabelText('Name'), 'Still here')
    await fireEvent.press(view.getByRole('button', { name: 'Save details' }))
    expect(await view.findByRole('alert')).toHaveTextContent("It isn't known whether your changes were saved. You can safely save again.")
    expect(view.getByLabelText('Name').props.value).toBe('Still here')
    expect(classifyAccountWriteFailure(new ApiError('demo-forbidden'))).toBe('demo')
    expect(classifyAccountWriteFailure(new ApiError('auth-session'))).toBe('access')
    expect(classifyAccountWriteFailure(new ApiError('cancelled'))).toBe('cancelled')
    expect(classifyAccountWriteFailure(new ApiError('http', 404))).toBe('not-found')
    expect(classifyAccountWriteFailure(new ApiError('http', 429))).toBe('general')
  })

  it('reports unsaved changes and locks the whole form while pending', async () => {
    const onDirtyChange = jest.fn()
    const { view } = await renderEditor({ onDirtyChange })
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    await fireEvent.changeText(view.getByLabelText('Name'), 'Unsaved')
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    const pending = await renderEditor({ pending: true })
    expect(pending.view.getByLabelText('Name').props.editable).toBe(false)
    expect(pending.view.getByRole('button', { name: 'Close' }).props.accessibilityState.disabled).toBe(true)
  })

  it('lets a failed refresh retry without discarding the account draft', async () => {
    const onRetry = jest.fn()
    const { view } = await renderEditor({ state: { status: 'refresh-error', model: ownedModel }, onRetry })
    expect(view.getByRole('alert')).toHaveTextContent(/previously loaded account details/i)
    await fireEvent.changeText(view.getByLabelText('Name'), 'Draft name')
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(view.getByLabelText('Name')).toHaveDisplayValue('Draft name')
  })

  it.each([
    ['invalid-id', { status: 'invalid-id' as const }],
    ['not-found', { status: 'not-found' as const }],
    ['invalid-response', { status: 'invalid-response' as const }],
    ['error', { status: 'error' as const }],
  ])('renders a distinct failure state for %s', async (_label, state) => {
    const { view } = await renderEditor({ state })
    expect(view.getByRole('header')).toBeOnTheScreen()
  })

  it('renders nothing during an access transition', async () => {
    const { view } = await renderEditor({ state: { status: 'access-transition' } })
    expect(view.toJSON()).toBeNull()
  })

  describe('delete account', () => {
    it('deletes only after explicit confirmation', async () => {
      const del = jest.fn().mockResolvedValue(undefined)
      jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.[1]?.onPress?.() })
      const { view } = await renderEditor({ onDeleteAccount: del })
      await fireEvent.press(view.getByRole('button', { name: 'Delete account' }))
      await waitFor(() => expect(del).toHaveBeenCalledTimes(1))
    })

    it('does not delete when the confirmation is cancelled', async () => {
      const del = jest.fn().mockResolvedValue(undefined)
      jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.[0]?.onPress?.() })
      const { view } = await renderEditor({ onDeleteAccount: del })
      await fireEvent.press(view.getByRole('button', { name: 'Delete account' }))
      expect(del).not.toHaveBeenCalled()
    })

    it('surfaces a scoped failure and keeps the form usable', async () => {
      const del = jest.fn().mockRejectedValue(new ApiError('http', 404))
      jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => { buttons?.[1]?.onPress?.() })
      const { view } = await renderEditor({ onDeleteAccount: del })
      await fireEvent.press(view.getByRole('button', { name: 'Delete account' }))
      expect(await view.findByRole('alert')).toHaveTextContent(/no longer exists/i)
    })

    it('locks the whole form, including the danger action, while deletion is pending', async () => {
      const { view } = await renderEditor({ deletePending: true })
      expect(view.getByRole('button', { name: 'Deleting…' }).props.accessibilityState.disabled).toBe(true)
      expect(view.getByLabelText('Name').props.editable).toBe(false)
      expect(view.getByRole('button', { name: 'Close' }).props.accessibilityState.disabled).toBe(true)
    })
  })
})

const wholeHousehold = (view: Awaited<ReturnType<typeof renderEditor>>['view']) => view.queryByRole('switch', { name: 'Share with the whole household' })

describe('per-member sharing', () => {
  afterEach(() => jest.restoreAllMocks())

  it('lists the account owner as Owner and each other member with their access, in place of the private switch', async () => {
    const { view } = await renderEditor({ sharing: loadedSharing() })
    expect(view.queryByRole('switch', { name: 'Private account' })).not.toBeOnTheScreen()
    expect(view.getByLabelText('Ana Silva, Owner')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Access for Rui, Can edit' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Access for Eva, Can view' })).toBeOnTheScreen()
    expect(view.getByText('Viewers can only view, never edit.')).toBeOnTheScreen()
    expect(view.getByTestId('account-sharing-later')).toHaveTextContent(/join the household later can see and edit it/i)
    expect(view.getByRole('button', { name: 'Save details' }).props.accessibilityState.disabled).toBe(true)
  })

  // On Android "Inhaber" was cut to "nha…" beside its member with bold, very large text.
  it('shows a whole role, under the name when it does not fit beside it (#2750)', async () => {
    const { view } = await renderEditor({ sharing: loadedSharing({ canManage: false }) })
    const styleOf = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never)
    for (const role of ['Owner', 'Can edit', 'Can view']) {
      const text = view.getByText(role)
      expect(text.props.numberOfLines).toBeUndefined()
      // As wide as its words, and then to the row's end.
      expect(styleOf(text)).toMatchObject({ flexGrow: 1, flexShrink: 0, maxWidth: '100%', textAlign: 'right' })
      expect(styleOf(text.parent!)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' })
    }
  })

  it.each(['en', 'es', 'pt-PT', 'fr', 'de', 'it'])('has room for the words of every role in bold at twice the text size on a narrow phone, in %s', async (locale) => {
    const i18n = await initMobileI18n(locale)
    GlobalFonts.registerFromPath(path.resolve(__dirname, '../../../assets/fonts/Geist-Variable.ttf'), 'GeistRoles')
    const ctx = createCanvas(400, 100).getContext('2d')
    ctx.font = `700 ${themeTokens.typography.scale.body.fontSize * 2}px GeistRoles`
    // The page's sides, the group's border and the row's own inset.
    const row = 320 - 2 * (themeTokens.layout.screenPadding + 1 + themeTokens.spacing[4])
    const words = ['owner', 'choices.hidden', 'choices.read', 'choices.write'].flatMap((role) => i18n.t(`accountEdit.sharing.${role}`).split(' '))
    expect(words.filter((word) => ctx.measureText(word).width > row)).toEqual([])
  })

  it('offers a viewer only Hidden and Can view, and a member all three', async () => {
    const { view } = await renderEditor({ sharing: loadedSharing(), onSaveSharing: jest.fn() })
    await fireEvent.press(view.getByRole('button', { name: 'Access for Eva, Can view' }))
    expect(view.getAllByRole('radio').map((option) => option.props.accessibilityLabel)).toEqual(['Hidden', 'Can view'])
    await fireEvent.press(view.getByRole('radio', { name: 'Hidden' }))
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can edit' }))
    expect(view.getAllByRole('radio').map((option) => option.props.accessibilityLabel)).toEqual(['Hidden', 'Can view', 'Can edit'])
  })

  it('saves a mixed choice as private with the members who can view or edit, and never through the PATCH', async () => {
    const saveSharing = jest.fn().mockResolvedValue(undefined)
    const save = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderEditor({ sharing: loadedSharing(), onSaveSharing: saveSharing, onSaveAccount: save })
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can edit' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can view' }))
    await fireEvent.press(view.getByRole('button', { name: 'Access for Eva, Can view' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Hidden' }))
    expect(view.getByTestId('account-sharing-later')).toHaveTextContent(/won't see it until someone shares it/i)
    await fireEvent.press(view.getByRole('button', { name: 'Save details' }))
    await waitFor(() => expect(saveSharing).toHaveBeenCalledWith({ isPrivate: true, shares: [{ appuserKey: 4, access: 'read' }] }))
    expect(save).not.toHaveBeenCalled()
  })

  it('lets the choice, but not the name, wait for the newest list', async () => {
    const { props, view } = await renderEditor({ sharing: { ...loadedSharing(), isOld: true }, onSaveSharing: jest.fn() })
    const isDisabled = () => wholeHousehold(view)!.props.accessibilityState?.disabled ?? wholeHousehold(view)!.props.disabled
    expect(isDisabled()).toBe(true)
    expect(view.getByLabelText('Name').props.editable).not.toBe(false)
    await view.rerender(<I18nextProvider i18n={await initMobileI18n('en')}><AccountEditScreen {...props} sharing={loadedSharing()} /></I18nextProvider>)
    expect(isDisabled()).toBe(false)
  })

  it('keeps a private account private when everyone is raised to their most, until it is shared with the whole household', async () => {
    const saveSharing = jest.fn().mockResolvedValue(undefined)
    const sharing = loadedSharing({ isPrivate: true, members: [ana, { ...rui, share: 'read', access: 'read' }, { ...eva, access: 'hidden' }] })
    const { props, view } = await renderEditor({ sharing, onSaveSharing: saveSharing })
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can view' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can edit' }))
    expect(wholeHousehold(view)).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'Access for Eva, Hidden' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can view' }))
    expect(wholeHousehold(view)?.props.value).toBe(false)
    expect(view.getByTestId('account-sharing-later')).toHaveTextContent(/won't see it until someone shares it/i)
    await fireEvent.press(view.getByRole('button', { name: 'Save details' }))
    await waitFor(() => expect(saveSharing).toHaveBeenLastCalledWith({ isPrivate: true, shares: [{ appuserKey: 4, access: 'write' }, { appuserKey: 5, access: 'read' }] }))
    // The answer to a save is the new list, which the screen then shows.
    await view.rerender(<I18nextProvider i18n={await initMobileI18n('en')}><AccountEditScreen {...props} sharing={loadedSharing({ isPrivate: true, members: [ana, { ...rui, share: 'write', access: 'write' }, { ...eva, share: 'read', access: 'read' }] })} /></I18nextProvider>)
    await fireEvent(wholeHousehold(view)!, 'valueChange', true)
    expect(view.getByTestId('account-sharing-later')).toHaveTextContent(/join the household later can see and edit it/i)
    await fireEvent.press(view.getByRole('button', { name: 'Save details' }))
    await waitFor(() => expect(saveSharing).toHaveBeenLastCalledWith({ isPrivate: false, shares: [] }))
  })

  const everyone = [{ appuserKey: 4, access: 'write' }, { appuserKey: 5, access: 'read' }]
  const namesEveryone = { isPrivate: true, members: [ana, { ...rui, share: 'write', access: 'write' }, { ...eva, share: 'read', access: 'read' }] } as const
  it.each([
    ['a private account that names everyone is shared with the whole household', namesEveryone, false, { isPrivate: false, shares: [] }],
    ['a shared account is made private, and keeps everyone on it', {}, true, { isPrivate: true, shares: everyone }],
  ] as [string, Partial<AccountSharesDto>, boolean, unknown][])('%s in one save', async (_what, shares, before, sent) => {
    const saveSharing = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderEditor({ sharing: loadedSharing(shares), onSaveSharing: saveSharing })
    const saveDisabled = () => view.getByRole('button', { name: 'Save details' }).props.accessibilityState.disabled
    expect(wholeHousehold(view)?.props.value).toBe(before)
    expect(saveDisabled()).toBe(true)
    await fireEvent(wholeHousehold(view)!, 'valueChange', !before)
    await fireEvent(wholeHousehold(view)!, 'valueChange', before)
    expect(saveDisabled()).toBe(true)
    await fireEvent(wholeHousehold(view)!, 'valueChange', !before)
    await fireEvent.press(view.getByRole('button', { name: 'Save details' }))
    await waitFor(() => expect(saveSharing.mock.calls).toEqual([[sent]]))
  })

  it('leaves a shared account on for a member lowered and raised again, and offers the choice only to who can change it', async () => {
    const { view } = await renderEditor({ sharing: loadedSharing(), onSaveSharing: jest.fn() })
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can edit' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can view' }))
    expect(wholeHousehold(view)).toBeNull()
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can view' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can edit' }))
    expect(wholeHousehold(view)?.props.value).toBe(true)
    const readOnly = await renderEditor({ sharing: loadedSharing({ canManage: false }) })
    expect(wholeHousehold(readOnly.view)).toBeNull()
  })

  it('is not dirty when a choice goes back to where it started', async () => {
    const { view } = await renderEditor({ sharing: loadedSharing(), onSaveSharing: jest.fn() })
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can edit' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Hidden' }))
    expect(view.getByRole('button', { name: 'Save details' }).props.accessibilityState.disabled).toBe(false)
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Hidden' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can edit' }))
    expect(view.getByRole('button', { name: 'Save details' }).props.accessibilityState.disabled).toBe(true)
  })

  it("doesn't share a private account when two people lowered a member and one puts them back", async () => {
    const saveSharing = jest.fn().mockResolvedValue(undefined)
    const list = (access: 'read' | 'write') => loadedSharing({ isPrivate: true, members: [ana, { ...rui, share: access, access }, { ...eva, share: 'read', access: 'read' }] })
    const { props, view } = await renderEditor({ sharing: list('write'), onSaveSharing: saveSharing })
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can edit' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can view' }))
    // Someone else did the same and saved it first.
    await view.rerender(<I18nextProvider i18n={await initMobileI18n('en')}><AccountEditScreen {...props} sharing={list('read')} /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can view' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can edit' }))
    expect(wholeHousehold(view)!.props.accessibilityState.checked).toBe(false)
    await fireEvent.press(view.getByRole('button', { name: 'Save details' }))
    expect(saveSharing.mock.calls).toEqual([[{ isPrivate: true, shares: [{ appuserKey: 4, access: 'write' }, { appuserKey: 5, access: 'read' }] }]])
  })

  it('does not override a newer list with a choice put back before saving', async () => {
    const saveSharing = jest.fn()
    const list = (access: 'hidden' | 'write') => loadedSharing({ isPrivate: true, members: [ana, { ...rui, share: access === 'hidden' ? null : access, access }, { ...eva, share: 'read', access: 'read' }] })
    const { props, view } = await renderEditor({ sharing: list('write'), onSaveSharing: saveSharing })
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can edit' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can view' }))
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can view' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can edit' }))
    // Someone else hid the account from Rui meanwhile.
    await view.rerender(<I18nextProvider i18n={await initMobileI18n('en')}><AccountEditScreen {...props} sharing={list('hidden')} /></I18nextProvider>)
    expect(view.getByRole('button', { name: 'Access for Rui, Hidden' })).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Name'), 'Renamed')
    await fireEvent.press(view.getByRole('button', { name: 'Save details' }))
    expect(props.onSaved).toHaveBeenCalledTimes(1)
    expect(saveSharing).not.toHaveBeenCalled()
  })

  it('shows the list read-only to someone who cannot change it', async () => {
    const { view } = await renderEditor({ state: { status: 'loaded', model: sharedModel }, sharing: loadedSharing({ canManage: false }), onSaveSharing: jest.fn() })
    expect(view.queryByRole('button', { name: /^Access for/ })).not.toBeOnTheScreen()
    expect(view.getByLabelText('Rui, Can edit')).toBeOnTheScreen()
    expect(view.getByLabelText('Eva, Can view, Viewers can only view, never edit.')).toBeOnTheScreen()
    expect(view.getByText(/Only the account's owner or the household owner can change/)).toBeOnTheScreen()
  })

  it('keeps a plain private switch when nobody else is in the household, and saves it with no shares', async () => {
    const saveSharing = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderEditor({ sharing: loadedSharing({ members: [ana] }), onSaveSharing: saveSharing })
    expect(view.getByText(/nobody else in your household to share it with yet/i)).toBeOnTheScreen()
    await fireEvent(view.getByRole('switch', { name: 'Private account' }), 'valueChange', true)
    await fireEvent.press(view.getByRole('button', { name: 'Save details' }))
    await waitFor(() => expect(saveSharing).toHaveBeenCalledWith({ isPrivate: true, shares: [] }))
  })

  it('words a refusal to change sharing', async () => {
    const saveSharing = jest.fn().mockRejectedValue(new ApiError('account-share-manager-required', 403))
    const { view } = await renderEditor({ sharing: loadedSharing(), onSaveSharing: saveSharing })
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can edit' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Hidden' }))
    await fireEvent.press(view.getByRole('button', { name: 'Save details' }))
    expect(await view.findByRole('alert')).toHaveTextContent(/Only the account's owner or the household owner can change who it's shared with/)
  })

  it('is saved only once its sharing is too, and retries the sharing alone', async () => {
    const saveSharing = jest.fn().mockRejectedValueOnce(new ApiError('network')).mockResolvedValue(undefined)
    const { props, view } = await renderEditor({ sharing: loadedSharing(), onSaveSharing: saveSharing })
    await fireEvent.changeText(view.getByLabelText('Name'), 'Renamed')
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can edit' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Hidden' }))
    await fireEvent.press(view.getByRole('button', { name: 'Save details' }))
    expect(await view.findByRole('alert')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Access for Rui, Hidden' })).toBeOnTheScreen()
    expect(props.onSaved).not.toHaveBeenCalled()
    await fireEvent.press(view.getByRole('button', { name: 'Save details' }))
    expect(saveSharing).toHaveBeenCalledTimes(2)
    expect(props.onSaveAccount).toHaveBeenCalledTimes(1)
    expect(props.onSaved).toHaveBeenCalledTimes(1)
  })

  it('keeps the rest of the form usable while the sharing loads or fails', async () => {
    const retry = jest.fn()
    const loading = await renderEditor({ sharing: { status: 'loading' } })
    expect(loading.view.getByText('Loading who can see this account…')).toBeOnTheScreen()
    expect(loading.view.getByLabelText('Name').props.editable).toBe(true)
    const failed = await renderEditor({ sharing: { status: 'error' }, onRetrySharing: retry })
    await fireEvent.press(failed.view.getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalled()
  })

  it('on an account the caller can only view, shows its sharing and nothing to change', async () => {
    const { view } = await renderEditor({ state: { status: 'loaded', model: { ...sharedModel, myAccess: 'read' } }, sharing: loadedSharing({ canManage: false }) })
    expect(view.getByText('You can view this account but not change it.')).toBeOnTheScreen()
    expect(view.queryByLabelText('Name')).not.toBeOnTheScreen()
    expect(view.queryByRole('switch', { name: 'Credit card account' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Delete account' })).not.toBeOnTheScreen()
    expect(view.queryByRole('button', { name: 'Save details' })).not.toBeOnTheScreen()
    expect(view.getByLabelText('Rui, Can edit')).toBeOnTheScreen()
  })
})

describe('after a save without an answer', () => {
  const noAnswer = () => jest.fn().mockRejectedValueOnce(new ApiError('network')).mockResolvedValue(undefined)
  const save = (view: Awaited<ReturnType<typeof renderEditor>>['view']) => fireEvent.press(view.getByRole('button', { name: 'Save details' }))
  const rename = (view: Awaited<ReturnType<typeof renderEditor>>['view'], name: string) => fireEvent.changeText(view.getByLabelText('Name'), name)

  it.each([
    ['hidden and taken back', 'write', 'Can edit', 'Hidden', { isPrivate: true, shares: [{ appuserKey: 4, access: 'write' }, { appuserKey: 5, access: 'read' }] }],
    ['shared and taken back', 'hidden', 'Hidden', 'Can edit', { isPrivate: true, shares: [{ appuserKey: 5, access: 'read' }] }],
  ] as const)('sends the sharing of a member who was %s, with whatever else changed', async (_what, access, before, chosen, sent) => {
    const onSaveSharing = noAnswer()
    const { props, view } = await renderEditor({ sharing: loadedSharing({ isPrivate: access === 'hidden', members: [ana, { ...rui, access }, eva] }), onSaveSharing })
    const choose = async (from: string, to: string) => {
      await fireEvent.press(view.getByRole('button', { name: `Access for Rui, ${from}` }))
      await fireEvent.press(view.getByRole('radio', { name: to }))
    }
    await choose(before, chosen)
    await save(view)
    await choose(chosen, before)
    await rename(view, 'Renamed')
    expect(props.onSaved).not.toHaveBeenCalled()
    await save(view)
    expect(props.onSaveAccount).toHaveBeenCalledWith({ accountName: 'Renamed' })
    expect(onSaveSharing).toHaveBeenCalledTimes(2)
    expect(onSaveSharing).toHaveBeenLastCalledWith(sent)
    expect(props.onSaved).toHaveBeenCalledTimes(1)
  })

  it('keeps a private account private when its sharing is taken back, though every member has all they can get', async () => {
    const onSaveSharing = noAnswer()
    const sharedByName = (ruiShare: 'read' | 'write') => loadedSharing({ isPrivate: true, members: [ana, { ...rui, share: ruiShare, access: ruiShare }, { ...eva, share: 'read', access: 'read' }] })
    const { props, view } = await renderEditor({ sharing: sharedByName('write'), onSaveSharing })
    expect(view.getByTestId('account-sharing-later')).toHaveTextContent(/won't see it until someone shares it/i)
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can edit' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can view' }))
    await save(view)
    // Read again meanwhile: the save had arrived after all.
    await view.rerender(<I18nextProvider i18n={await initMobileI18n('en')}><AccountEditScreen {...props} sharing={sharedByName('read')} /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can view' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can edit' }))
    await save(view)
    expect(onSaveSharing).toHaveBeenLastCalledWith({ isPrivate: true, shares: [{ appuserKey: 4, access: 'write' }, { appuserKey: 5, access: 'read' }] })
  })

  const ruiCan = (access: 'read' | 'write') => ({ ...rui, share: access, access })
  const evaCanView = { ...eva, share: 'read', access: 'read' } as const
  it.each([
    ['private, with a member who has left', { isPrivate: true, members: [ana, ruiCan('write'), evaCanView] }, [ana, ruiCan('write')], [ana, ruiCan('read')]],
    ['shared with the household', { isPrivate: false }, [ana, ruiCan('write'), evaCanView], [ana, ruiCan('read'), evaCanView]],
    ['private, with less for a member', { isPrivate: true, members: [ana, ruiCan('read'), evaCanView] }, [ana, ruiCan('write'), evaCanView], [ana, ruiCan('read'), evaCanView]],
    ['the same, and a member leaves after the save', { isPrivate: true, members: [ana, ruiCan('write'), evaCanView] }, [ana, ruiCan('write'), evaCanView], [ana, ruiCan('read')]],
  ] as [string, Partial<AccountSharesDto>, AccountSharesDto['members'], AccountSharesDto['members']][])('keeps it private when the list first shown was an old one: %s', async (_what, old, now, afterwards) => {
    const onSaveSharing = noAnswer()
    const { props, view } = await renderEditor({ sharing: loadedSharing(old), onSaveSharing })
    const i18n = await initMobileI18n('en')
    const read = (members: AccountSharesDto['members']) => view.rerender(<I18nextProvider i18n={i18n}><AccountEditScreen {...props} sharing={loadedSharing({ isPrivate: true, members })} /></I18nextProvider>)
    await read(now)
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can edit' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can view' }))
    await save(view)
    await read(afterwards)
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can view' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can edit' }))
    expect(view.getByTestId('account-sharing-later')).toHaveTextContent(/won't see it until someone shares it/i)
    await save(view)
    expect(onSaveSharing).toHaveBeenCalledTimes(2)
    expect(onSaveSharing).toHaveBeenLastCalledWith({ isPrivate: true, shares: afterwards.slice(1).map(({ appuserKey, role }) => ({ appuserKey, access: role === 'viewer' ? 'read' : 'write' })) })
  })

  it.each([[true], [false]])('takes back the choice to share with the whole household: private before, %s', async (isPrivate) => {
    const onSaveSharing = noAnswer()
    const list = (nowPrivate: boolean) => loadedSharing({ isPrivate: nowPrivate, members: [ana, { ...rui, share: 'write', access: 'write' }, { ...eva, share: 'read', access: 'read' }] })
    const { props, view } = await renderEditor({ sharing: list(isPrivate), onSaveSharing })
    await fireEvent(wholeHousehold(view)!, 'valueChange', isPrivate)
    await save(view)
    // Read again meanwhile: the save had arrived after all.
    await view.rerender(<I18nextProvider i18n={await initMobileI18n('en')}><AccountEditScreen {...props} sharing={list(!isPrivate)} /></I18nextProvider>)
    await fireEvent(wholeHousehold(view)!, 'valueChange', !isPrivate)
    await save(view)
    expect(onSaveSharing).toHaveBeenCalledTimes(2)
    expect(onSaveSharing).toHaveBeenLastCalledWith(isPrivate ? { isPrivate: true, shares: [{ appuserKey: 4, access: 'write' }, { appuserKey: 5, access: 'read' }] } : { isPrivate: false, shares: [] })
  })

  const evaHidden = { ...eva, share: null, access: 'hidden' } as const
  it.each([
    ['someone else gave a member access', [ana, ruiCan('write'), evaHidden], [ana, ruiCan('write'), evaCanView], ['Can edit'], [{ appuserKey: 4, access: 'write' }, { appuserKey: 5, access: 'read' }]],
    ['the member it was about has left', [ana, ruiCan('write'), evaCanView], [ana, evaCanView], [], [{ appuserKey: 5, access: 'read' }]],
    ['the member it was about becomes a viewer', [ana, ruiCan('write'), evaCanView], [ana, { ...ruiCan('read'), role: 'viewer' }, evaCanView], [], [{ appuserKey: 4, access: 'read' }, { appuserKey: 5, access: 'read' }]],
  ] as [string, AccountSharesDto['members'], AccountSharesDto['members'], string[], unknown][])('keeps a private account private when meanwhile %s', async (_what, before, afterwards, undo, sent) => {
    const onSaveSharing = noAnswer()
    const { props, view } = await renderEditor({ sharing: loadedSharing({ isPrivate: true, members: before }), onSaveSharing })
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can edit' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can view' }))
    await save(view)
    await view.rerender(<I18nextProvider i18n={await initMobileI18n('en')}><AccountEditScreen {...props} sharing={loadedSharing({ isPrivate: true, members: afterwards })} /></I18nextProvider>)
    for (const choice of undo) {
      await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can view' }))
      await fireEvent.press(view.getByRole('radio', { name: choice }))
    }
    expect(view.getByTestId('account-sharing-later')).toHaveTextContent(/won't see it until someone shares it/i)
    await save(view)
    expect(onSaveSharing).toHaveBeenCalledTimes(2)
    expect(onSaveSharing).toHaveBeenLastCalledWith({ isPrivate: true, shares: sent })
  })

  it('keeps a shared account private after a save without an answer, until it is shared again', async () => {
    const onSaveSharing = jest.fn().mockRejectedValue(new ApiError('network'))
    const { props, view } = await renderEditor({ sharing: loadedSharing({ isPrivate: false }), onSaveSharing })
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can edit' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can view' }))
    await save(view)
    await view.rerender(<I18nextProvider i18n={await initMobileI18n('en')}><AccountEditScreen {...props} sharing={loadedSharing({ isPrivate: true, members: [ana, ruiCan('read'), evaCanView] })} /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can view' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can edit' }))
    expect(wholeHousehold(view)!.props.value).toBe(false)
    await save(view)
    expect(onSaveSharing).toHaveBeenLastCalledWith({ isPrivate: true, shares: [{ appuserKey: 4, access: 'write' }, { appuserKey: 5, access: 'read' }] })
    await fireEvent(wholeHousehold(view)!, 'valueChange', true)
    await save(view)
    expect(onSaveSharing).toHaveBeenLastCalledWith({ isPrivate: false, shares: [] })
  })

  it("doesn't share a shared account again because the member hidden from it leaves", async () => {
    const onSaveSharing = noAnswer()
    const { props, view } = await renderEditor({ sharing: loadedSharing({ isPrivate: false }), onSaveSharing })
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can edit' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Hidden' }))
    await save(view)
    await view.rerender(<I18nextProvider i18n={await initMobileI18n('en')}><AccountEditScreen {...props} sharing={loadedSharing({ isPrivate: false, members: [ana, evaCanView] })} /></I18nextProvider>)
    expect(wholeHousehold(view)!.props.value).toBe(false)
    await save(view)
    expect(onSaveSharing).toHaveBeenLastCalledWith({ isPrivate: true, shares: [{ appuserKey: 5, access: 'read' }] })
  })

  it('lets a card that keeps failing hold back neither the name nor the sharing', async () => {
    const onSaveCreditCard = jest.fn().mockRejectedValue(new ApiError('http', 500))
    const onSaveSharing = jest.fn().mockResolvedValue(undefined)
    const { props, view } = await renderEditor({ onSaveCreditCard, onSaveSharing, sharing: loadedSharing(), state: { status: 'loaded', model: { ...ownedModel, creditCard: { statementCloseDay: 31, paymentDueDay: 10, creditLimit: 1000, minimumPaymentPercent: null } } } })
    await fireEvent.changeText(view.getByLabelText('Payment due on (1–31)'), '12')
    await save(view)
    await rename(view, 'Renamed')
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can edit' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can view' }))
    await save(view)
    expect(props.onSaveAccount).toHaveBeenCalledWith({ accountName: 'Renamed' })
    expect(onSaveSharing).toHaveBeenCalledTimes(1)
    expect(onSaveCreditCard).toHaveBeenCalledTimes(2)
    // The card is tried first: the sharing can take away the right to change it.
    expect(onSaveCreditCard.mock.invocationCallOrder[1]).toBeLessThan(onSaveSharing.mock.invocationCallOrder[0]!)
    expect(props.onSaved).not.toHaveBeenCalled()
    expect(view.getByRole('alert')).toHaveTextContent(/You can safely save again/)

    // The sharing was answered, and someone else has hidden the account from Rui since.
    await view.rerender(<I18nextProvider i18n={await initMobileI18n('en')}><AccountEditScreen {...props} sharing={loadedSharing({ isPrivate: true, members: [ana, { ...rui, share: null, access: 'hidden' }, evaCanView] })} /></I18nextProvider>)
    expect(view.getByRole('button', { name: 'Access for Rui, Hidden' })).toBeOnTheScreen()
    await save(view)
    expect(onSaveSharing).toHaveBeenCalledTimes(1)
  })

  it('keeps a private account private when a saved change is undone while the card keeps failing', async () => {
    const onSaveCreditCard = jest.fn().mockRejectedValue(new ApiError('http', 500))
    const onSaveSharing = jest.fn().mockResolvedValue(undefined)
    const { props, view } = await renderEditor({ onSaveCreditCard, onSaveSharing, sharing: loadedSharing({ isPrivate: true, members: [ana, ruiCan('write'), evaCanView] }), state: { status: 'loaded', model: { ...ownedModel, creditCard: { statementCloseDay: 31, paymentDueDay: 10, creditLimit: 1000, minimumPaymentPercent: null } } } })
    await fireEvent.changeText(view.getByLabelText('Payment due on (1–31)'), '12')
    await save(view)
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can edit' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can view' }))
    await save(view)
    expect(onSaveSharing).toHaveBeenCalledTimes(1)
    await view.rerender(<I18nextProvider i18n={await initMobileI18n('en')}><AccountEditScreen {...props} sharing={loadedSharing({ isPrivate: true, members: [ana, ruiCan('read'), evaCanView] })} /></I18nextProvider>)
    await fireEvent.press(view.getByRole('button', { name: 'Access for Rui, Can view' }))
    await fireEvent.press(view.getByRole('radio', { name: 'Can edit' }))
    await save(view)
    expect(onSaveSharing).toHaveBeenLastCalledWith({ isPrivate: true, shares: [{ appuserKey: 4, access: 'write' }, { appuserKey: 5, access: 'read' }] })
  })

  it('sends a name that was taken back, though nothing else changed', async () => {
    const onSaveAccount = noAnswer()
    const { props, view } = await renderEditor({ onSaveAccount })
    await rename(view, 'Renamed')
    await save(view)
    await rename(view, 'Everyday')
    await save(view)
    expect(onSaveAccount.mock.calls).toEqual([[{ accountName: 'Renamed' }], [{ accountName: 'Everyday' }]])
    expect(props.onSaved).toHaveBeenCalledTimes(1)
  })

  it('sends a name that was taken back even when a save after it was refused', async () => {
    const onSaveAccount = noAnswer().mockRejectedValueOnce(new ApiError('http', 403))
    const { view } = await renderEditor({ onSaveAccount })
    await rename(view, 'Renamed')
    await save(view)
    await rename(view, 'Everyday')
    await save(view)
    await save(view)
    expect(onSaveAccount).toHaveBeenCalledTimes(3)
    expect(onSaveAccount).toHaveBeenLastCalledWith({ accountName: 'Everyday' })
  })

  it("sends a card's settings that were taken back, as a new cycle", async () => {
    const onSaveCreditCard = noAnswer()
    const { props, view } = await renderEditor({ onSaveCreditCard, state: { status: 'loaded', model: { ...ownedModel, creditCard: { statementCloseDay: 31, paymentDueDay: 10, creditLimit: 1000, minimumPaymentPercent: null } } } })
    await fireEvent.changeText(view.getByLabelText('Payment due on (1–31)'), '12')
    await save(view)
    await fireEvent.changeText(view.getByLabelText('Payment due on (1–31)'), '10')
    await save(view)
    expect(onSaveCreditCard).toHaveBeenCalledTimes(2)
    expect(onSaveCreditCard).toHaveBeenLastCalledWith({ statementCloseDay: 31, paymentDueDay: 10, creditLimit: 1000, minimumPaymentPercent: null }, true)
    expect(props.onSaved).toHaveBeenCalledTimes(1)
  })

  it('keeps an account that may be a card by now a card, as nothing turns it back', async () => {
    const { view } = await renderEditor({ onSaveCreditCard: noAnswer() })
    await fireEvent(view.getByRole('switch', { name: 'Credit card account' }), 'valueChange', true)
    await save(view)
    expect(view.getByRole('switch', { name: 'Credit card account' })).toBeDisabled()
  })

  it('has nothing to save once a refused name was taken back', async () => {
    const onSaveAccount = jest.fn().mockRejectedValue(new ApiError('http', 403))
    const { view } = await renderEditor({ onSaveAccount })
    await rename(view, 'Renamed')
    await save(view)
    await rename(view, 'Everyday')
    expect(view.getByRole('button', { name: 'Save details' })).toBeDisabled()
  })
})

describe('createAccountMetadataChanges', () => {
  it('diffs only the name for an unowned shared account, ignoring privacy drift', () => {
    expect(createAccountMetadataChanges(sharedModel, { name: 'Joint savings', isPrivate: true })).toBeNull()
    expect(createAccountMetadataChanges(sharedModel, { name: 'Renamed', isPrivate: true })).toEqual({ accountName: 'Renamed' })
  })

  it('diffs both fields for an owned account', () => {
    expect(createAccountMetadataChanges(ownedModel, { name: 'Everyday', isPrivate: false })).toBeNull()
    expect(createAccountMetadataChanges(ownedModel, { name: 'Everyday', isPrivate: true })).toEqual({ isPrivate: true })
    expect(createAccountMetadataChanges(ownedModel, { name: 'Renamed', isPrivate: true })).toEqual({ accountName: 'Renamed', isPrivate: true })
  })
})

describe('createCreditCardChanges', () => {
  const form = (overrides: Partial<Parameters<typeof createCreditCardChanges>[1]> = {}) => ({
    enabled: true,
    statementCloseDay: '31',
    paymentDueDay: '10',
    creditLimit: '1000',
    minimumPaymentPercent: '',
    ...overrides,
  })

  it('sends the cycle when an account is being marked as a card', () => {
    expect(createCreditCardChanges(null, form())).toEqual({
      statementCloseDay: 31,
      paymentDueDay: 10,
      creditLimit: 1000,
      minimumPaymentPercent: null,
    })
  })

  it('sends nothing when the cycle is unchanged', () => {
    const original = { statementCloseDay: 31, paymentDueDay: 10, creditLimit: 1000, minimumPaymentPercent: null }
    expect(createCreditCardChanges(original, form())).toBeNull()
  })

  it('sends only when a day or the limit moves', () => {
    const original = { statementCloseDay: 31, paymentDueDay: 10, creditLimit: 1000, minimumPaymentPercent: null }
    expect(createCreditCardChanges(original, form({ statementCloseDay: '28' }))).toMatchObject({ statementCloseDay: 28 })
    expect(createCreditCardChanges(original, form({ creditLimit: '' }))).toMatchObject({ creditLimit: null })
  })

  it('sends nothing when the switch is off', () => {
    expect(createCreditCardChanges(null, form({ enabled: false }))).toBeNull()
  })
})

test('parses credit card amounts using the app language', () => {
  const form = {
    enabled: true, statementCloseDay: '25', paymentDueDay: '10',
    creditLimit: '1.234,56', minimumPaymentPercent: '2,5',
  }
  expect(createCreditCardChanges(null, form, 'pt-PT')).toMatchObject({ creditLimit: 1234.56, minimumPaymentPercent: 2.5 })
  expect(createCreditCardChanges(null, { ...form, creditLimit: '0x100' }, 'en')?.creditLimit).toBeNaN()
})

describe('credit card settings in the editor', () => {
  it('reveals the cycle fields once the card switch is on', async () => {
    const { view } = await renderEditor()
    const toggle = view.getByRole('switch', { name: 'Credit card account' })
    expect(toggle.props.accessibilityState.checked).toBe(false)
    expect(view.queryByLabelText('Statement closes on (1–31)')).not.toBeOnTheScreen()
    await fireEvent(toggle, 'valueChange', true)
    expect(view.getByLabelText('Statement closes on (1–31)')).toBeOnTheScreen()
    expect(view.getByLabelText('Payment due on (1–31)')).toBeOnTheScreen()
    expect(view.getByLabelText('Credit limit')).toBeOnTheScreen()
  })

  it('says the dates change only while a bank-connected account becomes a card', async () => {
    const note = /The next syncs change the date/
    const turnOn = async (model: AccountEditModel) => {
      const { view } = await renderEditor({ state: { status: 'loaded', model } })
      expect(view.queryByText(note)).not.toBeOnTheScreen()
      await fireEvent(view.getByRole('switch', { name: 'Credit card account' }), 'valueChange', true)
      return view
    }
    const linked = await turnOn({ ...ownedModel, cardChangesDates: true })
    expect(linked.getByText(note)).toBeOnTheScreen()
    await linked.unmount()
    const manual = await turnOn({ ...ownedModel, cardChangesDates: false })
    expect(manual.queryByText(note)).not.toBeOnTheScreen()
  })

  it('saves the card settings before the account metadata', async () => {
    const saveCard = jest.fn().mockResolvedValue(undefined)
    const save = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderEditor({ onSaveCreditCard: saveCard, onSaveAccount: save })
    await fireEvent(view.getByRole('switch', { name: 'Credit card account' }), 'valueChange', true)
    await fireEvent.changeText(view.getByLabelText('Statement closes on (1–31)'), '31')
    await fireEvent.changeText(view.getByLabelText('Payment due on (1–31)'), '10')
    await fireEvent.press(view.getByRole('button', { name: 'Save details' }))
    await waitFor(() => expect(saveCard).toHaveBeenCalledWith({ statementCloseDay: 31, paymentDueDay: 10, creditLimit: null, minimumPaymentPercent: null }, true))
    expect(save).not.toHaveBeenCalled()
  })

  it.each([
    ['Credit limit', '2000', false],
    ['Statement closes on (1–31)', '28', true],
    ['Payment due on (1–31)', '12', true],
  ])('says whether a new %s moves the cycle', async (label, value, cycleChanged) => {
    const saveCard = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderEditor({
      onSaveCreditCard: saveCard,
      state: { status: 'loaded', model: { ...ownedModel, creditCard: { statementCloseDay: 31, paymentDueDay: 10, creditLimit: 1000, minimumPaymentPercent: null } } },
    })
    await fireEvent.changeText(view.getByLabelText(label), value)
    await fireEvent.press(view.getByRole('button', { name: 'Save details' }))
    await waitFor(() => expect(saveCard).toHaveBeenCalledWith(expect.anything(), cycleChanged))
  })

  it('retries only the account details after its card settings were saved', async () => {
    const saveCard = jest.fn().mockResolvedValue(undefined)
    const save = jest.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue(undefined)
    const { props, view } = await renderEditor({ onSaveCreditCard: saveCard, onSaveAccount: save })
    await fireEvent(view.getByRole('switch', { name: 'Credit card account' }), 'valueChange', true)
    await fireEvent.changeText(view.getByLabelText('Name'), 'Travel card')
    const saveButton = view.getByRole('button', { name: 'Save details' })
    await fireEvent.press(saveButton)
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(props.onSaved).not.toHaveBeenCalled()

    await fireEvent.press(saveButton)

    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(saveCard).toHaveBeenCalledTimes(1)
    expect(props.onSaved).toHaveBeenCalledTimes(1)
  })

  it('locks the card toggle once the account is a card', async () => {
    const { view } = await renderEditor({ state: { status: 'loaded', model: { ...ownedModel, creditCard: { statementCloseDay: 25, paymentDueDay: 10, creditLimit: 1500, minimumPaymentPercent: null } } } })
    const toggle = view.getByRole('switch', { name: 'Credit card account' })
    expect(toggle.props.accessibilityState.checked).toBe(true)
    expect(toggle.props.accessibilityState.disabled).toBe(true)
    expect(view.getByLabelText('Statement closes on (1–31)').props.value).toBe('25')
  })
})
