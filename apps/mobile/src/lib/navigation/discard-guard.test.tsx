import { Stack, router } from 'expo-router'
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library'
import { Alert, Button, Text, TextInput } from 'react-native'
import { useState } from 'react'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { useChangedSinceOpening, useDiscardGuard, useReportDirty, type DiscardCopy } from './discard-guard'

const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)

/** A route and its form, filled in on opening as the app's forms are. */
function NewThing() {
  const [busy, setBusy] = useState(false)
  const guard = useDiscardGuard({ busy })
  return <>
    <Form onDirtyChange={guard.setDirty} />
    <Button title="Close" onPress={() => void guard.leave(() => router.replace('/list'))} />
    <Button title="Save" onPress={() => setBusy(true)} />
    <Button title="Fail" onPress={() => setBusy(false)} />
    <Button title="Saved" onPress={() => { setBusy(false); guard.release(); router.replace('/saved') }} />
  </>
}
function Form({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const [name, setName] = useState('Filled in')
  useReportDirty(useChangedSinceOpening([name]), onDirtyChange)
  return <TextInput accessibilityLabel="Name" onChangeText={setName} value={name} />
}

async function open(language = 'en') {
  const i18n = await initMobileI18n(language)
  const view = await renderRouter({
    _layout: () => <I18nextProvider i18n={i18n}><Stack /></I18nextProvider>,
    index: () => <Text>Home</Text>,
    list: () => <Text>List</Text>,
    saved: () => <Text>Saved thing</Text>,
    new: NewThing,
  }, { initialUrl: '/' })
  await act(async () => router.push('/new'))
  expect(view.getPathname()).toBe('/new')
  return view
}
const type = (value: string) => fireEvent.changeText(screen.getByLabelText('Name'), value)
const press = (name: string) => fireEvent.press(screen.getByText(name))
const back = () => act(async () => router.back())
/** Presses a button of the alert on screen, or dismisses it as a tap outside does on Android. */
const answer = (choice: 'cancel' | 'discard' | 'dismiss') => act(async () => {
  const [, , buttons, options] = alert.mock.lastCall!
  if (choice === 'dismiss') options?.onDismiss?.()
  else buttons?.find((button) => button.style === (choice === 'cancel' ? 'cancel' : 'destructive'))?.onPress?.()
})

describe('a form that asks before it throws away what was typed', () => {
  beforeEach(() => alert.mockClear())

  it('leaves at once while nothing was changed, also with values filled in', async () => {
    const closed = await open()
    await press('Close')
    expect(closed.getPathname()).toBe('/list')
    await closed.unmount()

    const returned = await open()
    await back()
    expect(returned.getPathname()).toBe('/')
    expect(alert).not.toHaveBeenCalled()
  })

  it('leaves at once when what was typed is taken back', async () => {
    const view = await open()
    await type('Something else')
    await type('Filled in')
    await back()
    expect(view.getPathname()).toBe('/')
    expect(alert).not.toHaveBeenCalled()
  })

  it.each([
    ['its close button', () => press('Close'), '/list'],
    ['Back', back, '/'],
    ['another page', () => act(async () => router.replace('/saved')), '/saved'],
  ])('asks on the way out through %s, keeps the form on Cancel and leaves on Discard', async (_way, leave, destination) => {
    const view = await open()
    await type('Groceries')
    for (const keep of ['cancel', 'dismiss'] as const) {
      await leave()
      await answer(keep)
      expect(view.getPathname()).toBe('/new')
      expect(screen.getByLabelText('Name').props.value).toBe('Groceries')
    }
    expect(alert).toHaveBeenCalledTimes(2)
    await leave()
    await answer('discard')
    expect(view.getPathname()).toBe(destination)
    expect(alert).toHaveBeenCalledTimes(3)
  })

  it('asks once, however often Back is pressed', async () => {
    await open()
    await type('Groceries')
    await back()
    await back()
    expect(alert).toHaveBeenCalledTimes(1)
  })

  it('stays without asking while a save runs, and asks again after one failed', async () => {
    const view = await open()
    await type('Groceries')
    await press('Save')
    await back()
    await press('Close')
    expect(view.getPathname()).toBe('/new')
    expect(alert).not.toHaveBeenCalled()
    await press('Fail')
    await back()
    expect(alert).toHaveBeenCalledTimes(1)
  })

  it('goes on without asking once it was saved', async () => {
    const view = await open()
    await type('Groceries')
    await press('Save')
    await press('Saved')
    expect(view.getPathname()).toBe('/saved')
    expect(alert).not.toHaveBeenCalled()
  })

  it.each([
    ['en', 'Discard unsaved changes?', 'Cancel', 'Discard changes'],
    ['pt-PT', 'Descartar alterações não guardadas?', 'Cancelar', 'Descartar alterações'],
    ['es', '¿Descartar los cambios sin guardar?', 'Cancelar', 'Descartar cambios'],
    ['fr', 'Abandonner les modifications ?', 'Annuler', 'Abandonner les modifications'],
    ['it', 'Scartare le modifiche non salvate?', 'Annulla', 'Scarta le modifiche'],
    ['de', 'Nicht gespeicherte Änderungen verwerfen?', 'Abbrechen', 'Änderungen verwerfen'],
  ])('asks in %s', async (language, title, cancel, discard) => {
    await open(language)
    await type('Groceries')
    await back()
    const [asked, message, buttons] = alert.mock.lastCall!
    expect(asked?.replace(/\s/g, ' ')).toBe(title)
    expect(message).toMatch(/\S.*\.$/)
    expect(buttons?.map((button) => button.text)).toEqual([cancel, discard])
  })
})

it.each(['en', 'pt-PT', 'es', 'fr', 'it', 'de'])('says what is lost in a full sentence on every form in %s', async (language) => {
  const i18n = await initMobileI18n(language)
  const forms: readonly DiscardCopy[] = ['newForm', 'accountEdit', 'budgetEdit', 'categoryManage', 'goalDetail.editor', 'loanEdit']
  for (const form of forms) expect(i18n.t(`${form}.discardMessage`)).toMatch(/\S\.$/)
})
