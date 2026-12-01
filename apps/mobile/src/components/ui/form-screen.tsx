import { useState, type ReactNode } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { KeyboardStickyView } from 'react-native-keyboard-controller'

import { FormBar } from '@/components/ui/form-bar'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { SafeAreaView, useBottomInset } from '@/components/ui/screen-safe-area'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

/** A close-only header, scrolling fields and reachable actions above the keyboard. */
export function FormScreen({ title, closeLabel, onClose, closeDisabled, header, footer, children, contentContainerStyle, testID }: {
  title: string
  closeLabel: string
  onClose: () => void
  closeDisabled?: boolean
  header?: ReactNode
  footer?: ReactNode
  children: ReactNode
  contentContainerStyle?: StyleProp<ViewStyle>
  testID: string
}) {
  const palette = usePalette()
  const bottomInset = useBottomInset()
  const [footerHeight, setFooterHeight] = useState(0)
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]} testID={testID}>
      <FormBar title={title} closeLabel={closeLabel} onClose={onClose} closeDisabled={closeDisabled} />
      {header}
      <FormScrollView
        style={styles.scroll}
        contentContainerStyle={contentContainerStyle}
        bottomOffset={footerHeight + themeTokens.spacing[6]}
        testID={`${testID}-content`}
      >
        {children}
      </FormScrollView>
      {footer ? (
        <KeyboardStickyView offset={{ opened: bottomInset }}>
          <View
            onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}
            style={[styles.footer, { backgroundColor: palette.background, borderTopColor: palette.border }]}
            testID={`${testID}-footer`}
          >
            <View style={styles.actions}>{footer}</View>
          </View>
        </KeyboardStickyView>
      ) : null}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { flex: 1 },
  footer: { paddingHorizontal: themeTokens.layout.screenPadding, paddingVertical: themeTokens.spacing[3], borderTopWidth: StyleSheet.hairlineWidth },
  actions: { width: '100%', maxWidth: 720, alignSelf: 'center', gap: themeTokens.spacing[2] },
})
