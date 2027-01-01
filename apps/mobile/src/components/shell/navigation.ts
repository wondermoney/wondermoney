import type { RoutePath } from 'expo-router'

/**
 * The product sections that have sibling pages, as web's
 * `components/layout/navigation.ts` lists them, mapped onto the mobile routes.
 * Inside one of these, the top bar shows its pages as an underlined tab row.
 *
 * `tabRoot` marks a page that lives in the `(tabs)` group, so going back to it
 * is a dismiss rather than a push.
 */
export type ShellSectionPage = {
  id: string
  labelKey: string
  href: RoutePath
  tabRoot?: boolean
  nestedPath?: RegExp
}

export type ShellSection = {
  id: string
  labelKey: string
  href: RoutePath
  pages: ShellSectionPage[]
}

/** Web's `requires: 'marketData'` destination: left out on a server without market data. */
export const MARKETS_HREF = '/markets'

export const SHELL_SECTIONS: ShellSection[] = [
  {
    id: 'accounts',
    labelKey: 'navigation.accounts',
    href: '/accounts',
    pages: [
      { id: 'accounts.overview', labelKey: 'navigation.overview', href: '/accounts', tabRoot: true },
      { id: 'accounts.transactions', labelKey: 'navigation.transactions', href: '/accounts/transactions', nestedPath: /^\/accounts\/[1-9]\d*\/transactions(?:\/|$)/ },
      { id: 'accounts.recurring', labelKey: 'navigation.billsSubscriptions', href: '/accounts/recurring' },
    ],
  },
  {
    id: 'portfolio',
    labelKey: 'navigation.portfolio',
    href: '/portfolio',
    pages: [
      { id: 'portfolio.overview', labelKey: 'navigation.overview', href: '/portfolio', tabRoot: true },
      { id: 'portfolio.transactions', labelKey: 'navigation.transactions', href: '/portfolio/activity', nestedPath: /^\/portfolio\/[1-9]\d*\/activity(?:\/|$)/ },
    ],
  },
  {
    id: 'financial-markets',
    labelKey: 'navigation.financialMarkets',
    href: MARKETS_HREF,
    pages: [
      { id: 'financial-markets.explorer', labelKey: 'navigation.explorer', href: MARKETS_HREF },
      { id: 'financial-markets.watchlist', labelKey: 'navigation.watchlist', href: '/markets/watchlist' },
    ],
  },
]

/** A destination is current on its own path and everything under it; Home only on `/`. */
export function isWithin(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/'
  return pathname === href || pathname.startsWith(`${href}/`)
}

/** The section whose tab row belongs on this path, if any. */
export function currentSection(pathname: string, sections = SHELL_SECTIONS): ShellSection | undefined {
  return sections.find((section) => isWithin(pathname, section.href))
}

/** The one current page in a section: the longest matching href wins. */
export function currentPage(section: ShellSection, pathname: string): ShellSectionPage | undefined {
  return [...section.pages]
    .filter((page) => isWithin(pathname, page.href) || page.nestedPath?.test(pathname))
    .sort((a, b) => b.href.length - a.href.length)[0]
}

/**
 * Flow routes — create, edit, import, scan, connect — are single-decision
 * screens with their own back control and no product chrome, like web's
 * `(no-layout)` routes. Everything else under `(app)` gets the top bar.
 */
const FLOW_SEGMENT = /\/(create|edit|import|scan|connect|add|transaction-create)(\/|$)/
/**
 * Flows whose last segment is a noun rather than a verb: a budget's linked
 * accounts or income, a portfolio's settings, asset valuation, wallet and household invitations.
 */
const FLOW_ROUTES = [
  /^\/budgets\/[^/]+\/accounts\/?$/,
  /^\/budgets\/[^/]+\/income\/?$/,
  /^\/portfolio\/[^/]+\/settings\/?$/,
  /^\/assets\/[^/]+\/value\/?$/,
  /^\/assets\/crypto-wallet\/?$/,
  /^\/settings\/household\/join\/?$/,
  // The chat needs the whole height above the keyboard.
  /^\/more\/assistant\/?$/,
]

export function showsTopBar(pathname: string): boolean {
  if (pathname.startsWith('/onboarding')) return false
  if (FLOW_ROUTES.some((route) => route.test(pathname))) return false
  return !FLOW_SEGMENT.test(pathname)
}

export const PRIMARY_DESTINATIONS = [
  { id: 'home', href: '/', icon: 'home' },
  { id: 'accounts', href: '/accounts', icon: 'landmark' },
  { id: 'budgets', href: '/budgets', icon: 'pie-chart' },
  { id: 'portfolio', href: '/portfolio', icon: 'briefcase' },
  { id: 'more', href: '/more', icon: 'layout-grid' },
] as const

/** Keep the parent selected on details, including deep links with no tab history. */
export function activeDestination(pathname: string) {
  if (isWithin(pathname, '/home') || isWithin(pathname, '/net-worth')) return 'home'
  return PRIMARY_DESTINATIONS.find(({ href }) => isWithin(pathname, href))?.id ?? 'more'
}
