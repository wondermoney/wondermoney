-- PostHog SQL. Enable the project's test account filter and clear other property filters.
-- First observed mobile link request in the last 90 days, excluding prior activations.
-- Only mature requesters contribute outcomes. See bank-key-handoff.md for attribution.
WITH
  history AS (
    SELECT DISTINCT distinct_id, timestamp AS at_time, event, properties.step AS step
    FROM events
    WHERE {filters.native(null)}
      AND properties.app = 'wondermoney'
      AND properties.environment = 'production'
      AND distinct_id != ''
      AND timestamp <= now()
      AND (
        (properties.surface = 'server' AND event IN (
          'bank_key_certificate_created', 'bank_key_setup_abandoned', 'bank_key_activated'
        ))
        OR (properties.step IN ('sign_in', 'create_application', 'activate', 'application_id')
          AND ((properties.surface = 'server' AND event = 'bank_key_setup_link_requested')
            OR (properties.surface = 'web' AND event = 'bank_key_setup_link_opened')))
      )
  ),
  timeline AS (
    -- Read history before selecting the cohort so retries cannot move the first request.
    SELECT
      distinct_id, event, at_time,
      min(CASE WHEN event = 'bank_key_setup_link_requested' THEN at_time END)
        OVER (PARTITION BY distinct_id) AS requested_at,
      min(CASE WHEN event = 'bank_key_setup_link_requested' THEN at_time END)
        OVER (PARTITION BY distinct_id, step) AS step_requested_at,
      max(CASE WHEN event = 'bank_key_certificate_created' THEN at_time END)
        OVER (PARTITION BY distinct_id ORDER BY at_time
              ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS previous_certificate_at
    FROM history
  ),
  milestones AS (
    SELECT
      distinct_id, requested_at,
      min(CASE WHEN event = 'bank_key_setup_link_opened' AND at_time > step_requested_at
               THEN at_time END) AS opened_at,
      min(CASE WHEN event = 'bank_key_activated' THEN at_time END) AS activated_at,
      -- Generating the first certificate is normal progress. A new one supersedes a
      -- certificate still pending at the request or created during this attempt.
      min(CASE WHEN at_time >= requested_at AND (
            event = 'bank_key_setup_abandoned'
            OR (event = 'bank_key_certificate_created'
                AND previous_certificate_at + INTERVAL 168 HOUR > requested_at)
          ) THEN at_time ELSE requested_at + INTERVAL 168 HOUR END) AS stop_at
    FROM timeline
    WHERE requested_at >= now() - INTERVAL 90 DAY
      AND at_time < requested_at + INTERVAL 168 HOUR
    GROUP BY distinct_id, requested_at
  ),
  outcomes AS (
    SELECT
      requested_at + INTERVAL 168 HOUR <= now() AS mature_window,
      opened_at < stop_at AND (activated_at IS NULL OR opened_at < activated_at) AS saw_open,
      activated_at < stop_at AS saw_activation
    FROM milestones
    WHERE activated_at IS NULL OR activated_at > requested_at
  )
SELECT
  count(*) AS requesters,
  count(CASE WHEN mature_window THEN 1 END) AS mature,
  count(CASE WHEN mature_window AND saw_open THEN 1 END) AS opened,
  count(CASE WHEN mature_window AND saw_activation THEN 1 END) AS activated,
  count(CASE WHEN mature_window AND saw_open AND saw_activation THEN 1 END) AS activated_after_open
FROM outcomes
LIMIT 1
