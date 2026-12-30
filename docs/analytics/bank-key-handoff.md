# Bank key setup after a mobile request

Of the people who ask to [finish setup on a computer](../user-journeys.md#bank-key-setup-link),
how many open setup from the email after signing in, then activate a key?

[`bank-key-handoff.sql`](bank-key-handoff.sql) is a standalone, read-only PostHog query. It
returns one row of people counts. The [certificate funnel](bank-key-setup-funnel.sql) groups
people by certificate creation. This report also includes people who never create one.

## Reading the counts

| Column | People counted once |
|---|---|
| `requesters` | First observed accepted request in the past 90 days through query time, with no observed activation at or before that request. |
| `mature` | Requesters with 168 hours of follow-up. Younger requests contribute only to `requesters`, even when setup finished early. |
| `opened` | Mature requesters with a matching signed-in web open before activation or the end of the attempt. |
| `activated` | Mature requesters who activated a key during the attempt, including those with no observed open. |
| `activated_after_open` | Mature requesters with both events in strict request → open → activation order. |

Use `activated_after_open / mature` for the whole observed path or divide by `opened` for
completion among observed opens. Leave a rate undefined if its denominator is zero.
`activated - activated_after_open` gives activations without a preceding observed open.

## How events match

- The server records `bank_key_setup_link_requested` before it attempts to send email.
  A rate-limited request produces no event. Acceptance proves neither sending nor delivery.
  The event represents the mobile action and carries the requested step, with no platform field.
- Match only the same signed-in analytics identity (`distinct_id`) and use event timestamps.
  The first request across available tagged history starts one attempt. Repeats never restart
  the clock. Each requested step can match a later `bank_key_setup_link_opened` for that step,
  even after another request. A step view or a generic email visit cannot supply an open.
  Repeated opens count once. There is no way to tell which copy of a link someone used.
- Follow the attempt for seven days, excluding the exact endpoint. Stop earlier at the first
  `bank_key_setup_abandoned` (observed lapse) or replacement certificate, excluding events tied
  with that stop. A `bank_key_certificate_created` replaces a certificate if the previous one
  was created less than 168 hours before the request or during the attempt. The first
  certificate can therefore be created after opening setup. This approximates the pending
  key's seven-day lifetime. Missing events and the daily lapse sweep can obscure the boundary.
- The first `bank_key_activated` counts whether generated or pasted, on any client. A later
  activation cannot rescue an earlier out-of-order sequence. An open tied with activation
  cannot establish order. Duplicate events at the same time and step collapse before counting.

## Coverage and privacy

Use **Filter out internal and test users** with the project's maintained exclusions, including
legacy test accounts. Clear other property filters. The [native filter](https://github.com/PostHog/posthog/blob/master/posthog/hogql/filters.py)
`{filters.native(null)}` applies project filters without truncating earlier history to a date
picker. Verify the exclusions in [#2245](https://github.com/wondermoney/wondermoney/issues/2245)
before interpreting results. Never put a list of people into the query.

Only tagged WonderMoney production events from the expected surfaces qualify. Server events
depend on service analytics and respect account objections. The signed-in web open also needs
usage analytics and a matching identity. Consent changes, blockers, late events, a different
account or an older client can leave gaps. An unobserved open does not establish abandonment.
A web browser may be on a phone. Neither an open nor later activation proves a device switch,
the device used to finish, or that the email caused activation.

## Local validation

From the repository root with Node 26, run

```sh
node --test docs/analytics/bank-key-handoff.test.mjs
```

The test executes the SQL in memory with SQLite and synthetic histories. It supplies a fixed
clock, converts intervals to milliseconds, flattens event properties and substitutes a fixture
flag for the project filter. It checks the complete aggregate row, including empty input.
It cannot verify the hosted filter configuration or PostHog's SQL parser.
