import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { fireEvent, render } from '@testing-library/react-native'
import { Text, TextInput } from 'react-native'

import { LockCoverContext, Modal } from './modal'

const src = join(__dirname, '..', '..')

function Sheet({ locked, visible = true }: { locked: boolean; visible?: boolean }) {
  return (
    <LockCoverContext value={locked ? <Text>locked</Text> : null}>
      <Modal visible={visible}><TextInput accessibilityLabel="Note" /></Modal>
    </LockCoverContext>
  )
}

it('covers an open sheet and keeps what was typed in it', async () => {
  const view = await render(<Sheet locked={false} />)
  await fireEvent.changeText(view.getByLabelText('Note'), 'half a note')
  const field = view.getByLabelText('Note')

  await view.rerender(<Sheet locked />)
  expect(view.getByText('locked')).toBeOnTheScreen()
  // Not for a keyboard's focus, VoiceOver or TalkBack.
  expect(view.queryByLabelText('Note')).toBeNull()

  await view.rerender(<Sheet locked={false} />)
  expect(view.queryByText('locked')).toBeNull()
  // The same field, never mounted again.
  expect(view.getByLabelText('Note')).toBe(field)
})

it('opens a sheet asked for while the app is locked after the unlock', async () => {
  const view = await render(<Sheet locked visible={false} />)
  await view.rerender(<Sheet locked />)
  expect(view.queryByLabelText('Note')).toBeNull()
  await view.rerender(<Sheet locked={false} />)
  expect(view.getByLabelText('Note')).toBeOnTheScreen()
})

it('closes a sheet under the cover', async () => {
  const view = await render(<Sheet locked={false} />)
  await view.rerender(<Sheet locked />)
  await view.rerender(<Sheet locked visible={false} />)
  expect(view.queryByText('locked')).toBeNull()
  await view.rerender(<Sheet locked />)
  expect(view.queryByLabelText('Note')).toBeNull()
})

it('is the only Modal in the app: the app lock could not cover another one', () => {
  const others = readdirSync(src, { encoding: 'utf8', recursive: true })
    .filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'))
    .filter((file) => /import \{[^}]*\bModal\b[^}]*\} from 'react-native'/.test(readFileSync(join(src, file), 'utf8')))
    .sort()
  // The lock's own dialog, and the component itself.
  expect(others).toEqual(['components/ui/modal.tsx', 'features/security/app-lock-overlay.tsx'])
})
