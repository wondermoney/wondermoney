import { createContext, useContext, type ReactNode } from 'react'
import { SafeAreaView as NativeSafeAreaView, type Edge, type SafeAreaViewProps } from 'react-native-safe-area-context'

const ALL_EDGES: readonly Edge[] = ['top', 'right', 'bottom', 'left']

/** True while the shell's top bar is on screen and owns the top safe area. */
const UnderTopBarContext = createContext(false)
const AboveBottomBarContext = createContext(false)

export function UnderTopBarProvider({ active, bottom = false, children }: { active: boolean; bottom?: boolean; children: ReactNode }) {
  return (
    <UnderTopBarContext.Provider value={active}>
      <AboveBottomBarContext.Provider value={bottom}>{children}</AboveBottomBarContext.Provider>
    </UnderTopBarContext.Provider>
  )
}

/**
 * Drop edges owned by the active top and bottom bars. On a wide screen
 * the rail owns only its own insets. Keep the content's bottom edge then.
 * Flow routes have no shell and retain every requested safe-area inset.
 */
export function SafeAreaView({ edges, ...props }: SafeAreaViewProps) {
  const underTopBar = useContext(UnderTopBarContext)
  const aboveBottomBar = useContext(AboveBottomBarContext)
  const pageEdges = underTopBar ? withoutEdge(edges, 'top') : edges
  return <NativeSafeAreaView {...props} edges={aboveBottomBar ? withoutEdge(pageEdges, 'bottom') : pageEdges} />
}

/**
 * The safe area of a `Modal` that covers the whole screen, or a page sheet, which Android opens
 * full screen. Its React parents may sit under the shell's top bar, but the modal covers that bar,
 * so it keeps clear of the status bar itself.
 */
export function FullScreenSafeAreaView(props: SafeAreaViewProps) {
  return <NativeSafeAreaView {...props} />
}

function withoutEdge(edges: SafeAreaViewProps['edges'], owned: Edge): SafeAreaViewProps['edges'] {
  if (edges === undefined) return ALL_EDGES.filter((edge) => edge !== owned)
  if (Array.isArray(edges)) return (edges as readonly Edge[]).filter((edge) => edge !== owned)
  return { ...(edges as Record<Edge, unknown>), [owned]: 'off' } as SafeAreaViewProps['edges']
}
