import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native'

import { Icon } from '@/components/ui/icon'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

/**
 * The eye at the right edge of a password field. It shows what was typed,
 * then masks it again. The label names the action the tap performs ("Show
 * password" / "Hide password"), the same convention as `PrivacyToggle`. It's
 * 44pt wide with a muted 16pt glyph, so it reads as part of the field rather
 * than as a separate action. `AuthTextInput` and `FormTextRow` draw it on
 * their own whenever they get `secureTextEntry`.
 */
export function PasswordVisibilityToggle({ visible, onToggle, disabled = false, style }: {
  visible: boolean
  onToggle: () => void
  disabled?: boolean
  style?: StyleProp<ViewStyle>
}) {
  const { t } = useTranslation()
  const palette = usePalette()
  const [focused, setFocused] = useState(false)
  return (
    <Pressable
      accessibilityLabel={visible ? t('common.hidePassword') : t('common.showPassword')}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={{ top: 2, bottom: 2 }}
      onBlur={() => setFocused(false)}
      onFocus={() => setFocused(true)}
      onPress={onToggle}
      style={({ pressed }) => [
        styles.target,
        focused && { borderWidth: 2, borderColor: palette.ring },
        pressed && styles.pressed,
        style,
      ]}
      testID="password-visibility-toggle"
    >
      <Icon color={palette.mutedForeground} name={visible ? 'eye-off' : 'eye'} size={themeTokens.size.iconSmall} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  target: {
    width: themeTokens.touchTarget.minimum,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: themeTokens.radius.md,
  },
  pressed: { opacity: 0.6 },
})
