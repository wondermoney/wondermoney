import { createContext, useCallback, useRef, type RefObject } from 'react'
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, ScrollViewInstance, ViewInstance } from 'react-native'

import { themeTokens } from '@/theme/tokens'

type ScrollOptions = Readonly<{
  animated?: boolean
  /** For something taller than the view itself: show its top rather than its end. */
  keepTop?: boolean
}>

/** Scrolls until `view` is in view with some room to spare. When it already is, nothing moves. */
type ScrollIntoView = (view: Pick<ViewInstance, 'measureLayout'> | null | undefined, options?: ScrollOptions) => void

/** The nearest `FormScrollView` or `Sheet`, for a part of it that grows, such as a date row's calendar. */
export const ScrollIntoViewContext = createContext<ScrollIntoView | null>(null)

/** Follows a scroll view (`onScroll`, `onLayout`) and scrolls something inside it into view. */
export function useScrollIntoView(ref: RefObject<ScrollViewInstance | null>) {
  const offset = useRef(0)
  const viewport = useRef(0)
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = event.nativeEvent.contentOffset.y
  }
  const onLayout = (event: LayoutChangeEvent) => {
    viewport.current = event.nativeEvent.layout.height
  }
  const scrollIntoView = useCallback<ScrollIntoView>((view, { animated = true, keepTop = false } = {}) => {
    const content = ref.current?.getInnerViewRef()
    if (!view || !content) return
    // Fails, and nothing scrolls, when the view isn't in this scroll view.
    view.measureLayout(content, (_x, y, _width, height) => {
      const margin = themeTokens.spacing[4]
      const top = Math.max(0, y - margin)
      const end = y + height + margin - viewport.current
      if (end > offset.current) ref.current?.scrollTo({ y: keepTop ? Math.min(end, top) : end, animated })
      else if (top < offset.current) ref.current?.scrollTo({ y: top, animated })
    }, () => {})
  }, [ref])
  return { onScroll, onLayout, scrollIntoView, viewport }
}
