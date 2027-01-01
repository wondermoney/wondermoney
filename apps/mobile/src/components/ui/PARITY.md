# WM mobile system

## Screen structure

- Use the common header and bottom navigation for browsing. Section tabs stay visible at the
  section root. A detail page links back to its parent and keeps it selected below.
- Place the title and the labelled primary action in `PageHeader` or `ObjectHeader`.
  Put less frequent tools such as import and scan behind a horizontal ellipsis.
- Give create and edit screens a focused `FormBar` and hide navigation for the task.
- Separate sections with `layout.pageGap` (32pt). Use `Section variant="ruled"` for
  a single neutral hairline and 24pt on both sides of the heading. Use `variant="open"`
  for a heading with 16pt before its content.

### Text levels

| Level | Role | Use |
|---|---|---|
| Headline figure | `display` / `figure` Mono 36/44 at 500 | `HeadlineFigure`, including cents |
| Section heading | `heading` / `section` 18/28 at 600 | `Section`, `ListGroupHeading variant="heading"` |
| Page title | `title` 16/24 at 500 | `PageHeader`, `ObjectHeader`, `FormBar` |
| Row title | `metaStrong` 14/20 at 500 | `ListRow` |
| Metadata | `label` 12/16, muted | Row metadata, comparison labels |

Colour only where it means something: violet for actions and selection, green and red for
change, amber for attention. Everything else is neutral ink.

### `FormBar` (`form-bar`)
`FormBar({ title?, onClose, closeLabel, closeDisabled?, onSave?, next?, saveLabel?, saveDisabled?,
saving?, testID? })`. With larger text the title shrinks before a word breaks (`useTitleFit`, as in
`PageHeader` and `ObjectHeader`). Use Cancel on the left. Set `next` to show Next when a review
follows. Otherwise the action reads Save. Set `saveDisabled` until the form is valid. Use `saving` to show
a spinner and announce busy. Put it first inside the screen's
`SafeAreaView`, outside the `ScrollView`. Without `onSave` it shows close only (loading, error).
```tsx
<SafeAreaView style={{ flex: 1, backgroundColor: palette.background }}>
  <FormBar title={title} closeLabel={t('common.cancel')} onClose={() => router.back()}
    onSave={save} saveDisabled={!valid} saving={mutation.isPending} />
  <ScrollView contentContainerStyle={{ paddingHorizontal: 16 }}>…</ScrollView>
</SafeAreaView>
```

### `IconButton` (`icon-button`)
`IconButton({ icon, accessibilityLabel, onPress, tone?: default | primary, disabled?, loading? })`:
a bare 44pt control with a 20pt Lucide glyph.
```tsx
<PageHeader title={t('navigation.accounts')}
  action={<IconButton icon="more-horizontal" accessibilityLabel={t('common.moreActions')} onPress={openMenu} />}
  primaryAction={<Button label={t('accountsOverview.addAccount')} icon="plus" onPress={onCreateAccount} />} />
```

### `FormGroup`, `FormRow`, `FormSelectRow`, `FormTextRow`, `FormSwitchRow`, `FormRowNote` (`form-row`)
A field is a 56pt row: label left (body, foreground), value right (input, muted placeholder when
empty: "Choose", "None", "Today"). `FormGroup` is the one subtle rounded container with
hairlines between rows. The accessible name is "label, value"; pass `accessibilityLabel` when it
should differ from the visible label ("Category (optional)"). `error` puts a destructive line
under the row (role alert); `hint` a muted one. The label never truncates: it keeps its natural
width (wrapping past two thirds of the row) and the value or input beside it shrinks instead. With
larger text, a value or input without room for its text goes below the label.
- `FormRow({ label, value?, placeholder?, onPress, … })` opens your own sheet or picker.
- `FormSelectRow({ options, value, onChange, placeholder, sheetTitle?, … })` opens an `OptionSheet`.
- `FormTextRow({ label, value, onChangeText, multiline?, … TextInputProps })`: typed, value
  right-aligned; `multiline` (a note) puts the label above a growing field.
