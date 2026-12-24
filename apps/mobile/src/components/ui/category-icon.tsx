import { SymbolView } from 'expo-symbols'
import type { AndroidSymbol } from 'expo-symbols'
import type { StyleProp, ViewStyle } from 'react-native'
import type { SFSymbol } from 'sf-symbols-typescript'

// Each category icon name maps to an SF Symbol (iOS) and a Material Symbol (Android/web) name. Categories can
// carry an icon name the client doesn't recognize (the read schema allows any
// string), and falls back to `folder`.
const CATEGORY_ICON_SYMBOLS: Readonly<Record<string, { ios: SFSymbol; android: AndroidSymbol }>> = {
  house: { ios: 'house.fill', android: 'home' },
  home: { ios: 'house.fill', android: 'home' },
  banknote: { ios: 'banknote.fill', android: 'payments' },
  zap: { ios: 'bolt.fill', android: 'bolt' },
  'cooking-pot': { ios: 'fork.knife', android: 'skillet' },
  navigation: { ios: 'location.north.fill', android: 'navigation' },
  'tree-palm': { ios: 'beach.umbrella.fill', android: 'beach_access' },
  users: { ios: 'person.2.fill', android: 'group' },
  'heart-pulse': { ios: 'waveform.path.ecg', android: 'monitor_heart' },
  shield: { ios: 'shield.fill', android: 'shield' },
  'shield-question': { ios: 'exclamationmark.shield.fill', android: 'gpp_maybe' },
  question: { ios: 'questionmark.circle.fill', android: 'help' },
  car: { ios: 'car.fill', android: 'directions_car' },
  bus: { ios: 'bus.fill', android: 'directions_bus' },
  fuel: { ios: 'fuelpump.fill', android: 'local_gas_station' },
  coffee: { ios: 'cup.and.saucer.fill', android: 'local_cafe' },
  folder: { ios: 'folder.fill', android: 'folder' },
  briefcase: { ios: 'briefcase.fill', android: 'work' },
  building: { ios: 'building.2.fill', android: 'apartment' },
  'credit-card': { ios: 'creditcard.fill', android: 'credit_card' },
  plane: { ios: 'airplane', android: 'flight' },
  gift: { ios: 'gift.fill', android: 'redeem' },
  music: { ios: 'music.note', android: 'music_note' },
  wrench: { ios: 'wrench.fill', android: 'build' },
  water: { ios: 'drop.fill', android: 'water_drop' },
  // The rest of what a category can carry: the seeded subcategories and web's picker. Keep in step
  // with web's `getCategoryIconByIconName`; a name missing here draws a folder on every row.
  'arrow-left': { ios: 'arrow.left', android: 'arrow_back' },
  baby: { ios: 'figure.and.child.holdinghands', android: 'child_care' },
  'badge-dollar-sign': { ios: 'dollarsign.circle.fill', android: 'monetization_on' },
  book: { ios: 'book.closed.fill', android: 'book' },
  box: { ios: 'shippingbox.fill', android: 'package_2' },
  'building-2': { ios: 'building.2.fill', android: 'apartment' },
  calendar: { ios: 'calendar', android: 'calendar_today' },
  cart: { ios: 'cart.fill', android: 'shopping_cart' },
  'chart-bar': { ios: 'chart.bar.fill', android: 'bar_chart' },
  check: { ios: 'checkmark', android: 'check' },
  clapperboard: { ios: 'movieclapper.fill', android: 'movie' },
  coins: { ios: 'centsign.circle.fill', android: 'toll' },
  construction: { ios: 'hammer.fill', android: 'construction' },
  cross: { ios: 'cross.fill', android: 'local_hospital' },
  cylinder: { ios: 'cylinder.fill', android: 'propane_tank' },
  dices: { ios: 'dice.fill', android: 'casino' },
  droplet: { ios: 'drop.fill', android: 'water_drop' },
  dumbbell: { ios: 'dumbbell.fill', android: 'fitness_center' },
  exclamation: { ios: 'exclamationmark.circle.fill', android: 'error' },
  file: { ios: 'doc.fill', android: 'description' },
  flame: { ios: 'flame.fill', android: 'local_fire_department' },
  gamepad2: { ios: 'gamecontroller.fill', android: 'sports_esports' },
  'gamepad-2': { ios: 'gamecontroller.fill', android: 'sports_esports' },
  gavel: { ios: 'hammer.fill', android: 'gavel' },
  'graduation-cap': { ios: 'graduationcap.fill', android: 'school' },
  heart: { ios: 'heart.fill', android: 'favorite' },
  'heart-handshake': { ios: 'heart.circle.fill', android: 'volunteer_activism' },
  hotel: { ios: 'bed.double.fill', android: 'hotel' },
  inbox: { ios: 'tray.fill', android: 'inbox' },
  landmark: { ios: 'building.columns.fill', android: 'account_balance' },
  laugh: { ios: 'face.smiling.inverse', android: 'sentiment_very_satisfied' },
  lightbulb: { ios: 'lightbulb.fill', android: 'lightbulb' },
  mail: { ios: 'envelope.fill', android: 'mail' },
  'map-pin': { ios: 'mappin.circle.fill', android: 'location_on' },
  minus: { ios: 'minus', android: 'remove' },
  'package-2': { ios: 'shippingbox.fill', android: 'package_2' },
  'paw-print': { ios: 'pawprint.fill', android: 'pets' },
  phone: { ios: 'phone.fill', android: 'call' },
  'piggy-bank': { ios: 'banknote.fill', android: 'savings' },
  pizza: { ios: 'fork.knife', android: 'local_pizza' },
  'plane-takeoff': { ios: 'airplane.departure', android: 'flight_takeoff' },
  'radio-tower': { ios: 'antenna.radiowaves.left.and.right', android: 'cell_tower' },
  'shield-check': { ios: 'checkmark.shield.fill', android: 'verified_user' },
  shirt: { ios: 'tshirt.fill', android: 'apparel' },
  'shopping-bag': { ios: 'bag.fill', android: 'shopping_bag' },
  'shopping-cart': { ios: 'cart.fill', android: 'shopping_cart' },
  smartphone: { ios: 'iphone', android: 'smartphone' },
  smile: { ios: 'face.smiling.inverse', android: 'sentiment_satisfied' },
  star: { ios: 'star.fill', android: 'star' },
  stethoscope: { ios: 'stethoscope', android: 'stethoscope' },
  theater: { ios: 'theatermasks.fill', android: 'theater_comedy' },
  'trending-up': { ios: 'chart.line.uptrend.xyaxis', android: 'trending_up' },
  tv: { ios: 'tv.fill', android: 'tv' },
  utensils: { ios: 'fork.knife', android: 'restaurant' },
  volleyball: { ios: 'volleyball.fill', android: 'sports_volleyball' },
  wifi: { ios: 'wifi', android: 'wifi' },
  wine: { ios: 'wineglass.fill', android: 'wine_bar' },
}

const FALLBACK_SYMBOL = CATEGORY_ICON_SYMBOLS.folder!

export function resolveCategorySymbol(icon: string | null | undefined): { ios: SFSymbol; android: AndroidSymbol } {
  if (!icon) return FALLBACK_SYMBOL
  const normalized = icon.trim().replace(/_/g, '-').replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()
  return CATEGORY_ICON_SYMBOLS[normalized] ?? FALLBACK_SYMBOL
}

export function CategoryIcon({ icon, color, size = 18, style }: {
  icon: string | null | undefined
  color: string
  size?: number
  style?: StyleProp<ViewStyle>
}) {
  const symbol = resolveCategorySymbol(icon)
  return <SymbolView name={{ ios: symbol.ios, android: symbol.android, web: symbol.android }} size={size} tintColor={color} style={style} />
}
