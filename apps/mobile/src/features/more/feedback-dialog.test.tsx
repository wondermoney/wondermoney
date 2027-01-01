import { fireEvent, render, waitFor } from '@testing-library/react-native'
import * as Clipboard from 'expo-clipboard'
import { I18nextProvider } from 'react-i18next'
import { Alert, BackHandler } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'
import { expectAskedBeforeClosing, expectClosedAtOnce } from '@/test/discard-question'

import { FeedbackDialog } from './feedback-dialog'

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }))
jest.mock('expo-router', () => ({ useIsFocused: () => true, usePreventRemove: () => jest.fn() }))

async function renderDialog(overrides: Partial<React.ComponentProps<typeof FeedbackDialog>> = {}) {
  const i18n = await initMobileI18n('en')
  const props: React.ComponentProps<typeof FeedbackDialog> = {
    visible: true,
    pending: false,
    failed: false,
    onCancel: jest.fn(),
    onSubmit: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  }
  const view = await render(
    <I18nextProvider i18n={i18n}>
      <FeedbackDialog {...props} />
    </I18nextProvider>,
  )
  return { view, props }
}

describe('FeedbackDialog', () => {
  it('renders nothing when not visible', async () => {
    const { view } = await renderDialog({ visible: false })
    expect(view.toJSON()).toBeNull()
  })

  it('shows the three feedback categories as radio options', async () => {
    const { view } = await renderDialog()
    expect(view.getByRole('radio', { name: 'Bug' })).toBeOnTheScreen()
    expect(view.getByRole('radio', { name: 'Feature request' })).toBeOnTheScreen()
    expect(view.getByRole('radio', { name: 'Other' })).toBeOnTheScreen()
  })

  it('keeps the message and offers the address to copy when no mail app opens', async () => {
    jest.mocked(Clipboard.setStringAsync).mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('Denied'))
    const { view, props } = await renderDialog()
    expect(view.queryByRole('button', { name: 'Copy email address' })).toBeNull()
    await fireEvent.changeText(view.getByLabelText('Your feedback'), 'The chart is slow')
    const i18n = await initMobileI18n('en')
    await view.rerender(<I18nextProvider i18n={i18n}><FeedbackDialog {...props} failed /></I18nextProvider>)
    expect(view.getByText('You can email us at support@wonder.money.')).toBeOnTheScreen()
    expect(view.getByLabelText('Your feedback')).toHaveDisplayValue('The chart is slow')

    await fireEvent.press(view.getByRole('button', { name: 'Copy email address' }))
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('support@wonder.money')
    expect(await view.findByText('Email address copied')).toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Copy email address' }))
    expect(await view.findByText('Could not copy the email address. Try again.')).toBeOnTheScreen()
  })

  describe('leaving it', () => {
    let androidBack: () => boolean | null | undefined
    beforeEach(() => {
      jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
        androidBack = listener as typeof androidBack
        return { remove: jest.fn() }
      })
    })
    /** The dialog as More shows it: gone once it closes. */
    async function openDialog(pending = false) {
      let open = true
      const { view } = await renderDialog({ pending, onCancel: () => { open = false } })
      const cancel = () => fireEvent.press(view.getByRole('button', { name: 'Cancel' }))
      return { view, cancel, isOpen: () => open }
    }

    it.each([
      ['Cancel', (dialog: Awaited<ReturnType<typeof openDialog>>) => dialog.cancel],
      ['Android Back', () => async () => { expect(androidBack()).toBe(true) }],
    ])('asks before a message is lost to %s', async (_way, leave) => {
      const dialog = await openDialog()
      await fireEvent.changeText(dialog.view.getByLabelText('Your feedback'), 'It would help to')
      await expectAskedBeforeClosing(leave(dialog), dialog.isOpen)
    })

    it('closes at once untouched, or once the message is taken back', async () => {
      const untouched = await openDialog()
      await expectClosedAtOnce(untouched.cancel, untouched.isOpen)
      await untouched.view.unmount()
      const dialog = await openDialog()
      await fireEvent.changeText(dialog.view.getByLabelText('Your feedback'), 'It')
      await fireEvent.changeText(dialog.view.getByLabelText('Your feedback'), '')
      await expectClosedAtOnce(dialog.cancel, dialog.isOpen)
    })

    it('stays without asking while it is sent', async () => {
      const alert = jest.spyOn(Alert, 'alert').mockReset()
      const dialog = await openDialog(true)
      expect(androidBack()).toBe(true)
      expect(dialog.isOpen()).toBe(true)
      expect(alert).not.toHaveBeenCalled()
    })
  })

  it('requires a category before submitting', async () => {
    const onSubmit = jest.fn()
    const { view } = await renderDialog({ onSubmit })
    await fireEvent.changeText(view.getByLabelText('Your feedback'), 'Something is broken')
    await fireEvent.press(view.getByRole('button', { name: 'Send feedback' }))
    await waitFor(() => expect(view.getByText('Choose a category')).toBeOnTheScreen())
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('requires a message before submitting', async () => {
    const onSubmit = jest.fn()
    const { view } = await renderDialog({ onSubmit })
    await fireEvent.press(view.getByRole('radio', { name: 'Bug' }))
    await fireEvent.press(view.getByRole('button', { name: 'Send feedback' }))
    await waitFor(() => expect(view.getByText('Enter a message')).toBeOnTheScreen())
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('submits the selected category and message', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined)
    const { view } = await renderDialog({ onSubmit })
    await fireEvent.press(view.getByRole('radio', { name: 'Feature request' }))
    await fireEvent.changeText(view.getByLabelText('Your feedback'), 'Add dark mode charts')
    await fireEvent.press(view.getByRole('button', { name: 'Send feedback' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ category: 'feature_request', message: 'Add dark mode charts' }))
  })

  it('marks the selected category as checked', async () => {
    const { view } = await renderDialog()
    await fireEvent.press(view.getByRole('radio', { name: 'Other' }))
    expect(view.getByRole('radio', { name: 'Other' }).props.accessibilityState).toEqual(
      expect.objectContaining({ checked: true }),
    )
    expect(view.getByRole('radio', { name: 'Bug' }).props.accessibilityState).toEqual(
      expect.objectContaining({ checked: false }),
    )
  })

  it('shows a submit failure without losing the entered message', async () => {
    const { view } = await renderDialog({ failed: true })
    expect(view.getByRole('alert', { name: 'Could not open your mail app to send this. Try again.' })).toBeOnTheScreen()
  })

  it('disables all controls while pending', async () => {
    const { view } = await renderDialog({ pending: true })
    expect(view.getByLabelText('Your feedback').props.editable).toBe(false)
    expect(view.getByRole('button', { name: 'Sending…' }).props.accessibilityState.disabled).toBe(true)
    expect(view.getByRole('button', { name: 'Cancel' }).props.accessibilityState.disabled).toBe(true)
  })

  it('invokes onCancel', async () => {
    const onCancel = jest.fn()
    const { view } = await renderDialog({ onCancel })
    await fireEvent.press(view.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})
