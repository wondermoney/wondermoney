import { render, waitFor } from '@testing-library/react-native'
import { Platform, StyleSheet } from 'react-native'

import { CategoryIcon } from './category-icon'
import { MATERIAL_GLYPHS } from './material-glyphs'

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

  it('keeps category artwork inside its box at every system font size', async () => {
    const view = await render(<CategoryIcon color="#111111" icon="utensils" size={16} />)
    const glyph = await waitFor(() => {
      const text = find(view.toJSON() as Node, 'Text')
      expect(text).not.toBeNull()
      return text!
    })
    expect(glyph.children).toEqual([String.fromCharCode(MATERIAL_GLYPHS.restaurant)])
    expect(glyph.props.allowFontScaling).toBe(false)
    expect(StyleSheet.flatten(glyph.props.style as object)).toMatchObject({ fontSize: 16, lineHeight: 16 })
    expect(StyleSheet.flatten((view.toJSON() as Node).props.style as object)).toMatchObject({ width: 16, height: 16 })
  })
})
