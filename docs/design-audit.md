# WonderMoney design audit

29 December 2026

The clearest problem showed up on a 375px phone. The transaction example pushed the first action below the sample, and the amount and balance sat beyond the visible columns. The action now follows the explanation. Each sample row keeps all six values in view, with labels beside the data they describe.

Two questions guided the review. Following Don Norman's *The Design of Everyday Things*, can someone tell what a control does and see what changed after using it? Following Steve Krug's *Don't Make Me Think*, can someone scanning the page find the next step without reading the whole thing?

## What changed

| Area | Finding | Decision |
| --- | --- | --- |
| Page edges | The app, demo and example layouts calculated their margins separately. | One capped column includes its gutters. Titles, leads and ledger edges start at 16px on narrow screens and 32px beside the sidebar. |
| Grouping | A button's own gap and an icon's extra margin doubled the space between related elements. Similar sections had 32px or 40px gaps. | The button owns the 8px gap. Leave 16px within a data card and 24px in standalone cards. Separate sections by 32px on phones and 48px in wider detail layouts. |
| Borders | Heavy native section rules competed with totals. Some samples repeated the card border inside a second card. | Give a group one frame. Use a neutral 1px or 1pt line to separate its content. Keep a stronger stroke for editable fields. |
| Feedback | Prefixes and trailing actions changed the field inset. Focus could shift native row contents. | Use the same inset for plain and grouped fields. Draw focus without resizing the field. Keep errors visible on hover and focus. |
| Empty and loading states | Sample rows could look actionable, and loading placeholders had different proportions from the content. | Put the real action first, label the sample, and keep the figure and chart dimensions in the loading state. |
| Typography and icons | Onboarding and portfolio labels introduced intermediate text sizes. Shared icons had inconsistent visual weight. | Keep Geist and Geist Mono. Use the approved 14px helper and 12px label roles. Shared Lucide icons use 14px or 16px at stroke 2, and 20px at 1.75. Preserve native symbols, the bottom bar's active weight, category artwork and brand marks. |
| Public pages and email | The docs homepage nested borders and used several radii. Calculator choices and email panels used slightly different insets. | Align help links with their headings, use 8px between calculator choices, and share the email frame, action, panel and footer styles. Keep the 3px email accent. |

## Scope and evidence

The source inventory covered 1,608 non-test TSX, Astro and CSS files in the web, mobile, landing, documentation and email source trees, followed by a review of shared tokens, templates and component behavior. Counts below are search results. They include intentional geometry, and a single component can account for many occurrences.

| Source check | Before | After |
| --- | ---: | ---: |
| Web margin, padding and gap utilities outside the documented scale | 416 | 130 |
| Web arbitrary font-size utilities | 16 | 6 |
| Mobile references to the 20pt and 40pt spacing steps in TSX | 66 | 2 |

The two remaining mobile references size a chart label and a loading placeholder. Web exceptions include safe-area clearance, optical alignment, list indentation and small badges. The remaining custom type sizes include initials, chart lettering, calendar weekdays and import step numbers. The review left those sizes in place. Marketing illustrations and editorial layouts keep their own proportions.

### Checks for future changes

1. At 375, 768, 1280 and 1440px, check both themes. Compare the left edges of the title, lead, ruled section and first ledger cell. Keep a boxed table's footer aligned with its cells.
2. Read a transaction sample at phone width. Confirm that each value has a visible label, totals remain readable and the action precedes the sample. Repeat with longer translated labels.
3. Use the keyboard to open a sheet and a select. Check the focus indicator, press Escape and confirm that focus returns to the opener. Compare plain, adorned, disabled and invalid fields.
4. Delay a data request. Check that the loading figure reserves one line at the same size as the final figure. Check that the last row clears navigation and the safe area.

The product browser pass used synthetic data in Chromium. It covered 17 English routes or states at four widths in both themes and six phone views in each of French, Italian, Portuguese and Spanish. Separate checks covered the four docs locales and two calculators. Email previews were rendered locally and checked for overflow at 375px and 768px. Native validation used component tests and type checks. Device rendering, real inboxes and every populated or error state remain outside that visual coverage.

## Implementation references

- [Web layout, fields, icon roles and preview tables](../apps/web/DESIGN.md)
- [Native spacing and focus](../apps/mobile/DESIGN.md) and [component parity](../apps/mobile/src/components/ui/PARITY.md)
- [Calculator controls](../apps/landing/DESIGN.md)
- [Shared email styles](../packages/react-email/src/components/email-styles.ts)
