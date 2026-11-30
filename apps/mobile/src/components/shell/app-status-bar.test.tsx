import { renderHook, waitFor } from '@testing-library/react-native'
import type { ReactNode } from 'react'

import { SessionPreferencesProvider, type ThemePreference } from '@/components/providers/session-preferences-provider'
import type { PreferenceStorage } from '@/features/preferences/preference-storage'

import { statusBarStyleFor, useStatusBarStyle } from './app-status-bar'

function storageWith(theme: ThemePreference | null): PreferenceStorage {
  return {
    load: async () => ({ theme, language: null, privacyMode: null }),
    saveTheme: async () => undefined,
    saveLanguage: async () => undefined,
    savePrivacyMode: async () => undefined,
  }
}

/** The style the root layout gives the status bar, for a device scheme and a stored Appearance choice. */
async function renderStatusBarStyle(deviceTheme: 'light' | 'dark', stored: ThemePreference | null) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SessionPreferencesProvider
      appearance={{ setColorScheme: () => undefined }}
      deviceLocale="en"
      deviceTheme={deviceTheme}
      storage={storageWith(stored)}
    >
      {children}
    </SessionPreferencesProvider>
  )
  return (await renderHook(() => useStatusBarStyle(), { wrapper })).result
}

describe('statusBarStyleFor', () => {
  it('uses dark icons on the light theme and light icons on the dark theme', () => {
    expect(statusBarStyleFor('light')).toBe('dark-content')
    expect(statusBarStyleFor('dark')).toBe('light-content')
  })
})

describe('useStatusBarStyle', () => {
  it('uses dark icons on a light device with no stored choice', async () => {
    const result = await renderStatusBarStyle('light', null)
    await waitFor(() => expect(result.current).toBe('dark-content'))
  })

  it('uses light icons on a dark device in the system setting', async () => {
    const result = await renderStatusBarStyle('dark', 'system')
    await waitFor(() => expect(result.current).toBe('light-content'))
  })

  // Issue #875: Android's default is white icons, invisible on the light background.
  it('keeps dark icons when the app is set to light on a dark device', async () => {
    const result = await renderStatusBarStyle('dark', 'light')
    await waitFor(() => expect(result.current).toBe('dark-content'))
  })

  it('uses light icons when the app is set to dark on a light device', async () => {
    const result = await renderStatusBarStyle('light', 'dark')
    await waitFor(() => expect(result.current).toBe('light-content'))
  })
})
