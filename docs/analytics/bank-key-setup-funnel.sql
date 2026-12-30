-- Enable Banking key setup: per week over the last 12 weeks, the wizard openings and the steps
-- they reached, the people who created a certificate and how many of them activated it or let
-- it lapse, and why activations failed.
-- `started` and the `reached_*` steps come from the apps, only with the person's analytics
-- permission. They count openings, for their trend. The rest come from the server where
-- service analytics are enabled. Each person counts once, in the week of
-- their first certificate in the window, as activated if they activated a key afterwards, and
-- as abandoned if a key lapsed and they never activated one. The failure columns count the
-- person's own attempts, in the week they were made; `automatic_retries` counts the refusals of
-- the retries the apps send on their own for a key created less than 30 minutes earlier (#1591).
-- The `_mobile` columns are the part from the mobile app (the server events' `platform`; a person
-- counts on the platform of their first certificate, an abandoned setup with them); the rest is web,
-- plus the rare personal API token. The apps' own openings and steps carry no platform in the
-- catalogue, so they are not split. Events from before #737 carry no platform and count as web.
-- `activated` counts a key that became active either way: activated under its application ID, or
-- a key pasted in by hand instead (`method = 'pasted'`). `key_pasted` counts, in the week of their
-- first one, the people who pasted a key, with or without a certificate before it; pasted keys
-- recorded nothing before the `method` property existed.
-- `activated_after_retry` counts the first certificate cohort when a manual refusal or unknown
-- application precedes activation, before replacement or lapse. Includes automatic recoveries
-- and switching to a pasted key. Success events cannot distinguish who retried or who saw help.
WITH
  weeks AS (
    SELECT DISTINCT toStartOfWeek(timestamp, 1) AS week
    FROM events
    WHERE {filters.native(null)}
      AND event IN ('bank_key_setup_started', 'bank_key_setup_step_viewed', 'bank_key_certificate_created',
        'bank_key_activation_failed', 'bank_key_activated', 'bank_key_setup_abandoned')
      AND timestamp >= toStartOfWeek(now() - INTERVAL 12 WEEK, 1)
  ),
  wizard AS (
    SELECT
      toStartOfWeek(timestamp, 1) AS week,
      countIf(event = 'bank_key_setup_started') AS started,
      countIf(event = 'bank_key_setup_step_viewed' AND properties.step = 'create_application') AS reached_create_application,
      countIf(event = 'bank_key_setup_step_viewed' AND properties.step = 'activate') AS reached_activate,
      countIf(event = 'bank_key_setup_step_viewed' AND properties.step = 'application_id') AS reached_application_id,
      countIf(event = 'bank_key_setup_step_viewed' AND properties.step = 'done') AS reached_done
    FROM events
    WHERE {filters.native(null)}
      AND event IN ('bank_key_setup_started', 'bank_key_setup_step_viewed')
      AND timestamp >= toStartOfWeek(now() - INTERVAL 12 WEEK, 1)
    GROUP BY week
  ),
  certificates AS (
    SELECT
      distinct_id,
      min(timestamp) AS first_certificate_at,
      argMin(coalesce(properties.platform, 'web'), timestamp) AS platform
    FROM events
    WHERE {filters.native(null)}
      AND event = 'bank_key_certificate_created'
      AND timestamp >= toStartOfWeek(now() - INTERVAL 12 WEEK, 1)
    GROUP BY distinct_id
  ),
  setup_events AS (
    SELECT
      certificates.distinct_id AS distinct_id,
      events.timestamp AS at_time,
      events.event AS kind,
      events.event = 'bank_key_activation_failed'
        AND events.properties.reason IN ('credential_refused', 'application_not_found')
        AND toString(events.properties.automatic) = 'false' AS actionable
    FROM certificates
    INNER JOIN events ON events.distinct_id = certificates.distinct_id
    WHERE events.event IN ('bank_key_activated', 'bank_key_activation_failed', 'bank_key_setup_abandoned', 'bank_key_certificate_created')
      AND events.timestamp >= certificates.first_certificate_at
      AND (events.event != 'bank_key_certificate_created' OR events.timestamp > certificates.first_certificate_at)
  ),
  outcomes AS (
    SELECT
      distinct_id,
      countIf(kind = 'bank_key_activated') > 0 AS activated,
      countIf(kind = 'bank_key_activation_failed') > 0 AS failed,
      countIf(kind = 'bank_key_setup_abandoned') > 0 AS abandoned,
      countIf(actionable) > 0
        AND minIf(at_time, actionable) < minIf(at_time, kind != 'bank_key_activation_failed')
        AND argMinIf(kind, at_time, kind != 'bank_key_activation_failed') = 'bank_key_activated' AS recovered
    FROM setup_events
    GROUP BY distinct_id
  ),
  people AS (
    SELECT
      toStartOfWeek(certificates.first_certificate_at, 1) AS week,
      count() AS certificate_created,
      countIf(certificates.platform = 'mobile') AS certificate_created_mobile,
      countIf(outcomes.activated) AS activated,
      countIf(outcomes.activated AND certificates.platform = 'mobile') AS activated_mobile,
      countIf(outcomes.recovered) AS activated_after_retry,
      countIf(outcomes.recovered AND certificates.platform = 'mobile') AS activated_after_retry_mobile,
      countIf(outcomes.failed) AS failed_at_least_once,
      countIf(outcomes.abandoned AND NOT outcomes.activated) AS abandoned,
      countIf(outcomes.abandoned AND NOT outcomes.activated AND certificates.platform = 'mobile') AS abandoned_mobile
    FROM certificates
    LEFT JOIN outcomes ON outcomes.distinct_id = certificates.distinct_id
    GROUP BY week
  ),
  pasted AS (
    SELECT
      toStartOfWeek(first_pasted_at, 1) AS week,
      count() AS key_pasted,
      countIf(platform = 'mobile') AS key_pasted_mobile
    FROM (
      SELECT distinct_id, min(timestamp) AS first_pasted_at, argMin(coalesce(properties.platform, 'web'), timestamp) AS platform
      FROM events
      WHERE {filters.native(null)}
        AND event = 'bank_key_activated'
        AND properties.method = 'pasted'
        AND timestamp >= toStartOfWeek(now() - INTERVAL 12 WEEK, 1)
      GROUP BY distinct_id
    )
    GROUP BY week
  ),
  failures AS (
    SELECT
      week,
      countIf(NOT automatic) AS activation_failures,
      countIf(NOT automatic AND platform = 'mobile') AS activation_failures_mobile,
      countIf(NOT automatic AND reason = 'application_not_found') AS application_not_found,
      countIf(NOT automatic AND reason = 'application_sandbox') AS application_sandbox,
      countIf(NOT automatic AND reason = 'application_not_activated') AS application_not_activated,
      countIf(NOT automatic AND reason = 'credential_refused') AS credential_refused,
      countIf(NOT automatic AND reason = 'pending_credential_missing') AS pending_credential_missing,
      countIf(NOT automatic AND reason IN ('rate_limited', 'provider_unavailable')) AS provider_unavailable,
      countIf(NOT automatic AND reason = 'unknown') AS unknown,
      countIf(automatic) AS automatic_retries
    FROM (
      SELECT
        toStartOfWeek(timestamp, 1) AS week,
        properties.platform AS platform,
        properties.reason AS reason,
        -- Absent before #1591, when every attempt was the person's own.
        coalesce(toString(properties.automatic), '') = 'true' AS automatic
      FROM events
      WHERE {filters.native(null)}
        AND event = 'bank_key_activation_failed'
        AND timestamp >= toStartOfWeek(now() - INTERVAL 12 WEEK, 1)
    )
    GROUP BY week
  )
SELECT
  weeks.week AS week,
  coalesce(wizard.started, 0) AS started,
  coalesce(wizard.reached_create_application, 0) AS reached_create_application,
  coalesce(wizard.reached_activate, 0) AS reached_activate,
  coalesce(wizard.reached_application_id, 0) AS reached_application_id,
  coalesce(wizard.reached_done, 0) AS reached_done,
  coalesce(people.certificate_created, 0) AS certificate_created,
  coalesce(people.certificate_created_mobile, 0) AS certificate_created_mobile,
  coalesce(people.activated, 0) AS activated,
  coalesce(people.activated_mobile, 0) AS activated_mobile,
  coalesce(people.activated_after_retry, 0) AS activated_after_retry,
  coalesce(people.activated_after_retry_mobile, 0) AS activated_after_retry_mobile,
  coalesce(people.failed_at_least_once, 0) AS failed_at_least_once,
  coalesce(people.abandoned, 0) AS abandoned,
  coalesce(people.abandoned_mobile, 0) AS abandoned_mobile,
  coalesce(pasted.key_pasted, 0) AS key_pasted,
  coalesce(pasted.key_pasted_mobile, 0) AS key_pasted_mobile,
  coalesce(failures.activation_failures, 0) AS activation_failures,
  coalesce(failures.activation_failures_mobile, 0) AS activation_failures_mobile,
  coalesce(failures.application_not_found, 0) AS application_not_found,
  coalesce(failures.application_sandbox, 0) AS application_sandbox,
  coalesce(failures.application_not_activated, 0) AS application_not_activated,
  coalesce(failures.credential_refused, 0) AS credential_refused,
  coalesce(failures.pending_credential_missing, 0) AS pending_credential_missing,
  coalesce(failures.provider_unavailable, 0) AS provider_unavailable,
  coalesce(failures.unknown, 0) AS unknown,
  coalesce(failures.automatic_retries, 0) AS automatic_retries
FROM weeks
LEFT JOIN wizard ON wizard.week = weeks.week
LEFT JOIN people ON people.week = weeks.week
LEFT JOIN pasted ON pasted.week = weeks.week
LEFT JOIN failures ON failures.week = weeks.week
ORDER BY week
LIMIT 1000
