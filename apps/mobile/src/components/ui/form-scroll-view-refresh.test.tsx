import { render, screen } from '@testing-library/react-native'
import { Platform, RefreshControl, Text } from 'react-native'

import { FormScrollView } from './form-scroll-view'

const refresh = <RefreshControl refreshing={false} onRefresh={() => undefined} />
const mode = () => screen.getByTestId('page').props.mode

describe('FormScrollView beside pull-to-refresh', () => {
  afterEach(() => jest.restoreAllMocks())

  // iOS shows the refresh spinner by adding its height to the top content inset, and takes it
  // off again when it ends. Setting the inset in between leaves it negative: the top of the page
  // stays out of reach (#2522).
  it('leaves the content inset to the spinner on iOS', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios')
    await render(<FormScrollView refreshControl={refresh} testID="page"><Text>Row</Text></FormScrollView>)
    expect(mode()).toBe('layout')
  })

  it('keeps the inset for a form without it, and on Android', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios')
    await render(<FormScrollView testID="page"><Text>Row</Text></FormScrollView>)
    expect(mode()).toBe('insets')

    jest.replaceProperty(Platform, 'OS', 'android')
    await screen.rerender(<FormScrollView refreshControl={refresh} testID="page"><Text>Row</Text></FormScrollView>)
    expect(mode()).toBe('insets')
  })
})
