# The analytics event catalogue

`catalogue.ts` lists every product analytics event WonderMoney sends, from the API, the web
app and the mobile app. The clients are typed by it, so an event or property that is not in it
does not compile; `docs/analytics-events.md` is generated from it. Epic #628 has the reasoning.

## Adding or changing an event

Edit `catalogue.ts` in a pull request, then regenerate the page:

```bash
pnpm --filter @wondermoney/shared analytics-events
```

`tests/analytics/` checks every entry against the rules below, and fails when the page is stale.
Renaming or removing an event adds its old name to `legacy-names.ts`, which the page lists, so
an insight across the change can combine the two.

## The rules

- **An event answers a question**: activation, retention, bank connection health or imports
  (`question`). An event no question needs is not added.
- **Names are `thing_happened`**: snake_case, ending in a past tense (`budget_created`,
  `bank_connection_failed`). Never named after the interface: no `_modal`, `_button`,
  `_table`, `_row`, `_clicked`, `_tab` or `_page`.
- **Properties are a fixed list of values, a boolean or a count.** Never a database
  identifier, an email, a name, an amount or a balance, free text, a path or an object. A
  property name ending in `id`, `key` or `ids`, or naming an email, name, amount or balance,
  fails the tests. The one exception is a `code`: a short value matching a pattern, for a closed
  list kept outside this package (`landing_source`, the website's page ids). The tests list the
  properties allowed one. A choice of several is an `enum_list`: distinct values from a fixed
  list, at most `maxItems` of them (`goals` on `onboarding_goals_selected`).
- **Person properties are declared, never set ad hoc.** An event may copy one of its own
  properties onto the person (`personProperties`); `analyticsPersonProperties` is the only way a
  surface reads them, and web and mobile set them only on a person identified by their account.
- **Facts on the server, intent in the client.** Anything the API commits (an account, a
  budget, a goal, an import, a bank connection) is a `service` event sent from `server`. A
  client sends only what the server can't see: a screen viewed, a flow started, abandoned or
  failed before it reached the API. `onboarding_goals_selected` is the exception, by the
  maintainer's decision on #1640: the clients send it, so the answer joins their usage events.
- **The tier follows the surface**: `server` events are `service`, `web` and `mobile` events
  are `behavioural`. One event is never both.
- The same step on web and mobile is one event with both surfaces, so a question can be
  answered across platforms.

## Where it is used

| Surface | Boundary                                                                           |
| ------- | ---------------------------------------------------------------------------------- |
| Web     | `apps/web/lib/analytics/track.ts`; a lint rule bans `posthog.capture` elsewhere    |
| Mobile  | `apps/mobile/src/lib/telemetry/analytics.ts` (`apps/mobile/docs/telemetry-adr.md`) |
| API     | `services/analytics/service-events.service.ts`; the outbox refuses anything else   |
