-- PostHog SQL. Enable Filter out internal and test users. See inspection-outcomes.md.
WITH
  history AS (
    SELECT DISTINCT distinct_id, properties.surface AS surface, properties.nudge AS review,
      properties.action AS step, timestamp AS at_time
    FROM events
    WHERE {filters.native(null)}
      AND event = 'in_app_nudge_interacted'
      AND properties.app = 'wondermoney' AND properties.environment = 'production'
      AND properties.surface IN ('web', 'mobile')
      AND properties.nudge IN ('forecast_shortfall', 'recurring_change')
      AND properties.action IN ('shown', 'clicked', 'completed', 'dismissed')
      AND distinct_id != ''
      AND timestamp >= now() - INTERVAL 90 DAY AND timestamp <= now()
  ),
  exposures AS (
    SELECT *,
      min(CASE WHEN step = 'shown' THEN at_time END)
        OVER (PARTITION BY distinct_id, surface, review) AS shown_at
    FROM history
  ),
  visits AS (
    SELECT *,
      min(CASE WHEN step = 'shown' AND at_time > shown_at THEN at_time
               ELSE shown_at + INTERVAL 10 MINUTE END)
        OVER (PARTITION BY distinct_id, surface, review) AS stop_at
    FROM exposures
    WHERE at_time >= shown_at AND at_time < shown_at + INTERVAL 10 MINUTE
  ),
  attempts AS (
    SELECT *,
      min(CASE WHEN step = 'dismissed' THEN at_time END)
        OVER (PARTITION BY distinct_id, surface, review) AS dismissed_at,
      max(CASE WHEN step = 'clicked' THEN at_time END)
        OVER (PARTITION BY distinct_id, surface, review ORDER BY at_time, step
              ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS requested_at
    FROM visits
    WHERE at_time < stop_at
  ),
  people AS (
    SELECT surface, review, distinct_id,
      shown_at + INTERVAL 10 MINUTE <= now() AS mature_window,
      max(CASE WHEN step = 'clicked' AND (dismissed_at IS NULL OR at_time < dismissed_at)
               THEN 1 ELSE 0 END) AS requested,
      max(CASE WHEN step = 'completed' AND at_time > requested_at
               AND at_time < requested_at + INTERVAL 30 SECOND
               AND (dismissed_at IS NULL OR at_time < dismissed_at)
               THEN 1 ELSE 0 END) AS inspected,
      max(CASE WHEN step = 'dismissed' THEN 1 ELSE 0 END) AS dismissed
    FROM attempts
    GROUP BY surface, review, distinct_id, shown_at
  )
SELECT surface, review, count(*) AS exposed,
  count(CASE WHEN mature_window THEN 1 END) AS mature,
  count(CASE WHEN mature_window AND requested = 1 THEN 1 END) AS requests,
  count(CASE WHEN mature_window AND inspected = 1 THEN 1 END) AS inspections,
  count(CASE WHEN mature_window AND dismissed = 1 THEN 1 END) AS dismissals
FROM people
GROUP BY surface, review
ORDER BY surface, review
LIMIT 4
