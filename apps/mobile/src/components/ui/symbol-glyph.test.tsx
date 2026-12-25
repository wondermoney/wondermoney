import { render, waitFor } from '@testing-library/react-native'
import type { ReactElement } from 'react'
import { Platform, StyleSheet } from 'react-native'

import { CategoryIcon } from './category-icon'
import { Icon } from './icon'
import { MATERIAL_GLYPHS, type MaterialGlyph } from './material-glyphs'

/** What the test renderer hands back, as far as these tests read it. */
type Node = { type: string; props: Record<string, unknown>; children: (Node | string)[] | null }

function find(node: Node | string | null, type: string): Node | null {
  if (!node || typeof node === 'string') return null
  if (node.type === type) return node
  for (const child of node.children ?? []) {
    const found = find(child, type)
    if (found) return found
  }
  return null
}

describe('icons on Android', () => {
  beforeEach(() => { jest.replaceProperty(Platform, 'OS', 'android') })
  afterEach(() => { jest.restoreAllMocks() })

  it.each<[string, MaterialGlyph, ReactElement]>([
    ['Icon', 'delete', <Icon key="i" color="#111111" name="trash" size={16} />],
    ['CategoryIcon', 'restaurant', <CategoryIcon key="c" color="#111111" icon="utensils" size={16} />],
  ])('%s keeps its glyph inside its box at every system font size', async (_name, symbol, icon) => {
    const view = await render(icon)
    const glyph = await waitFor(() => {
      const text = find(view.toJSON() as Node, 'Text')
      expect(text).not.toBeNull()
      return text!
    })
    expect(glyph.children).toEqual([String.fromCharCode(MATERIAL_GLYPHS[symbol])])
    expect(glyph.props.allowFontScaling).toBe(false)
    expect(StyleSheet.flatten(glyph.props.style as object)).toMatchObject({ fontSize: 16, lineHeight: 16 })
    expect(StyleSheet.flatten((view.toJSON() as Node).props.style as object)).toMatchObject({ width: 16, height: 16 })
  })
})
