import type { SymbolWeight } from 'expo-symbols'
import { Platform, View } from 'react-native'
import type { SFSymbol } from 'sf-symbols-typescript'

import type { MaterialGlyph } from '@/components/ui/material-glyphs'
import { SymbolGlyph } from '@/components/ui/symbol-glyph'
import { themeTokens } from '@/theme/tokens'

/**
 * Web's lucide glyphs, by their lucide name, mapped to the closest SF Symbol
 * (iOS) and Material Symbol (Android). Outline glyphs, because lucide is a
 * line set; the bottom bar shows "current" with weight, not with a filled
 * glyph, exactly as web does with `strokeWidth`.
 */
const ICONS = {
  home: { ios: 'house', android: 'home' },
  landmark: { ios: 'building.columns', android: 'account_balance' },
  'pie-chart': { ios: 'chart.pie', android: 'pie_chart' },
  briefcase: { ios: 'briefcase', android: 'work' },
  'layout-grid': { ios: 'square.grid.2x2', android: 'grid_view' },
  plus: { ios: 'plus', android: 'add' },
  'chevron-down': { ios: 'chevron.down', android: 'keyboard_arrow_down' },
  'chevron-right': { ios: 'chevron.right', android: 'chevron_right' },
  'chevron-left': { ios: 'chevron.left', android: 'chevron_left' },
  'arrow-left': { ios: 'arrow.left', android: 'arrow_back' },
  'arrow-right': { ios: 'arrow.right', android: 'arrow_forward' },
  'arrow-down-left': { ios: 'arrow.down.left', android: 'south_west' },
  'arrow-up-right': { ios: 'arrow.up.right', android: 'north_east' },
  'trending-up': { ios: 'arrow.up.right', android: 'trending_up' },
  'trending-down': { ios: 'arrow.down.right', android: 'trending_down' },
  'circle-help': { ios: 'questionmark.circle', android: 'help' },
  'more-horizontal': { ios: 'ellipsis', android: 'more_horiz' },
  // The overflow menu on a title row: each platform's own glyph, the
  // horizontal ellipsis on iOS (its convention) and Material's vertical one.
  'more-vertical': { ios: 'ellipsis', android: 'more_vert' },
  'piggy-bank': { ios: 'banknote', android: 'savings' },
  settings: { ios: 'gearshape', android: 'settings' },
  'log-out': { ios: 'rectangle.portrait.and.arrow.right', android: 'logout' },
  moon: { ios: 'moon', android: 'dark_mode' },
  sun: { ios: 'sun.max', android: 'light_mode' },
  palette: { ios: 'paintpalette', android: 'palette' },
  lightbulb: { ios: 'lightbulb', android: 'lightbulb' },
  calendar: { ios: 'calendar', android: 'calendar_today' },
  // iOS has no funnel symbol (line.3.horizontal.decrease is three lines), so
  // iOS draws lucide's Filter itself: see FUNNEL below.
  filter: { ios: 'line.3.horizontal.decrease', android: 'filter_alt' },
  'refresh-cw': { ios: 'arrow.triangle.2.circlepath', android: 'sync' },
  link: { ios: 'link', android: 'link' },
  pencil: { ios: 'pencil', android: 'edit' },
  trash: { ios: 'trash', android: 'delete' },
  archive: { ios: 'archivebox', android: 'archive' },
  search: { ios: 'magnifyingglass', android: 'search' },
  // The example data's mark (web's FlaskConical). SF's own flask needs iOS 17, and the app runs on 16.
  flask: { ios: 'testtube.2', android: 'science' },
  x: { ios: 'xmark', android: 'close' },
  check: { ios: 'checkmark', android: 'check' },
  target: { ios: 'target', android: 'target' },
  repeat: { ios: 'repeat', android: 'repeat' },
  'receipt-text': { ios: 'receipt', android: 'receipt_long' },
  'bar-chart': { ios: 'chart.bar.xaxis', android: 'bar_chart' },
  'candlestick-chart': { ios: 'chart.bar.xaxis', android: 'candlestick_chart' },
  upload: { ios: 'square.and.arrow.up', android: 'upload' },
  camera: { ios: 'camera', android: 'photo_camera' },
  paperclip: { ios: 'paperclip', android: 'attach_file' },
  'external-link': { ios: 'arrow.up.right.square', android: 'open_in_new' },
  star: { ios: 'star', android: 'star' },
  'star-filled': { ios: 'star.fill', android: 'star' },
  lock: { ios: 'lock', android: 'lock' },
  download: { ios: 'arrow.down.to.line', android: 'download' },
  'file-down': { ios: 'arrow.down.doc', android: 'file_download' },
  'rotate-ccw': { ios: 'arrow.counterclockwise', android: 'restart_alt' },
  'arrow-left-right': { ios: 'arrow.left.arrow.right', android: 'swap_horiz' },
  // A transaction's amount shared over several categories (web's lucide `Split`).
  split: { ios: 'arrow.triangle.branch', android: 'call_split' },
  'alert-circle': { ios: 'exclamationmark.circle', android: 'error' },
  'alert-triangle': { ios: 'exclamationmark.triangle', android: 'warning' },
  'chevron-up': { ios: 'chevron.up', android: 'keyboard_arrow_up' },
  minus: { ios: 'minus', android: 'remove' },
  'check-circle': { ios: 'checkmark.circle', android: 'check_circle' },
  // More list, settings and onboarding (web BottomNavMoreSheet, FirstRunGoalSelector, FirstRunWelcomeStep).
  'calendar-clock': { ios: 'calendar.badge.clock', android: 'event_repeat' },
  'hand-coins': { ios: 'dollarsign.circle', android: 'payments' },
  'book-open': { ios: 'book', android: 'menu_book' },
  'message-square': { ios: 'bubble.left', android: 'chat_bubble' },
  'file-text': { ios: 'doc.text', android: 'description' },
  shield: { ios: 'shield', android: 'shield' },
  mail: { ios: 'envelope', android: 'mail' },
  layers: { ios: 'square.3.layers.3d', android: 'layers' },
  'sliders-horizontal': { ios: 'slider.horizontal.3', android: 'tune' },
  'shield-check': { ios: 'checkmark.shield', android: 'verified_user' },
  'wallet-cards': { ios: 'wallet.pass', android: 'wallet' },
  'line-chart': { ios: 'chart.xyaxis.line', android: 'show_chart' },
  'circle-dollar-sign': { ios: 'dollarsign.circle', android: 'paid' },
  compass: { ios: 'safari', android: 'explore' },
  // EntityMark glyphs: cash positions, uncategorised rows, account types.
  coins: { ios: 'centsign.circle', android: 'toll' },
  tag: { ios: 'tag', android: 'sell' },
  'credit-card': { ios: 'creditcard', android: 'credit_card' },
  info: { ios: 'info.circle', android: 'info' },
  // Manually valued assets: a vehicle and a valuable (a home is `home`).
  car: { ios: 'car', android: 'directions_car' },
  gem: { ios: 'diamond', android: 'diamond' },
  // Privacy mode: amounts shown / hidden.
  eye: { ios: 'eye', android: 'visibility' },
  'eye-off': { ios: 'eye.slash', android: 'visibility_off' },
  users: { ios: 'person.2', android: 'group' },
  'user-round': { ios: 'person', android: 'person' },
  'graduation-cap': { ios: 'graduationcap', android: 'school' },
  // The signed-out intro and the self-hosting screen (#799).
  'qr-code': { ios: 'qrcode', android: 'qr_code' },
  code: { ios: 'chevron.left.forwardslash.chevron.right', android: 'code' },
  // Copy, share and paste a value (the Enable Banking key setup).
  copy: { ios: 'doc.on.doc', android: 'content_copy' },
  share: { ios: 'square.and.arrow.up', android: 'share' },
  laptop: { ios: 'laptopcomputer', android: 'laptop' },
  'clipboard-paste': { ios: 'doc.on.clipboard', android: 'content_paste' },
} as const satisfies Record<string, { ios: SFSymbol; android: MaterialGlyph }>

