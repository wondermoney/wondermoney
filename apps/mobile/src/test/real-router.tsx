import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type Href, Stack, router } from 'expo-router'
import { act, renderRouter } from 'expo-router/testing-library'
import type { ComponentType } from 'react'
import { I18nextProvider } from 'react-i18next'
import { BackHandler, Text } from 'react-native'

import { initMobileI18n } from '@/lib/i18n'

/** The address the router shows now. */
export let pathname: () => string = () => '/'

const listeners: (() => boolean | null | undefined)[] = []
jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
  const handler = listener as () => boolean | null | undefined
  listeners.push(handler)
  return { remove: () => { listeners.splice(listeners.indexOf(handler), 1) } }
})

/** A page that only says its name, for where a form leads to. */
export const page = (name: string) => function Elsewhere() { return <Text>{name}</Text> }

/** Opens `url` over Home in the real router, in English. */
export async function openRoute(routes: Readonly<Record<string, ComponentType>>, url: Href) {
  const i18n = await initMobileI18n('en')
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const app = await renderRouter({
    _layout: () => <QueryClientProvider client={client}><I18nextProvider i18n={i18n}><Stack /></I18nextProvider></QueryClientProvider>,
    index: page('Home'),
    ...routes,
  }, { initialUrl: '/' })
  pathname = () => app.getPathname()
  await act(async () => router.push(url))
  return i18n
}

/** What the swipe back on iOS does: the router removes the page. */
export const swipe = () => act(async () => router.back())

/** As on Android, the last listener to take the press ends it; without one the router goes back. */
export const androidBack = () => act(async () => {
  for (const listener of [...listeners].reverse()) if (listener()) return
  router.back()
})
