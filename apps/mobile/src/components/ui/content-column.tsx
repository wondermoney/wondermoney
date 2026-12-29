import { createContext, useContext, type ReactNode } from 'react'
import { useWindowDimensions, type ViewStyle } from 'react-native'

import { themeTokens } from '@/theme/tokens'

const CONTENT_MAX_WIDTH = themeTokens.layout.contentMaxWidth

/**
 * The content column: a screen's content at most `layout.contentMaxWidth`
 * wide, plus the screen padding on each side. Under this width (every phone
 * in portrait) a screen draws edge to edge exactly as it always has; over it
 * (iPad, a wide split-view pane) the column is centred on the page
 * background. DESIGN.md, "Wide screens".
 */
export const COLUMN_MAX_WIDTH = CONTENT_MAX_WIDTH + 2 * themeTokens.layout.screenPadding

/**
 * A screen's page inside its padded scroll content (`contentContainerStyle`
 * carries the screen padding): `page: { ...pageColumn, gap: … }`. The scroll
 * view itself stays full width, so the page scrolls from anywhere on screen
 * and its scroll bar sits at the edge.
 */
export const pageColumn: ViewStyle = { width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' }

/**
 * The same column for a block that carries the screen padding itself: a
 * scroll view's content container, a loading or state block.
 */
export const paddedPageColumn: ViewStyle = { width: '100%', maxWidth: COLUMN_MAX_WIDTH, alignSelf: 'center' }

/** What sits beside the screens in the same window: the tab rail on a wide window. */
const BesideScreensContext = createContext(0)

export function BesideScreensProvider({ width, children }: { width: number; children: ReactNode }) {
  return <BesideScreensContext.Provider value={width}>{children}</BesideScreensContext.Provider>
}

/**
 * A bottom sheet's panel: no wider than the column and centred under the
 * screens it opens over, so beside the tab rail it lines up with the tab's
 * column rather than the window. Unchanged on phones in portrait. A wide tablet reserves space for the rail on both tab and detail screens.
 */
export function useSheetPanelStyle(): ViewStyle {
  const { width } = useWindowDimensions()
  const beside = useContext(BesideScreensContext)
  if (beside === 0) return paddedPageColumn
  // Centring the panel and its left margin together centres the panel in the space right of the rail.
  return { width: Math.min(COLUMN_MAX_WIDTH, width - beside), marginLeft: beside, alignSelf: 'center' }
}