- `FormSwitchRow({ label, value, onValueChange, hint?, disabled?, accessibilityLabel?,
  accessibilityHint?, testID? })`: a yes/no field, label (and `hint` as a muted line under it)
  left, the native switch right. The switch is the accessible element (role `switch`, name
  `accessibilityLabel ?? label`, `checked`/`disabled` state, `testID`); a tap anywhere on the row
  toggles it, and the row draws the focus ring while the switch has focus. Tests drive it with
  `fireEvent(getByRole('switch', { name }), 'valueChange', next)` or a press on the label.
- The switch itself is `Toggle` (`toggle.tsx`), the only file that imports React Native's `Switch`:
  it sets the thumb Android would draw green and an off track that shows on every surface.
- A field that takes a decimal says how it read a lone full stop ("1.500" is 1500 in pt-PT, es and
  it) in a muted line: `useReadingNote`, built into `FormTextRow`, `AmountEntry` and `TextField`.
- `DateField appearance="row"` is the date as a row; `formatValue` shows "Today".
```tsx
<FormGroup>
  <FormSelectRow label={t('x.account')} options={accounts} value={accountId} onChange={setAccountId} placeholder={t('x.choose')} />
  <FormTextRow label={t('x.description')} value={description} onChangeText={setDescription} placeholder={t('x.optional')} />
  <DateField appearance="row" label={t('x.date')} value={date} onChange={setDate} formatValue={(d) => isToday(d) ? t('x.today') : null} />
  <FormSwitchRow label={t('x.private')} hint={t('x.privateHelper')} value={isPrivate} onValueChange={setIsPrivate} disabled={locked} />
</FormGroup>
```

### Quiet destructive action (`Button variant="destructive-quiet"`)
A flow's "Delete X" sits at the bottom of the screen, below the last group, never in the
`FormBar`. It is destructive ink with no box (body-strong label, a trash glyph, 44pt tall,
hugging the start edge); `loading` swaps the glyph for a spinner and announces busy. Put the
muted consequence line under it, and confirm before deleting.
```tsx
<View style={{ marginTop: themeTokens.spacing[6], gap: themeTokens.spacing[1] }}>
  <Button variant="destructive-quiet" icon="trash" label={pending ? t('x.deleting') : t('x.delete')}
    loading={pending} disabled={locked} onPress={confirmDelete} />
  <Text tone="muted" variant="meta">{t('x.dangerHelper')}</Text>
</View>
```

### `FormScrollView` (`form-scroll-view`)
The scroll view of every screen with a text field; a `FlatList` takes
`renderScrollComponent={renderFormScrollView}`. In a plain `ScrollView` Android's keyboard covers
the field and the first tap on a button only closes it. `form-scroll-view.test.ts` checks it.

### `AmountEntry` (`amount-entry`)
`AmountEntry({ value, onChangeText, currency, locale, accessibilityLabel, caption?, error?,
editable?, autoFocus?, signed? })`: the flow's amount, big and centred in Geist Mono at `display`, the
currency symbol muted on the locale's side. Tapping the block opens a decimal keypad. Strings in
and out; the caller accepts `,` as the decimal point. With `allowExpressions` the keyboard is
`expressionKeyboard` (`expression-keyboard.ts`): use it for any field that takes a sum, and
`signedNumberKeyboard` for one number that can be negative (`signed` here).
```tsx
<AmountEntry accessibilityLabel={t('x.amount')} value={amount} onChangeText={setAmount}
  currency={currency?.code ?? null} locale={locale} error={amountError} />
```

### `HeadlineFigure` and status line
Keep cents at the same size as whole units. A label can also include a `status` with
a dot and muted text. Place changes directly beneath the figure.
```tsx
<HeadlineFigure label={t('home.netWorth.title')} labelIsHeader status={{ label: t('home.balancesUpdated', { time }) }}
  value={total} currency="EUR" locale={locale} deltaSize="amountBase"
  deltas={[{ value: 14438.66, label: t('home.netWorth.since', { month }) }]} />
```

### `Section variant="open"` (`section`)
Open sections use an 18/600 heading with 16pt to the content and 32pt between sections.
`ListGroupHeading variant="heading"` uses the same level for ledger months.
`ListRow density="comfortable"` adds a 4pt gap before the metadata.
```tsx
<Section title={t('home.month.title')} aside={daysLeft} variant="open">…</Section>
```

