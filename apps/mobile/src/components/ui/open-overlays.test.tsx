import { fireEvent, render, screen } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { Text } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'

import { PersonMenu } from '@/components/shell/top-bar'
import { initMobileI18n } from '@/lib/i18n'

import { useOverlayOpen } from './open-overlays'
import { PageHeader } from './page-header'
import { Sheet } from './sheet'

const Status = () => <Text>{useOverlayOpen() ? 'covered' : 'clear'}</Text>

const noop = () => undefined

it('knows when a sheet opens, closes or goes away', async () => {
  const i18n = await initMobileI18n('en')
  const tree = (sheet: boolean | null) => (
    <I18nextProvider i18n={i18n}>
      <Status />
      {sheet === null ? null : <Sheet onClose={noop} title="Filters" visible={sheet}><Text>Body</Text></Sheet>}
    </I18nextProvider>
  )
  const view = await render(tree(false))
  expect(screen.getByText('clear')).toBeOnTheScreen()
  await view.rerender(tree(true))
  expect(screen.getByText('covered', { includeHiddenElements: true })).toBeTruthy()
  await view.rerender(tree(false))
  expect(screen.getByText('clear')).toBeOnTheScreen()
  await view.rerender(tree(true))
  await view.rerender(tree(null))
  expect(screen.getByText('clear')).toBeOnTheScreen()
})

it('knows when the person menu or a page\'s help is open', async () => {
  const i18n = await initMobileI18n('en')
  await render(
    <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
      <I18nextProvider i18n={i18n}>
        <Status />
        <PageHeader helpText="What this page is for" title="Home" />
        <PersonMenu email={null} name="Ana" onOpenAppearance={noop} onOpenHelp={noop} onOpenSettings={noop} onSignOut={noop} theme={null} version={null} />
      </I18nextProvider>
    </SafeAreaProvider>,
  )
  await fireEvent.press(screen.getByTestId('person-menu-trigger'))
  expect(screen.getByText('covered', { includeHiddenElements: true })).toBeTruthy()
  await fireEvent.press(screen.getByLabelText('Cancel'))
  expect(screen.getByText('clear', { includeHiddenElements: true })).toBeTruthy()
  await fireEvent.press(screen.getByLabelText('What this page is for'))
  expect(screen.getByText('covered', { includeHiddenElements: true })).toBeTruthy()
})
