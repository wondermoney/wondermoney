---
name: WonderMoney Mobile
description: The native iOS/Android app, built as web's phone layout. Web's DESIGN.md is the system; this file only says how the phone carries it.
colors:
  background: "#faf9fe"
  foreground: "#0a0a0a"
  card: "#faf9fe"
  primary: "#6044b5"
  primary-foreground: "#f7fbfd"
  secondary-muted-accent: "#f5f4fa"
  muted-foreground: "#6b6b72"
  destructive: "#d90000"
  destructive-text: "#c51e1f"
  warning: "#d48e00"
  warning-text: "#8f5d00"
  info: "#0062c0"
  info-text: "#006da3"
  success: "#4ac06c"
  success-text: "#007932"
  example: "#d5e52a"
  example-foreground: "#262a01"
  overlay-scrim: "#0a090f"
  border: "#e5e4ea"
  input-stroke: "#8c8b93"
  ring: "#724ed8"
typography:
  display:
    fontFamily: "GeistMono"
    fontSize: "36px"
    fontWeight: 500
    lineHeight: "44px"
  figure:
    fontFamily: "GeistMono"
    fontSize: "36px"
    fontWeight: 500
    lineHeight: "44px"
  stat:
    fontFamily: "GeistMono"
    fontSize: "24px"
    fontWeight: 500
    lineHeight: "32px"
  title:
    fontFamily: "Geist"
    fontSize: "16px"
    fontWeight: 500
    lineHeight: "24px"
  welcome:
    fontFamily: "Geist"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: "32px"
  section:
    fontFamily: "Geist"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: "28px"
  body:
    fontFamily: "Geist"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: "20px"
  input:
    fontFamily: "Geist"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: "24px"
  meta:
    fontFamily: "Geist"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: "20px"
  label:
    fontFamily: "Geist"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: "16px"
  action:
    fontFamily: "Geist"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: "20px"
  amountLarge:
    fontFamily: "GeistMono"
    fontSize: "18px"
    fontWeight: 400
    lineHeight: "28px"
  amountBase:
    fontFamily: "GeistMono"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: "24px"
  amount:
    fontFamily: "GeistMono"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: "20px"
  amountSmall:
    fontFamily: "GeistMono"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: "16px"
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
  xl: "12px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.md}"
    height: "44px"
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.lg}"
    padding: "16px"
  list-row:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    height: "44px"
---

# Design System: WonderMoney Mobile

## The system is web's

`../web/DESIGN.md` is the design system: the Calm Ledger identity, violet 290 used in its seven
places only, Geist for language and Geist Mono for every figure, border-first depth, sentence case,
no gradients, emoji or celebration. This file does not restate it. Each mobile screen is the web
screen at 390px wide: same information, same order, same labels (`apps/web/messages/en`), same
look. When the two disagree, web wins and the mobile screen has a bug.

The shell and primitives that make that true are listed, with their props and the web class each
maps to, in `src/components/ui/PARITY.md`. Build screens from them; don't restyle one-off copies.

## What the phone adds

- **Page spacing.** Take the 16pt screen inset from `layout.screenPadding` and the 32pt gap
  between overview or detail sections from `layout.pageGap`. Use 16pt between related blocks
  and 12pt inside a group. A ruled section uses a single 1pt `border` line and 24pt on each
  side of its heading. An open heading leads its content by 16pt.
- **Cards and fields.** Data cards use `layout.cardPadding` (16pt), standalone cards 24pt.
  Keep the action before any `PreviewCard`. Its header and body share the same left edge.
  Standard fields use `layout.fieldInset` (16pt). Use `fieldFrame` for a fixed 1pt border
  with an extra outline on focus. In a clipped form group, `rowFocus` draws the focus
  indication inside the row. Both preserve the value's position and error colour.
- **Header and navigation.** Use the same 56pt header on every browsing screen, with the
  87 × 32 wordmark linking home, search, amount visibility and avatar in that order. Section
  tabs sit below it with a 44pt row, 24pt gap and a 2pt active underline. On detail pages,
  use a back link to the parent in place of tabs. Keep the 64pt bottom bar with Home, Accounts,
  Budgets, Portfolio and More. More opens a full page. Keep the parent selected on details.
  The shell owns the system insets, which sit outside these dimensions.
- **Page actions.** Place a labelled primary action beside the title. Keep secondary tools
  in an overflow menu. Let the controls wrap under the title for long translations and large
  text. Focused tasks such as creating, editing and importing hide the main navigation.
  Use `FormBar` for exit, title and the next step. Keep actions accessible as the keyboard opens.
  A form asks before it throws away what was typed, on every way out, and an unchanged one closes
  at once: `useDiscardGuard` on a page, `useDiscardOnClose` in a sheet or full-screen window
  (`src/lib/navigation/discard-guard.ts`).
- **App lock.** A locked app keeps the open page mounted and covers it (`AppLockGate`). Every sheet,
  menu and full-screen window uses `Modal` from `components/ui/modal.tsx`, never React Native's, so
  the lock covers it too. Something new that draws in a window of its own needs a cover as well.