### `EntityMark` (`entity-mark`)
Every row that names a thing leads with one mark, so a list scans by shape before words.
`EntityMark({ image?, icon?, initials?, glyph?, size?: md 36 | sm 24, testID? })`, a rounded
square (radius md). The first source that can draw wins: `image` (a logo, on a forced white
backing with a hairline so it reads in dark mode; it falls through when missing, not http(s),
or `onError`), `icon` (a category's icon on its own `bgColor`/`textColor`; ink is picked for
contrast when only the background is set), `initials` (first two letters, mono, muted surface),
`glyph` (an `Icon`, muted surface). Decorative: hidden from screen readers, so the row's label
names the thing. It is the only category mark in the app (budgets, categories, the ledger).
Sources: `assetMark(symbol, logoUrl)` (web `FinancialAssetLogo`: coins for `CURRENCY_*`),
`accountMark({ logoUrl, institutionName, type })` (logo, letters, then a type glyph: card,
house, piggy bank, chart, bank), `portfolioMark(broker?)` (briefcase without a broker), and
`transactionMark(...)` in `features/transactions` (category, transfer arrows, the institution on
the opening row, a muted tag when uncategorised). Use `md` in `ListRow leading`, `sm` in sheets
(`SheetOption.leading`), form values (`FormSelectRow` shows the chosen option's `leading`) and
dense summaries; `ObjectHeader leading` puts it before a detail title.
```tsx
<ListRow leading={<EntityMark {...accountMark({ logoUrl, institutionName, type })} />} title={name} … />
<ListRow leading={<EntityMark {...assetMark(holding.symbol, holding.logoUrl)} />} title={holding.symbol} … />
```

### `DateBlock` (`date-block`)
Web's `DateBlock`: the day at 18/600 over its short month at 12 muted, 36pt wide, so a list of
dated rows scans by day. `DateBlock({ date, tone?: default | overdue, withYear?, testID? })`; `withYear` (60pt wide) is for a list that runs over years; `date` is local
(`transactionDisplayDate`, `calendarDay`). Read out as one date. It leads a row before the mark:
```tsx
<ListRow leading={<View style={styles.lead}><DateBlock date={date} /><EntityMark … /></View>} … />
```
Use it on short lists that mix days (Home, the accounts overview, upcoming payments; both draw
`features/transactions/latest-transaction-row`); the ledger groups by day instead.

### `MerchantAvatar` (`features/merchants/merchant-avatar`)
Web's `MerchantAvatar`: the lead mark of a transaction row that has a merchant, in the same
36pt column as `EntityMark` but a circle. `MerchantAvatar({ name, resolvedLogoUrl?, size?: md | sm })`
draws the API's `resolvedLogoUrl` on the white logo backing, and otherwise (or after `onError`,
until the URL changes) the name's first letter on one of eight fills hashed from the normalized
name (`merchant-avatar-model`, the same FNV-1a and palette order as web: blue, teal, amber,
fuchsia, sky, orange, stone, slate, never red, green or brand violet; colours in
`merchantAvatarSources`/`merchantAvatarColors` in `theme/tokens.ts`). A logo on the API's own
origin (the logo proxy) carries the bearer token; any other URL loads without credentials
(`lib/api/api-image-source`). Decorative, like `EntityMark`. `transactionMerchantAvatar(...)` in
`features/transactions` picks it: not for transfers or the opening row, which keep their mark.

### `SegmentedControl fill`
Stretches the track and shares it equally: the flow's Expense | Income | Transfer, the chart's
range switch. Every label stays on one line; when one doesn't fit, all of them take the size it fits in
(`useSharedLabelSize`, which the bottom tabs share) rather than break a word. Keep
segments to two or three short words and put any further choices behind a `FormSelectRow`
(a portfolio trade: Buy | Sell, then a Type row for deposit, withdrawal and the rest).

