import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { AccessibilityInfo, Alert, type AlertButton } from 'react-native'

import { ApiError } from '@/lib/api/errors'
import { initMobileI18n } from '@/lib/i18n'
import { expectAskedBeforeClosing, expectClosedAtOnce } from '@/test/discard-question'
import { touchHeight } from '@/test/touch-target'

import { TagsRoute } from './tags-route'

const mockBack = jest.fn()
const mockReplace = jest.fn()
const mockCreate = jest.fn()
const mockEdit = jest.fn()
const mockDelete = jest.fn()
const mockRefetch = jest.fn()
const mockCount = jest.fn()
let mockFocused = true
let mockPending = false
let mockAccess = 'allowed'
let mockQuery: Record<string, unknown>

const trip = { tagKey: 1, name: 'Trip', color: '#ef4444' }
const work = { tagKey: 2, name: 'Work', color: '#94a3b8' }

jest.mock('expo-router', () => ({
  useNavigation: () => ({ isFocused: () => mockFocused }),
  useRouter: () => ({ back: mockBack, canGoBack: () => true, replace: mockReplace }),
}))
const mockRefetchAccess = jest.fn(async () => undefined)
jest.mock('@/features/household/use-write-access', () => ({ useHouseholdWriteAccess: () => ({ access: mockAccess, refetch: mockRefetchAccess }) }))
jest.mock('./use-tags', () => ({
  ...jest.requireActual('./use-tags'),
  useTags: () => ({ refetch: mockRefetch, ...mockQuery }),
  useCreateTag: () => ({ mutateAsync: mockCreate, isPending: mockPending }),
  useEditTag: () => ({ mutateAsync: mockEdit, isPending: false }),
  useDeleteTag: () => ({ mutateAsync: mockDelete, isPending: false }),
  useTaggedTransactionCount: () => mockCount,
}))

async function renderRoute(locale = 'en') {
  const i18n = await initMobileI18n(locale)
  return render(<I18nextProvider i18n={i18n}><TagsRoute /></I18nextProvider>)
}

/** Presses the button `text` of the last system alert. */
const answerAlert = async (alert: jest.SpyInstance, text: string) => {
  const buttons = alert.mock.calls.at(-1)![2] as AlertButton[]
  await act(async () => { buttons.find((button) => button.text === text)!.onPress?.() })
}

