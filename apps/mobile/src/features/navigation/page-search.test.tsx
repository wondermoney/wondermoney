import { fireEvent, render } from '@testing-library/react-native'
import { I18nextProvider } from 'react-i18next'
import { AccessibilityInfo, Platform } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

import { PageSearch } from './page-search'

const mockNavigate = jest.fn()
jest.mock('expo-router', () => ({ useRouter: () => ({ navigate: mockNavigate }) }))
jest.mock('@/lib/server/use-instance', () => ({ useFeature: () => true }))

const open = async () => {
  const i18n = await initMobileI18n('en')
  const view = await render(<I18nextProvider i18n={i18n}><PageSearch /></I18nextProvider>)
  await fireEvent.press(view.getByRole('button', { name: 'Search' }))
  return view
}
type View = Awaited<ReturnType<typeof open>>
const field = (view: View) => view.getByLabelText('Find a page')
const type = async (view: View, ...typed: string[]) => {
  for (const text of typed) await fireEvent.changeText(field(view), text)
}

describe('the page search', () => {
  afterEach(() => { jest.restoreAllMocks() })

  it('finds a page by its name and opens it', async () => {
    const view = await open()
    await type(view, 'loans')
    await fireEvent.press(view.getByRole('link', { name: 'Loans' }))
    expect(mockNavigate).toHaveBeenCalledWith('/loans')
  })

  it('reads out on iOS that no page matches, once', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined)
    const view = await open()
    expect(announce).not.toHaveBeenCalled()
    await type(view, 'xq', 'xqz')
    expect(announce.mock.calls).toEqual([['No matching pages']])
    await type(view, '', 'xqz')
    expect(announce).toHaveBeenCalledTimes(2)
  })

  it('leaves a drag on a long text to the list on Android', async () => {
    jest.replaceProperty(Platform, 'OS', 'android')
    const view = await open()
    await fireEvent(field(view), 'scroll', { nativeEvent: { contentOffset: { x: 134, y: 0 } } })
    expect(field(view).parent?.props.pointerEvents).toBe('box-only')
  })
})