- **Saves without an answer.** A save that ends without an answer may have arrived. A form that
  would add the same thing twice keeps what was typed, holds its save button and shows
  `SaveCheckNotice`, which reads the list again when the person asks (`useSaveCheck`, or
  `FormBar`'s `saveCheck`). After a goal, portfolio, category, account or budget without an
  answer, nothing else of its kind is created until its list has been read. The form shows what it
  found and waits for the person to go on to another; opened again before that, it shows the same.
  The next one reads the list again just before it is sent (`lost-create.ts`, `useLostCreate`).
  Names tell the entries apart, except for budgets, which all begin with the same one: there any
  new budget counts. Setting a value can simply be saved again.
- **Wide screens.** At 1,024pt, move the same destinations to a 248pt rail. Centre phone
  content inside `layout.contentMaxWidth` (760pt) and account for the rail when positioning
  sheets. Use `pageColumn` in a padded scroll view or `paddedPageColumn` for a block with its
  own padding. Let the scroll view extend into the gutters.
- **Type.** Use the same Geist files as web. Page titles use 16/24 at 500, section headings
  18/28 at 600, and welcome and sign-in titles 24/32 at 600. Body and help copy use 14/20,
  with weight 500 for actions, rows and section tabs. Inputs use 16/24. Metadata and bottom
  tabs use 12/16 with 500 for the selected tab. Use Geist Mono for amounts, including cents,
  at 36/44 and 500 for the main balance, 18/28 and 400 for summaries and 14/20 and 500 for
  the ledger. Preserve system text scaling. Use `textStyles` or `<Text variant>`.
- **Large text.** A figure or date never runs off the screen or breaks inside. Where a name and
  its figure share a line, use `ListRow` or `useFigureRow`: with larger text the figure goes
  under the name, still at the line's end, when both don't fit. Let a label and its value wrap.
  The five bottom tabs, and the labels of a segmented control, share the size their longest
  label fits in (`useSharedLabelSize`). A header title shrinks until its words are whole, down to
  its normal size (`useTitleFit`). So do form labels, section headings, buttons and
  the options of a menu or list (`useWholeWords`), where a form label takes the whole line first. From a font scale of 2, a
  `Sheet`'s title and footer scroll with its content, so a field stays in view above the keyboard.
- **Icons and targets.** Use Lucide via `Icon` for app controls on both platforms. Metadata
  uses 14pt, inline controls use 16pt and both take stroke 2. Standalone controls and
  navigation use 20pt with stroke 1.75, raised to 2 on the selected tab. Preserve brand marks,
  category artwork and system UI. Controls have a **44pt minimum** target. Compact controls
  can use `hitSlop` to reach it.
- **Appearance.** System (default), Light or Dark, chosen in Appearance & Language or the person
  menu. A non-System choice is stored on the device and applied with `Appearance.setColorScheme`,
  so screens read only `useColorScheme()` / `usePalette()`.
- **Colour storage.** React Native can't parse `oklch()`, so `src/theme/tokens.ts` commits sRGB hex
  converted from web's OKLCH, which is kept beside it in `colorSources`. `design-system-sync.test.ts`
  reconverts every hex and checks the contrast floors on both halves. Change the OKLCH, never the
  hex.
- **Example data.** Web's Example Rule holds: `example` / `exampleForeground` are the frame and bar
  round the made-up household (`features/example-data`) and nothing else, the same in both themes,
  and no other token comes within 20 degrees of the hue. On the phone the frame fills the safe areas
  too, and its four screens are state inside one route: none has an address, a sheet or a detail
  page, so a screen without the frame cannot be reached. A new one takes its data as props, holds no
  control that writes, and links nowhere but "Add my own data".
- **Native pieces.** Selects and menus open as bottom sheets (`OptionSheet`), web dialogs as
  `Sheet`. A select over a long fixed list (currencies) is `searchable`. Relative times
  ("Balances updated 1 day ago") come from `lib/formatters/relative-time`, worded as web words
  them, because Hermes lacks `Intl.RelativeTimeFormat` on some runtimes. Currency names come
  from `lib/formatters/currency-name`, in web's words, because it lacks `Intl.DisplayNames`.

- **Numbers.** Every number is formatted by `formatNumber` (`lib/formatters/number-format.ts`), or by
  the money and percentage helpers built on it; lint refuses `Intl.NumberFormat` elsewhere. Hermes on
  iOS rounds an exact half to the even digit and ignores `roundingMode`, `notation` and `signDisplay`
  without an error, so the helper rounds the digits first, as web does, and takes none of the three.
- **Opening.** The splash stays until the first real screen can be drawn: that screen calls
  `useFirstScreenReady` (`features/root/first-screen.ts`), and the launch cover, the same picture,
  fades into it. No loading page in between. A page whose layout depends on several answers shows
  one placeholder until it has them, with a time limit (`useFirstArrangement`), instead of drawing
  and rearranging. An explanation opens as a `Sheet` over the page, never in its place.
- **Setup steps.** One instruction in a sentence or two, and the button for it. Alternatives and
  asides wait behind "Other options" (`enable-banking-setup-screen.tsx`).

## Rules that are easy to break here

- Every colour, size and space through tokens: spacing `4/8/12/16/24/32/48`, screen padding 16.
- No card around stats, no card inside a card, no wall of bordered boxes.
- One `primary` button per section; amounts stay foreground ink, semantic colour only on a delta
  or a status.
- A missing value is `—`, never `0`; an aggregate that can't be computed honestly says so.
- No `FlatList` inside a `ScrollView`.
- Dark mode is checked for every change, against web's dark screenshots.
