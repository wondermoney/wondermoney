import { isLoaded, loadAsync } from 'expo-font'
import { SymbolView, type SymbolWeight } from 'expo-symbols'
import materialRegular from 'expo-symbols/androidWeights/regular'
import { useEffect, useState } from 'react'
import { Platform, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import type { SFSymbol } from 'sf-symbols-typescript'

import { MATERIAL_GLYPHS, type MaterialGlyph } from '@/components/ui/material-glyphs'

type SymbolGlyphProps = {
  ios: SFSymbol
  android: MaterialGlyph
  size: number
  color: string
  /** iOS only. */
  weight?: SymbolWeight
  style?: StyleProp<ViewStyle>
}

/**
 * One system glyph at a fixed size: an SF Symbol on iOS, a Material Symbol on
 * Android. The app's `Icon` and `CategoryIcon` draw through it.
 *
 * On Android `expo-symbols` draws the glyph as a character of an icon font, in
 * a box of `size`, and lets the system font size enlarge the character but not
 * the box, so every icon was cut off from about 1.3. It has no prop to stop
 * that, hence this drawing of the same font. An icon keeps its size at every
 * font setting, as SF Symbols do on iOS; the text beside it is what grows.
 */
export function SymbolGlyph({ ios, android, size, color, weight = 'regular', style }: SymbolGlyphProps) {
  if (Platform.OS === 'ios') {
    return (
      <SymbolView
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        name={ios}
        size={size}
        style={style}
        tintColor={color}
        weight={weight}
      />
    )
  }
  return <MaterialSymbol color={color} name={android} size={size} style={style} />
}

function MaterialSymbol({ name, size, color, style }: { name: MaterialGlyph; size: number; color: string; style?: StyleProp<ViewStyle> }) {
  const [loaded, setLoaded] = useState(() => isLoaded(materialRegular.name))
  useEffect(() => {
    if (loaded) return
    let mounted = true
    // Without the font the box stays empty, as in expo-symbols: the control's label still names it.
    loadAsync({ [materialRegular.name]: materialRegular.font }).then(() => { if (mounted) setLoaded(true) }, () => {})
    return () => { mounted = false }
  }, [loaded])
  return (
    <View accessible={false} collapsable={false} importantForAccessibility="no-hide-descendants" style={[{ width: size, height: size }, style]}>
      {loaded ? (
        <Text allowFontScaling={false} aria-hidden style={{ fontFamily: materialRegular.name, color, fontSize: size, lineHeight: size }}>
          {String.fromCharCode(MATERIAL_GLYPHS[name])}
        </Text>
      ) : null}
    </View>
  )
}