### `StatColumns` / `StatCell` (`stat`)
The secondary stats under a page's one `HeadlineFigure`: one row of 2–3 equal columns, or a
2×2 grid for four, each a muted label over an `amountBase` value. A value never wraps: it stays
on one line and shrinks to fit its column (`FIGURE_FIT`). Never stack summary
figures full-width at a large size.
```tsx
<HeadlineFigure label={t('x.value')} value={value} currency={currency} locale={locale} />
<StatColumns>
  <StatCell label={t('x.cost')} value={cost} currency={currency} locale={locale} />
  <StatCell label={t('x.count')} locale={locale}>{String(count)}</StatCell>
</StatColumns>
```

## Web parity

The mobile app matches the web app at 390px. Web source is the spec
(`apps/web/components/layout/*`, `apps/web/components/ui/*`, the page components). Build every
screen from the pieces below. Read the web page's Tailwind classes and map them with the tables
here. Don't hand-roll a size, colour or spacing.

### Shell (already mounted; screens do nothing)

- **Top bar** (`features/navigation/shell-top-bar.tsx` and `components/shell/top-bar.tsx`).
  Mount it once above the stack. The header occupies 56pt below the top safe area. It contains
  a 96 × 32 Home link, page search, amount visibility and the person menu. Use `showsTopBar`
  to determine when the flow replaces the shell.
- **Section tabs** sit below the bar in Accounts, Portfolio and Financial Markets.
  They use a 44pt row, 24pt between labels, a neutral bottom border and a 2pt active
  underline. On detail pages show a 44pt back link to the parent instead.
- **Bottom bar** (`features/navigation/product-navigation.tsx`). Reserve 64pt above the
  bottom safe area and separate the bar from content with a hairline. Keep five equal
  targets, with 20pt Lucide icons and 12pt labels. Mark the current parent with foreground
  ink, a 500 label and stroke 2. At 1,024pt and above move these targets to a 248pt rail.

What a screen should do: wrap itself in `SafeAreaView` from `@/components/ui/screen-safe-area`
(never straight from `react-native-safe-area-context`), then a `ScrollView` with
`padding: themeTokens.layout.screenPadding` (16). While the top bar shows, that SafeAreaView drops
its top edge (`UnderTopBarProvider` in `(app)/_layout.tsx`), so the title sits 16pt under the
shell, as web's does; a native SafeAreaView there added the whole top inset again (a 60pt gap). On
a flow route the bar is hidden and the same SafeAreaView pads the notch. Inside a `Modal` that covers
the screen (or a page sheet) use `FullScreenSafeAreaView`: the modal covers the bar too. Don't render your own
logo, avatar or section switcher, and don't add top padding of your own.

### Type scale (`variant` on `<Text>`, `textStyles.*`, `size` on `<Amount>`)

