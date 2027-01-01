import path from 'node:path'

import { createCanvas, GlobalFonts } from '@napi-rs/canvas'
import { I18nextProvider } from 'react-i18next'
import type { ReactNode } from 'react'
import { StyleSheet, Text } from 'react-native'
import { router, Slot } from 'expo-router'
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library'

import AuthenticatedLayout from '@/app/(app)/_layout'
import { foundationResources, initMobileI18n } from '@/lib/i18n'

import ProductTabsLayout from '@/app/(app)/(tabs)/_layout'

jest.mock('@/components/providers/authenticated-route-boundary', () => ({
  AuthenticatedRouteBoundary: ({ children }: { children: ReactNode }) => children,
}))

jest.mock('@/features/onboarding/onboarding-gate', () => ({
  OnboardingGate: ({ children }: { children: ReactNode }) => children,
}))

jest.mock('@/features/security/app-lock-gate', () => ({
  AppLockGate: ({ children }: { children: ReactNode }) => children,
}))

// Exercise the same shell in compact and wide windows.
const mockWindow = { width: 390, height: 844, scale: 3, fontScale: 1 }
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockWindow,
}))

async function renderShell(width: number, locale = 'en') {
  const i18n = await initMobileI18n(locale)
  const Root = () => <I18nextProvider i18n={i18n}><Slot /></I18nextProvider>
  mockWindow.width = width
  const router = await renderRouter({
    _layout: Root,
    '(app)/_layout': AuthenticatedLayout,
    '(app)/(tabs)/_layout': ProductTabsLayout,
    '(app)/(tabs)/index': () => <Text>home screen</Text>,
    '(app)/(tabs)/accounts': () => <Text>accounts screen</Text>,
    '(app)/(tabs)/budgets': () => <Text>budgets screen</Text>,
    '(app)/goals/index': () => <Text>goals screen</Text>,
    '(app)/(tabs)/portfolio': () => <Text>portfolio screen</Text>,
    '(app)/(tabs)/more': () => <Text>more screen</Text>,
    '(app)/accounts/[accountId]': () => <Text>account detail screen</Text>,
    '(app)/portfolio/[portfolioId]': () => <Text>portfolio detail screen</Text>,
    '(app)/settings/profile': () => <Text>profile screen</Text>,
    '(app)/settings/subscription-status': () => <Text>subscription screen</Text>,
  }, { initialUrl: '/' })
  return { getPathname: router.getPathname }
}

