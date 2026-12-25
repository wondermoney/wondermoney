import { MATERIAL_GLYPHS } from './material-glyphs'

describe('MATERIAL_GLYPHS', () => {
  it('has the code points of the font expo-symbols ships', () => {
    const packaged: Record<string, number> = jest.requireActual('../../../../../node_modules/expo-symbols/src/android/symbols.json')
    const ours = Object.keys(MATERIAL_GLYPHS)
    expect(MATERIAL_GLYPHS).toEqual(Object.fromEntries(ours.map((name) => [name, packaged[name]])))
  })
})