| Role | Size/weight | Web class |
|---|---|---|
| `display` | Mono 36/44 500 | `font-mono text-4xl font-medium` (page lead figure) |
| `figure` | Mono 36/44 500 | `text-4xl` (ObjectHeader value) |
| `stat` | Mono 24/32 500 | StatCard value `text-2xl font-medium` |
| `title` | 16/24 500 | page `<h1>` `text-base font-medium` |
| `welcome` | 24/32 600 | sign-in and onboarding `text-2xl font-semibold` |
| `heading` | 18/28 600 | `text-lg font-semibold` |
| `section` | 18/28 600 | RuledSection head `text-lg font-semibold` |
| `subheading` | 16/24 500 | `text-base font-medium` ("Total balance") |
| `body` / `bodyStrong` | 14/20 400/500 | `text-sm` |
| `input` | 16/24 400 | input value `text-base` |
| `meta` / `metaStrong` | 14/20 400/500 | `text-sm` / `text-sm font-medium` |
| `label` | 12/16 400 | `text-xs` (sentence case, never tracked) |
| `action` | 14/20 500 | button label |
| `amountLarge` | Mono 18/28 400 | `font-mono text-lg` for summaries |
| `amountBase` | Mono 16/24 400 | `font-mono text-base` (home's change lines) |
| `amount` / `amountSmall` | Mono 14/20 500, 12/16 400 | `font-mono text-sm` / `text-xs` |

Tones: `default` `muted` `primary` `destructive` `warning` `info` `success` (these use the `-text`
tokens). Spacing comes from `themeTokens.spacing` (4/8/12/16/24/32/48). Sizes come from
`themeTokens.size` (`control` 44, `controlSmall` 36, `icon` 20, `iconSmall` 16, `iconMeta` 14).
`touchTarget.minimum` is **44**. Compact controls use `hitSlop` to reach it.

### Components

All paths are under `@/components/ui/` unless noted.

#### `PageHeader` (`page-header`): web page `<h1>` + help hint + actions
Props: `title`, `helpText?` (opens "(?) Help"), `helpLabel?` (default true; `false` gives web's
icon-only hint), `description?` (only where web has one), `badge?`, `provenance?`,
`actions?` (stacked full width, gap 8), `action?` (auxiliary), `primaryAction?` (labelled), `instruction?` (flows only).
```tsx
<PageHeader title={t('navigation.accounts')}
  action={<IconButton icon="calendar" accessibilityLabel={`${t('x.period')}, ${periodLabel}`} onPress={openPicker} />} />
```

#### `ObjectHeader` (`page-header`): detail title (name, descriptor, badge, figure)
Put `<BackControl>` above it. Pass `figure={<HeadlineFigure size="md" …/>}`. A detail page (account, asset, loan, goal,
installment plan, holding, ticker) instead puts the figure under the header at `lg` with `labelBelow`, then
`LeadStats`, a `LeadProgress` or its chart. Keep the primary action visible and let it wrap
beneath a long title or enlarged text.

#### `BackControl` / `BackLink` (`back-control`): web "← Accounts"
`BackControl({ fallback, onPress?, label?, destination?, disabled? })`. It shows the name of the
section `fallback` points to (`/accounts` → "Accounts", `/accounts/transactions` →
"Transactions", `/more` → "More"; anything else → "Back"). Pass `destination` to override the
name. The accessible name stays `label ?? "Back"`.
`BackLink({ label, onPress, accessibilityLabel?, disabled? })` is the bare look.

#### `HeadlineFigure` (`headline-figure`): lead figure (home Net worth, accounts Total balance)
Props: `label?`, `labelTone?` (`lead` 16/500 | `muted` 14), `labelAside?`, `status?`,
`labelIsHeader?`, `splitCents?` (default false), `value`, `currency`,
`locale`, `size?` (`lg` and `md` both use 36 on phones), `deltas?: {value,label,trend?}[]`,
`secondary?: {value,currency}`, `deltaSize?` (`amount` 14 | `amountBase` 16), `accessibilityLabel?`
(makes the figure and its changes one accessible element with that reading; the label row stays
its own), `footer?`.
```tsx
<HeadlineFigure label={t('home.netWorth')} labelAside={updatedLabel} value={total} currency="EUR" locale={locale}
  deltas={[{ value: -539.02, label: t('home.sinceEndOf', { month }) }]} />
```

#### `LeadStats`, `LeadStat` (`lead-stats`): web `LeadStat`
Up to three supporting figures under a page's main one: label 14 muted over an 18pt mono figure,
wrapping. `LeadStat` takes `label` and `locale` + `value` + `currency`, or children for a count, a
percentage or a figure that can be unknown. A figure that is already text (a date, a percentage) goes in
`text`, read as one with its label, with an optional `tone`. `LeadStats note` says what they all cover
("Current month"). `LeadStatsSkeleton({ label })` holds the place. An overview uses these; `Stat` is for
a figure with its own comparison.
```tsx
<LeadStats><LeadStat label={t('x.inflow')} value={in_} currency="EUR" locale={locale} /></LeadStats>
```

#### `LeadProgress` (`lead-progress`): web `LeadProgress`
How far along the page's main figure is (a loan paid down, goals filled): one 16pt bar under the
`LeadStats`. `value` is 0 to 100; `start` and `end` say in words what it draws, with a figure in
`CaptionFigure` where it should stand out.

#### `Stat`, `StatList`, `StatValue` (`stat`): web StatCard / StatCardGrid
`Stat` props: `label`, `icon?` (IconName), `value?`, `currency?`, `locale`, `signed?`,
`valueNode?` (use `<StatValue>` for counts and percentages), `comparison?: {value,label}`,
`deltaPercent?` (0.12 = 12%), `trend?` (`up` | `down`: the trend icon alone, no percentage),
`positiveDirection?` (`up` | `down`), `aside?`, `helper?`. `StatValue` takes `size?` (`stat` 24 |
`amountLarge` 18).
`StatList` props: `columns?` (1 ruled stack | 2 grid). Don't wrap these in a `Card`.
```tsx
<StatList>
  <Stat icon="arrow-down-left" label={t('x.inflow')} value={in_} currency="EUR" locale={locale}
    comparison={{ value: prevIn, label: t('x.vsLastPeriod') }} deltaPercent={2.67} />
  <Stat icon="arrow-up-right" label={t('x.outflow')} value={out} currency="EUR" locale={locale} deltaPercent={3.97} positiveDirection="down" />
</StatList>
```
`StatCard` (`card`) is deprecated; use `Stat`.

#### `Button` (`button`): web button
Props: `label`, `onPress`, `variant?` (`primary` | `outline` (violet border and text) |
`secondary` | `ghost` | `link` | `destructive` | `destructive-quiet` (a flow's bottom "Delete X",
see Screen structure)), `size?` (`default` 44 | `sm` 36 | `icon` 44×44,
label for screen readers only), `icon?` and `trailingIcon?` (IconName), `block?`/`fullWidth?`,
`count?` + `countTone?` (`primary` | `secondary`: web's "Filters ②" pill, hidden at 0; put the
count in `accessibilityLabel` too), `loading?`, `disabled?`, `accessibilityLabel?`, `testID?`. Use
one `primary` per section.

#### `SelectTrigger` (`select-trigger`): web `SelectTrigger` ("Year to Date ▾")
Props: `value?`, `placeholder?`, `onPress` (you open the picker), `accessibilityLabel`,
`block?` (default hugs, min 180), `icon?` (a muted leading glyph, e.g. `calendar`), `invalid?`,
`disabled?`, `expanded?` (whether the picker is open).

#### `SegmentedControl` (`segmented-control`): web Tabs (Month | Year)
Props: `options: {value,label}[]`, `value`, `onChange`, `accessibilityLabel`, `scrollable?`. The
track is muted and the selected segment is the canvas colour plus `shadow-xs`. No violet.

#### `Section`, `SectionHeading`, `Divider` (`section`)
- `Section` with `variant="ruled"` matches web's phone layout with a 1pt neutral hairline,
  24pt to the 18/600 heading and 24pt to the content. The default `plain` has no rule.
  Use `open` for the same heading with 16pt before its content and no rule.
- `SectionHeading({ title, action? })` is web SectionHeader, 14/500.
- `Divider` draws one 1pt line in the theme's border colour.
- `EmptyState` puts its action before the sample. With a preview, only `PreviewCard` draws
  a frame. Its header takes 12pt vertically, and its body and header share the 16pt inset.
  A message without a preview uses the standard data card.

#### `ListRow`, `List`, `ListGroupHeading` (`list-row`): web mobile transactions list
`ListRow` props: `title` (14/500), `meta?: string[]` (12 muted), `figure?` (right, on the
title line; use `<Amount size="amount">`), `figureMeta?`, `badge?`, `leading?`, `children?`,
`actions?`, `onPress?`, `onMorePress?` + `moreAccessibilityLabel` (the trailing "…"), `separated?`.
Use `children` for information that belongs in the summary and `actions` for controls below it.
VoiceOver reaches each action, the leading checkbox and the trailing menu independently.
Set `wholeWords` on a list whose titles come from a bank, such as merchants, so the figure goes
under a title with a word too long to share its line. Lists people name themselves leave it out.
`testID` and `accessibilityLabel` sit on the row's press target or summary.
`List({ divided?, ruled? })`. `ListGroupHeading({ title, separated? })` is the month line
("October 2025").
```tsx
<ListGroupHeading title="November 2026" />
<List divided ruled>
  {rows.map((r) => <ListRow key={r.id} title={r.name} meta={[`${r.account} · ${r.date}`]}
    figure={<Amount value={r.amount} currency={r.currency} locale={locale} />}
    onMorePress={() => openActions(r)} moreAccessibilityLabel={t('x.actionsFor', { name: r.name })} />)}
</List>
```

#### `Card` (`card`): web Card
1pt hairline, 8pt radius, no shadow; `density?` (`data` 16 | `standalone` 24). Never nest a
bordered box inside one.

#### `Badge` (`badge`): web Badge
`tone?`: `outline` (plain "Active" chip) | `neutral`/`muted` | `secondary` | `primary` |
`success` | `warning` | `destructive` | `info`. 12/600, 4pt radius.

#### `FilterChip`, `FilterChipBar` (`filter-chip`): web FilterChip
An applied filter, named above the figures it changes: `label?` (the kind, muted) and `value`
(12/600), 32pt pill with a 44pt target. The whole chip removes that filter, since web's own ✕ button is
too small to tap; `removeLabel` names it for a screen reader ("Remove Groceries filter").

#### `Amount` (`amount`)
`size?`: `display` | `figure` | `stat` | `amount` | `amountSmall`. `delta` colours the amount
by its sign. `split` sets the cents at 55%. The currency symbol is always muted, and `null`
renders `—`. A number never breaks over two lines: it grows with the system font size and shrinks
only when its column can't hold it, as does a lone number in a mono `Text` (`FIGURE_FIT` in
`text.tsx`). There is no smallest size: React Native 0.88 ignores `minimumFontScale`. Stack two amounts in fixed halves when `useLargeText()` is true.