describe('ProductNavigation', () => {
  it('renders exactly five narrow tabs and follows router selection', async () => {
    const router = await renderShell(320)
    const bar = screen.getByTestId('product-bottom-bar')
    expect(within(bar).getAllByRole('tab')).toHaveLength(5)
    expect(screen.queryByTestId('product-rail')).not.toBeOnTheScreen()
    expect(screen.getByRole('tab', { name: 'Home' }).props.accessibilityState).toMatchObject({ selected: true })
    for (const label of ['Home', 'Accounts', 'Budgets', 'Portfolio', 'More']) {
      const target = within(bar).getByRole('tab', { name: label })
      const style = StyleSheet.flatten(target.props.style)
      expect(style.minHeight).toBeGreaterThanOrEqual(64)
      expect(style.minWidth).toBeGreaterThanOrEqual(44)
      const text = within(target).getByText(label)
      expect(text.props.allowFontScaling).not.toBe(false)
      expect(text.props.numberOfLines).toBe(1)
      expect(text.props.adjustsFontSizeToFit).toBe(true)
      expect(text.props.minimumFontScale).toBeGreaterThanOrEqual(0.6)
      expect(text.props.minimumFontScale).toBeLessThan(1)
      expect(StyleSheet.flatten(text.props.style)).toMatchObject({ alignSelf: 'stretch', textAlign: 'center' })
    }
    await fireEvent.press(screen.getByRole('tab', { name: 'Accounts' }))
    expect(router.getPathname()).toBe('/accounts')
    expect(screen.getByRole('tab', { name: 'Accounts' }).props.accessibilityState).toMatchObject({ selected: true })
    await fireEvent.press(screen.getByRole('tab', { name: 'Budgets' }))
    expect(router.getPathname()).toBe('/budgets')
    expect(screen.getByRole('tab', { name: 'Budgets' }).props.accessibilityState).toMatchObject({ selected: true })
    await fireEvent.press(screen.getByRole('tab', { name: 'Portfolio' }))
    expect(router.getPathname()).toBe('/portfolio')
    expect(screen.getByRole('tab', { name: 'Portfolio' }).props.accessibilityState).toMatchObject({ selected: true })
    await fireEvent.press(screen.getByRole('tab', { name: 'More' }))
    expect(router.getPathname()).toBe('/more')
    expect(screen.getByRole('tab', { name: 'More' }).props.accessibilityState).toMatchObject({ selected: true })
  })

  it('renders one scrollable wide rail with five 44dp targets', async () => {
    await renderShell(1024)
    const rail = screen.getByTestId('product-rail')
    expect(screen.queryByTestId('product-bottom-bar')).not.toBeOnTheScreen()
    expect(within(rail).getAllByRole('tab')).toHaveLength(5)
    expect(StyleSheet.flatten(rail.props.contentContainerStyle).flexGrow).toBe(1)
    for (const label of ['Home', 'Accounts', 'Budgets', 'Portfolio', 'More']) {
      const target = within(rail).getByRole('tab', { name: label })
      const style = StyleSheet.flatten(target.props.style)
      expect(style.minHeight).toBeGreaterThanOrEqual(44)
      expect(style.minWidth).toBeGreaterThanOrEqual(44)
      const text = within(target).getByText(label)
      expect(text.props.allowFontScaling).not.toBe(false)
      expect(text.props.numberOfLines).toBeUndefined()
      expect(text.props.adjustsFontSizeToFit).toBeUndefined()
    }
  })

  it.each(
    Object.entries(foundationResources).flatMap(([locale, { translation }]) => {
      const labels = [
        translation.navigation.home,
        translation.navigation.accounts,
        translation.navigation.budgets,
        translation.navigation.portfolio,
        translation.navigation.more,
      ]
      return [
        [locale, 360, labels] as const,
        [locale, 375, labels] as const,
      ]
    }),
  )('keeps all five %s bottom tab labels single-line and auto-fitting at %idp', async (locale, width, expectedLabels) => {
    await renderShell(width, locale)
    const bar = screen.getByTestId('product-bottom-bar')
    expect(within(bar).getAllByRole('tab')).toHaveLength(5)
    for (const label of expectedLabels) {
      const target = within(bar).getByRole('tab', { name: label })
      const text = within(target).getByText(label)
      expect(text.props.allowFontScaling).not.toBe(false)
      expect(text.props.numberOfLines).toBe(1)
      expect(text.props.adjustsFontSizeToFit).toBe(true)
      expect(text.props.minimumFontScale).toBeGreaterThanOrEqual(0.6)
      expect(text.props.minimumFontScale).toBeLessThan(1)
      expect(StyleSheet.flatten(text.props.style)).toMatchObject({ alignSelf: 'stretch', textAlign: 'center' })
    }
  })

  it.each([
    ['de', 1.353, 360, 3], ['de', 2.143, 360, 3], ['en', 2.143, 360, 3], ['es', 1, 360, 3],
    // Just too wide here: Android draws whole pixels of type, and rounded a slightly smaller size back up.
    ['de', 1.353, 390, 443 / 160],
  ])('gives the five %s labels one size, the one its longest fits in, at text size %d on %d points', async (locale, fontScale, width, scale) => {
    Object.assign(mockWindow, { fontScale, scale })
    GlobalFonts.registerFromPath(path.resolve(__dirname, '../../../assets/fonts/Geist-Variable.ttf'), 'GeistTabMeasure')
    const ctx = createCanvas(400, 100).getContext('2d')
    const widthOf = (label: string, fontSize: number) => {
      ctx.font = `500 ${Math.ceil(fontSize * fontScale * scale) / scale}px GeistTabMeasure`
      return ctx.measureText(label).width
    }
    await renderShell(width, locale)
    const { navigation } = foundationResources[locale as keyof typeof foundationResources].translation
    const labels = [navigation.home, navigation.accounts, navigation.budgets, navigation.portfolio, navigation.more]
    const bar = screen.getByTestId('product-bottom-bar')
    await fireEvent(bar, 'layout', { nativeEvent: { layout: { width } } })
    const measure = within(screen.getByTestId('product-bottom-measure', { includeHiddenElements: true }))
    for (const label of labels) {
      await fireEvent(measure.getByText(label, { includeHiddenElements: true }), 'layout', { nativeEvent: { layout: { width: widthOf(label, 12) } } })
    }
    const shown = labels.map((label) => within(within(bar).getByRole('tab', { name: label })).getByText(label))
    expect(shown.map((text) => text.props.adjustsFontSizeToFit)).toEqual(labels.map(() => false))
    const sizes = shown.map((text) => Number(StyleSheet.flatten(text.props.style).fontSize))
    expect(new Set(sizes).size).toBe(1)
    const widest = Math.max(...labels.map((label) => widthOf(label, sizes[0]!)))
    const room = width / 5 - 4
    expect(widest).toBeLessThanOrEqual(room)
    expect(widest).toBeGreaterThan(room - 4)
    Object.assign(mockWindow, { fontScale: 1, scale: 3 })
  })

  it('fits every supported locale tab label on one line within 320pt, 360dp Android, and 375pt iPhone cells using Geist metrics', async () => {
    const geistFamily = 'GeistTabMeasure'
    GlobalFonts.registerFromPath(path.resolve(__dirname, '../../../assets/fonts/Geist-Variable.ttf'), geistFamily)
    const ctx = createCanvas(400, 100).getContext('2d')

    await renderShell(360, 'es')
    const bar = screen.getByTestId('product-bottom-bar')
    const sampleTarget = within(bar).getByRole('tab', { name: 'Presupuestos' })
    const sampleText = within(sampleTarget).getByText('Presupuestos')
    const targetStyle = StyleSheet.flatten(sampleTarget.props.style)
    const textStyle = StyleSheet.flatten(sampleText.props.style)

    const paddingHorizontal = Number(targetStyle.paddingHorizontal ?? 0)
    const baseFontSize = Number(textStyle.fontSize)
    const minFontScale = Number(sampleText.props.minimumFontScale)

    for (const screenWidth of [320, 360, 375]) {
      const availableCellWidth = screenWidth / 5 - paddingHorizontal * 2
      for (const [locale, { translation }] of Object.entries(foundationResources)) {
        const labels = [
          translation.navigation.home,
          translation.navigation.accounts,
          translation.navigation.budgets,
          translation.navigation.portfolio,
          translation.navigation.more,
        ]
        for (const label of labels) {
          for (const weight of [400, 500]) {
            ctx.font = `${weight} ${baseFontSize * minFontScale}px ${geistFamily}`
            const minScaledWidth = ctx.measureText(label).width
            expect({
              locale,
              screenWidth,
              label,
              weight,
              fitsAtMinScale: minScaledWidth <= availableCellWidth,
            }).toEqual({
              locale,
              screenWidth,
              label,
              weight,
              fitsAtMinScale: true,
            })
          }
        }
      }
    }
  })

  it('keeps Accounts selected when drilling in and lets the user return through the tab', async () => {
    const rendered = await renderShell(390)
    await act(() => router.navigate('/accounts/42'))
    expect(rendered.getPathname()).toBe('/accounts/42')
    expect(screen.getByText('account detail screen')).toBeOnTheScreen()
    const bar = screen.getByTestId('product-bottom-bar')
    expect(within(bar).getAllByRole('tab')).toHaveLength(5)
    const accounts = within(bar).getByRole('tab', { name: 'Accounts', selected: true })
    await fireEvent.press(accounts)
    expect(rendered.getPathname()).toBe('/accounts')
  })

  it('keeps the active portfolio destination on a detail screen', async () => {
    const rendered = await renderShell(320)
    await act(() => router.navigate('/portfolio/42'))
    expect(rendered.getPathname()).toBe('/portfolio/42')
    expect(screen.getByText('portfolio detail screen')).toBeOnTheScreen()
    expect(screen.getByRole('tab', { name: 'Portfolio', selected: true })).toBeOnTheScreen()
    await fireEvent.press(screen.getByRole('tab', { name: 'Budgets' }))
    expect(rendered.getPathname()).toBe('/budgets')
  })

  it.each([
    ['/settings/profile', 'profile screen'],
    ['/settings/subscription-status', 'subscription screen'],
  ])('keeps More selected on %s', async (path, text) => {
    await renderShell(390)
    await act(() => router.navigate(path as never))
    expect(screen.getByText(text)).toBeOnTheScreen()
    expect(screen.getByRole('tab', { name: 'More', selected: true })).toBeOnTheScreen()
  })

  it.each([390, 768, 1023, 1024, 1376])('uses the same navigation on the root and a detail at %ipt', async (width) => {
    await renderShell(width)
    const testID = width < 1024 ? 'product-bottom-bar' : 'product-rail'
    expect(screen.getByTestId(testID)).toBeOnTheScreen()
    await act(() => router.navigate('/accounts/42'))
    const bar = within(screen.getByTestId(testID))
    expect(bar.getByRole('tab', { name: 'Accounts', selected: true })).toBeOnTheScreen()
    expect(bar.getAllByRole('tab')).toHaveLength(5)
  })
})