export type IconName = keyof typeof ICONS

export type IconProps = {
  /** A lucide name from web's source (`TrendingUp` → `trending-up`). */
  name: IconName
  /** Defaults to 16 (lucide `size-4`). Use `themeTokens.size.icon` (20) for `size-5`. */
  size?: number
  /** A palette value. Required: an icon has no colour of its own. */
  color: string
  /** `semibold` for a current/active glyph (web `strokeWidth={2}`); iOS only. */
  weight?: SymbolWeight
}

/**
 * One icon, decorative by default (`accessible={false}`): the control around
 * it carries the label, as web's `aria-hidden` icons do.
 */
export function Icon({ name, size = themeTokens.size.iconSmall, color, weight = 'regular' }: IconProps) {
  if (name === 'filter' && Platform.OS === 'ios') return <Funnel color={color} size={size} weight={weight} />
  return <SymbolGlyph {...ICONS[name]} color={color} size={size} weight={weight} />
}

/**
 * lucide `Filter` (a funnel) on its 24-unit grid: the polygon
 * 22,3 2,3 10,12.46 10,19 14,21 14,12.46, one segment per edge.
 */
const FUNNEL: readonly (readonly [number, number, number, number])[] = [
  [2, 3, 22, 3],
  [2, 3, 10, 12.46],
  [22, 3, 14, 12.46],
  [10, 12.46, 10, 19],
  [14, 12.46, 14, 21],
  [10, 19, 14, 21],
]

/** Strokes drawn as rounded bars, at lucide's stroke 2 (heavier for semibold and up). */
function Funnel({ size, color, weight }: { size: number; color: string; weight: SymbolWeight }) {
  const scale = size / 24
  const heavy = weight === 'semibold' || weight === 'bold' || weight === 'heavy' || weight === 'black'
  const stroke = (heavy ? 2.25 : 1.75) * scale
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
      {FUNNEL.map(([x1, y1, x2, y2]) => {
        const dx = (x2 - x1) * scale
        const dy = (y2 - y1) * scale
        const length = Math.hypot(dx, dy) + stroke
        return (
          <View
            key={`${x1},${y1},${x2},${y2}`}
            style={{
              position: 'absolute',
              left: ((x1 + x2) / 2) * scale - length / 2,
              top: ((y1 + y2) / 2) * scale - stroke / 2,
              width: length,
              height: stroke,
              borderRadius: stroke / 2,
              backgroundColor: color,
              transform: [{ rotate: `${Math.atan2(dy, dx)}rad` }],
            }}
          />
        )
      })}
    </View>
  )
}