#### `DataProvenance` (`data-provenance`): web DataProvenance / AccountsFreshness
"Balances updated 1 day ago" in muted 12px. Props: `updatedAt`, `label?: (time) => string`,
`isStale?` (amber, 500), `errorLabel?` (destructive, replaces the time), `icon?` (refresh glyph,
default on; off for home and transactions, which use web's plain AccountsFreshness), `timeStyle?`.
Nothing renders without a valid time. The words come from `formatRelativeTime` in
`@/lib/formatters/relative-time` (`common.relativeTime.*`): `distance` is date-fns
`formatDistanceToNow` ("about 5 hours ago", "1 day ago"); `calendar` is web recurring's
`Intl.RelativeTimeFormat` numeric auto ("5 hours ago", "yesterday"). Don't use
`Intl.RelativeTimeFormat` directly: Hermes lacks it on some runtimes and it fell back to a date.

#### `Sheet`, `OptionSheet` (`sheet`): web DrawerDialog / Select and DropdownMenu content
`Sheet({ visible, title, closeLabel?, onClose, footer?, children })`: a bottom sheet with title,
close and scrolling content. `OptionSheet({ visible, title, options | groups, value?, mode?,
dismissLabel?, onSelect, onClose })`: `choice` (radio rows, current value violet with a check) or
`menu` (menu items). With larger text an option takes the lines it needs and keeps its words
whole (`useWholeWords`); at the normal size it stays on one line. Choosing closes the sheet, then calls `onSelect`. On a wide screen the panel
is no wider than the content column and sits under it, right of the tab rail on a tab screen
(`useSheetPanelStyle`); the scrim still covers the whole window, and a tap anywhere outside the
panel closes it. The panel rests on the bottom edge and rises onto a docked keyboard only while a
text field has focus; `Sheet` scrolls the focused field back into view when that shortens it. On
iOS the lift is whatever docked frame iOS reports, a hardware keyboard's shortcut bar included. On
Android, which draws edge-to-edge so no window resizes for the keyboard, the panel follows
keyboard-controller's animated keyboard height frame by frame, which `KeyboardProvider` also reports
inside a Modal's dialog window; that height includes the navigation bar, so the panel rests flush on
the keyboard. A sheet opened from a focused field rests on the bottom edge on both: Android closes
the keyboard when a Modal opens, and on iOS the sheet first takes the focus from the field and shows
once the keyboard starts to hide, or after 250ms when none does. Otherwise iOS would give the field
its focus back, and bring the keyboard up again, when the sheet closes. On iOS the scrolling part sits in
a view that clips it: content that changes height while the keyboard leaves puts the scroll view at its end
at once, ahead of the panel. The panel itself doesn't clip, as that would remove its shadow. A floating keyboard lifts
nothing on either. A `Modal` that isn't a sheet and can open while a field has focus (the person menu,
a page's help, pairing) waits the same way: `visible={useFieldBlurred(open)}` (`field-focus`). A
hand-built sheet uses `SheetModal` for the scrim and `useSheetPanelStyle` for its panel, as the
scrim's direct child: a wrapper sized to the panel turns its `maxHeight` percentage into a gap under it.

#### `pageColumn`, `paddedPageColumn`, `useSheetPanelStyle` (`content-column`): web's capped content column
The one content width, `layout.contentMaxWidth` (760pt inside the 16pt screen padding;
`COLUMN_MAX_WIDTH` with it). Phones in portrait are narrower, so these change nothing there.
- `pageColumn`: the page view inside padded scroll content, `page: { ...pageColumn, gap: … }`.
- `paddedPageColumn`: a block that carries the screen padding itself (a scroll view's
  `contentContainerStyle`, a loading block).
- `useSheetPanelStyle()` centres the bottom sheet over the content area. On wide layouts,
  `BesideScreensProvider` passes the rail width from `ProductNavigation`.
Never write a page width as a number; a centred state message (480–520pt) may be narrower.

#### `Notice` (`notice`): web's quiet Alert
`Notice({ title?, message?, tone?: default | destructive | warning, action?, scrollIntoView? })`: hairline in the
status ink, no tint, one accessible alert. `Banner` stays for the info/success register.
`scrollIntoView` is for the answer to something the person did, such as a refused save: it scrolls into view as a
destructive `FormNotice` does (see `DateField`), inside a `FormScrollView` or `Sheet`. Keep the refusal with
`useRefusal` and pass its turn as the `key`, so that the same one twice in a row is shown twice.

#### `ProgressBar` (`progress-bar`): web GoalProgressBar and the meters
`ProgressBar({ value: 0–100, color? (default chart1), track?: muted | border, height?: 8 | 6 })`.
Decorative; print the figure beside it. `testID` lands on the fill.

#### `DateField` (`date-field`)
14/500 label and a 44pt control, like the other fields (`features/transactions/form-field.tsx`).
Opening the calendar closes the keyboard, which would cover it on iOS; a focused field keeps what was typed.
On iOS the calendar then scrolls into view, once the keyboard has left (keyboard-controller's event, which
comes after the form has settled) and the calendar has its height; one already in view stays, and with
reduced motion the page jumps. `FormScrollView` and `Sheet` offer that to
anything inside them (`ScrollIntoViewContext`), with the measuring `Sheet` uses for its focused field.
A destructive `FormNotice` (`features/transactions/form-field`) uses it when it appears, above a keyboard that
stays and again once one has left; `inPlace` leaves the page where it is, for a part that didn't load.

#### `Icon` (`icon`)
Use web's Lucide paths on iOS and Android. Import each glyph directly from
`lucide-react-native/icons/` and register its key in `ICONS`. Icons are decorative.
Give the containing control an accessible name.

| Placement | Size | Stroke |
|---|---|---|
| Metadata | 14 | 2 |
| Buttons, fields and rows | 16 | 2 |
| Standalone controls and navigation | 20 | 1.75 |
| Selected tab (`weight="semibold"`) | 20 | 2 |

Keep category artwork in `CategoryIcon` and `SymbolGlyph`. Preserve original brand marks.
Reports use `IconIllustration` at 40pt with a 1.5 stroke for empty and error states.

#### `Avatar` (`avatar`)
`tone="neutral"` is the person-menu look.

### Rules that still bite

- Every colour comes from `usePalette()`, and you check both themes.
- No tracked caps, emoji, gradients or card-in-card.
- Labels use web's exact strings. The shell keys are `navigation.overview`, `.transactions`,
  `.billsSubscriptions`, `.financialMarkets`, `.explorer`, `.watchlist`, `.goals`, `.loans`,
  `.reports`, `.help`, `.settings`.
- Keep every testID and accessibility label that tests use.