describe('TagsRoute', () => {
  let alert: jest.SpyInstance
  beforeEach(() => {
    jest.clearAllMocks()
    mockPending = false
    mockFocused = true
    mockAccess = 'allowed'
    mockQuery = { data: { tags: [trip, work] } }
    mockCreate.mockResolvedValue({ ...trip, tagKey: 9 })
    mockEdit.mockResolvedValue(trip)
    mockDelete.mockResolvedValue(undefined)
    mockCount.mockResolvedValue(12)
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  it('lists the household tags, each with an edit and a delete button a finger can hit', async () => {
    const view = await renderRoute()
    expect(view.getByRole('button', { name: 'Settings, Tags' })).toBeOnTheScreen()
    for (const name of ['Edit Trip', 'Delete Trip', 'Edit Work', 'Delete Work']) {
      expect(touchHeight(view.getByRole('button', { name }))).toBeGreaterThanOrEqual(44)
    }
    await fireEvent.press(view.getByRole('button', { name: 'Back to More' }))
    expect(mockBack).toHaveBeenCalledTimes(1)
  })

  it('renames a tag, sending only its new name', async () => {
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Edit Trip' }))
    await fireEvent.changeText(view.getByLabelText('Name'), ' Holiday ')
    await fireEvent.press(view.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(view.queryByTestId('tag-form')).not.toBeOnTheScreen())
    expect(mockEdit).toHaveBeenCalledWith({ tagKey: 1, name: 'Holiday', color: undefined })
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('Tag updated')
  })

  it('changes the colour alone, and closes without sending when nothing changed', async () => {
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Edit Trip' }))
    await fireEvent.press(view.getByRole('button', { name: 'Save' }))
    expect(mockEdit).not.toHaveBeenCalled()
    expect(view.queryByTestId('tag-form')).not.toBeOnTheScreen()

    await fireEvent.press(view.getByRole('button', { name: 'Edit Trip' }))
    await fireEvent.changeText(view.getByLabelText('Colour'), '#22C55E')
    await fireEvent.press(view.getByRole('button', { name: 'Save' }))
    expect(mockEdit).toHaveBeenCalledWith({ tagKey: 1, name: undefined, color: '#22c55e' })
  })

  it.each([
    ['a new tag', 'tags-add', 'Holiday'],
    ['a tag being edited', null, 'Journey'],
  ])('asks before what was typed for %s is lost', async (_form, add, typed) => {
    const view = await renderRoute()
    const open = () => fireEvent.press(add ? view.getByTestId(add) : view.getByRole('button', { name: 'Edit Trip' }))
    const leave = () => fireEvent.press(view.getAllByRole('button', { name: 'Close' })[0]!)
    const isOpen = () => view.queryByTestId('tag-form') !== null
    await open()
    await expectClosedAtOnce(leave, isOpen)
    await open()
    await fireEvent.changeText(view.getByTestId('tag-form-name'), typed)
    await expectAskedBeforeClosing(leave, isOpen)
  })

  it('refuses an empty name, a bad colour and a name another tag has, before sending', async () => {
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Edit Trip' }))
    const save = () => fireEvent.press(view.getByRole('button', { name: 'Save' }))
    await fireEvent.changeText(view.getByLabelText('Name'), '  ')
    await save()
    expect(view.getByText('Enter a name.')).toBeOnTheScreen()
    await fireEvent.changeText(view.getByLabelText('Name'), 'wORK')
    expect(view.queryByText('Enter a name.')).not.toBeOnTheScreen()
    await save()
    expect(view.getByText('A tag with this name already exists.')).toBeOnTheScreen()
    // A tag may keep its own name in another case.
    await fireEvent.changeText(view.getByLabelText('Name'), 'TRIP')
    await fireEvent.changeText(view.getByLabelText('Colour'), 'red')
    await save()
    expect(view.getByText('Use a colour like #94a3b8.')).toBeOnTheScreen()
    expect(mockEdit).not.toHaveBeenCalled()
  })

  it('adds a tag', async () => {
    const view = await renderRoute()
    await fireEvent.press(view.getByTestId('tags-add'))
    const form = within(view.getByTestId('tag-form'))
    await fireEvent.changeText(form.getByLabelText('Name'), 'Garden')
    await fireEvent.press(form.getByRole('button', { name: 'Add tag' }))
    await waitFor(() => expect(view.queryByTestId('tag-form')).not.toBeOnTheScreen())
    expect(mockCreate).toHaveBeenCalledWith({ name: 'Garden', color: '#94a3b8' })
  })

  it.each([
    [new ApiError('http', 409), 'A tag with this name already exists.', true],
    [new ApiError('http', 404), 'This tag no longer exists. Someone in your household may have deleted it.', true],
    [new ApiError('network'), 'The connection was lost, so the change may have been saved. Check your tags before trying again.', true],
    [new ApiError('household-read-only', 403), /view-only access to this household/, false],
    [new ApiError('demo-forbidden', 403), 'Demo profiles are read-only. Nothing was changed.', false],
    [new ApiError('http', 500), 'The tag could not be saved. Try again.', false],
  ])('keeps the draft and says why a save failed: %s', async (error, message, reread) => {
    mockEdit.mockRejectedValue(error)
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Edit Trip' }))
    await fireEvent.changeText(view.getByLabelText('Name'), 'Holiday')
    await fireEvent.press(view.getByRole('button', { name: 'Save' }))
    expect(await view.findByText(message)).toBeOnTheScreen()
    expect(view.getByLabelText('Name').props.value).toBe('Holiday')
    expect(mockRefetch).toHaveBeenCalledTimes(reread ? 1 : 0)
  })

  it("asks before deleting, in web's words, and sends nothing on cancel", async () => {
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Delete Trip' }))
    expect(alert).toHaveBeenCalledWith('Delete “Trip”?', '12 of your transactions have this tag. The tag is removed from every transaction in your household. The transactions themselves stay as they are.', expect.any(Array))
    await answerAlert(alert, 'Cancel')
    expect(mockDelete).not.toHaveBeenCalled()
    await answerAlert(alert, 'Delete tag')
    expect(mockDelete).toHaveBeenCalledWith(1)
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('Tag deleted')
  })

  it.each([
    [12, '12 of your transactions have this tag. The tag is removed'],
    [1, '1 of your transactions has this tag. The tag is removed'],
    [0, 'None of your transactions has this tag. The tag is removed'],
    // The count could not be read: only what is true of any tag.
    [null, 'The tag is removed'],
  ])('says before deleting how many of the person\'s transactions have the tag (%s)', async (count, message) => {
    mockCount.mockResolvedValue(count)
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Delete Trip' }))
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1))
    expect(mockCount).toHaveBeenCalledWith(1)
    expect(alert.mock.calls[0]![1]).toMatch(new RegExp(`^${message}`))
    expect(mockDelete).not.toHaveBeenCalled()
  })

  it('does not ask over another screen, and offers the buttons again on the way back', async () => {
    let answer: (count: number) => void = () => undefined
    mockCount.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Delete Trip' }))
    mockFocused = false
    await act(async () => answer(3))
    expect(alert).not.toHaveBeenCalled()
    expect(view.getByRole('button', { name: 'Delete Trip' })).toBeEnabled()
  })

  it('does not ask on a screen the person has left', async () => {
    let answer: (count: number) => void = () => undefined
    mockCount.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Delete Trip' }))
    expect(view.getByRole('button', { name: 'Delete Work' })).toBeDisabled()
    await view.unmount()
    await act(async () => answer(3))
    expect(alert).not.toHaveBeenCalled()
  })

  it('counts a tag someone else already deleted as deleted, and reads the list again', async () => {
    mockDelete.mockRejectedValue(new ApiError('http', 404))
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Delete Trip' }))
    await answerAlert(alert, 'Delete tag')
    expect(mockRefetch).toHaveBeenCalledTimes(1)
    expect(view.queryByRole('alert')).not.toBeOnTheScreen()
  })

  it('says when a tag could not be deleted', async () => {
    mockDelete.mockRejectedValue(new ApiError('http', 500))
    const view = await renderRoute()
    await fireEvent.press(view.getByRole('button', { name: 'Delete Trip' }))
    await answerAlert(alert, 'Delete tag')
    expect(await view.findByText('The tag could not be deleted. Try again.')).toBeOnTheScreen()
  })

  it.each(['checking', 'refused'])('offers the list and nothing to change while access is %s', async (access) => {
    mockAccess = access
    const view = await renderRoute()
    expect(view.getByText('Trip')).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: /Edit|Delete|Add/ })).not.toBeOnTheScreen()
  })

  it('says there are none yet, to a viewer without offering to add one', async () => {
    mockQuery = { data: { tags: [] } }
    const view = await renderRoute()
    expect(view.getByText(/^No tags yet\. Add one here/)).toBeOnTheScreen()
    mockAccess = 'refused'
    const viewer = await renderRoute()
    expect(viewer.getByText('No tags yet.')).toBeOnTheScreen()
  })

  it('shows loading, a failure with a way to retry, and an old list as old', async () => {
    mockQuery = { isLoading: true }
    expect((await renderRoute()).getByRole('progressbar', { name: 'Loading tags…' })).toBeOnTheScreen()

    mockQuery = { isError: true }
    const failed = await renderRoute()
    expect(failed.getByTestId('tags-add').props.accessibilityState.disabled).toBe(true)
    await fireEvent.press(failed.getByRole('button', { name: 'Retry' }))
    expect(mockRefetch).toHaveBeenCalledTimes(1)

    mockQuery = { data: { tags: [trip] }, isRefreshFailure: true }
    const stale = await renderRoute()
    expect(stale.getByText('Trip')).toBeOnTheScreen()
    expect(stale.getByText('Could not refresh. Showing previously loaded tags')).toBeOnTheScreen()
  })

  it('names its actions in German', async () => {
    const view = await renderRoute('de')
    expect(view.getByRole('button', { name: 'Trip bearbeiten' })).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Schlagwort hinzufügen' })).toBeOnTheScreen()
  })
})
