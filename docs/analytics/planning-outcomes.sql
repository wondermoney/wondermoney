-- PostHog SQL. Enable Filter out internal and test users. See planning-outcomes.md.
WITH
  history AS (
    SELECT DISTINCT distinct_id, properties.surface AS client, properties.nudge AS offer,
      timestamp AS at_time, properties.action AS step, properties.choice AS choice
    FROM events
    WHERE {filters.native(null)}
      AND event = 'in_app_nudge_interacted'
      AND properties.app = 'wondermoney' AND properties.environment = 'production'
      AND properties.surface IN ('web', 'mobile')
      AND properties.nudge IN ('budget_overrun', 'goal_contribution')
      AND properties.action IN ('shown', 'clicked', 'completed', 'dismissed')
      AND distinct_id != ''
      AND timestamp >= now() - INTERVAL 90 DAY AND timestamp <= now()
  ),
  exposures AS (
    SELECT *,
      min(CASE WHEN step = 'shown' THEN at_time END)
        OVER (PARTITION BY distinct_id, client, offer) AS first_seen
    FROM history
  ),
  windows AS (
    SELECT *,
      min(CASE WHEN step = 'shown' AND at_time > first_seen THEN at_time
               ELSE first_seen + INTERVAL 30 MINUTE END)
        OVER (PARTITION BY distinct_id, client, offer) AS next_display
    FROM exposures
    WHERE at_time >= first_seen
  ),
  visits AS (
    SELECT *,
      min(CASE WHEN step = 'dismissed' THEN at_time ELSE next_display END)
        OVER (PARTITION BY distinct_id, client, offer) AS stop_at
    FROM windows
    WHERE at_time < next_display
  ),
  outcomes AS (
    SELECT distinct_id, client, offer, first_seen,
      min(CASE WHEN step = 'clicked' AND at_time < stop_at
                AND ((offer = 'budget_overrun' AND choice = 'plan')
                  OR (offer = 'goal_contribution' AND choice IS NULL))
               THEN at_time END) AS editor_at,
      min(CASE WHEN offer = 'budget_overrun' AND step = 'clicked'
                AND choice = 'transactions' AND at_time < stop_at THEN at_time END) AS ledger_at,
      min(CASE WHEN step = 'dismissed' THEN at_time END) AS dismissed_at,
      max(CASE WHEN step = 'completed' AND at_time < stop_at THEN at_time END) AS completed_at
    FROM visits
    GROUP BY distinct_id, client, offer, first_seen
  )
SELECT offer, client,
  count(*) AS exposed,
  count(CASE WHEN first_seen + INTERVAL 30 MINUTE <= now() THEN 1 END) AS mature,
  count(CASE WHEN first_seen + INTERVAL 30 MINUTE <= now() AND editor_at IS NOT NULL THEN 1 END) AS editors,
  count(CASE WHEN first_seen + INTERVAL 30 MINUTE <= now() AND ledger_at IS NOT NULL THEN 1 END) AS transactions,
  count(CASE WHEN first_seen + INTERVAL 30 MINUTE <= now() AND dismissed_at IS NOT NULL THEN 1 END) AS dismissed,
  count(CASE WHEN first_seen + INTERVAL 30 MINUTE <= now() AND completed_at > editor_at THEN 1 END) AS completed
FROM outcomes
GROUP BY offer, client
ORDER BY offer, client
LIMIT 4
