-- PostHog SQL. Enable Filter out internal and test users. See review-outcomes.md.
-- One exposure per distinct shown timestamp. Keep the two outcomes separate.
WITH
  history AS (
    SELECT DISTINCT distinct_id, timestamp AS at_time,
      properties.surface AS client, properties.nudge AS offer, properties.action AS step
    FROM events
    WHERE {filters.native(null)}
      AND event = 'in_app_nudge_interacted'
      AND properties.app = 'wondermoney' AND properties.environment = 'production'
      AND properties.surface IN ('web', 'mobile')
      AND properties.nudge IN ('weekly_review', 'monthly_review')
      AND properties.action IN ('shown', 'clicked', 'dismissed', 'completed')
      AND distinct_id != ''
      AND timestamp >= now() - INTERVAL 90 DAY AND timestamp <= now()
  ),
  visits AS (
    -- A press can itself establish visibility. Order shown first at that timestamp.
    SELECT distinct_id, client, offer, step, at_time,
      max(CASE WHEN step = 'shown' THEN at_time END) OVER (
        PARTITION BY distinct_id, client, offer
        ORDER BY at_time, CASE WHEN step = 'shown' THEN 0 ELSE 1 END
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
      ) AS shown_at
    FROM history
  ),
  choices AS (
    SELECT distinct_id, client, offer, shown_at,
      min(CASE WHEN step = 'clicked' THEN at_time END) AS clicked_at,
      min(CASE WHEN step = 'dismissed' THEN at_time END) AS dismissed_at,
      max(CASE WHEN step = 'completed' THEN at_time END) AS completed_at
    FROM visits
    WHERE shown_at IS NOT NULL AND at_time < shown_at + INTERVAL 15 MINUTE
    GROUP BY distinct_id, client, offer, shown_at
  ),
  outcomes AS (
    SELECT distinct_id, client, offer,
      shown_at + INTERVAL 15 MINUTE <= now() AS mature,
      clicked_at IS NOT NULL AND (dismissed_at IS NULL OR clicked_at < dismissed_at) AS opened,
      dismissed_at IS NOT NULL AND (clicked_at IS NULL OR dismissed_at < clicked_at) AS dismissed,
      completed_at > clicked_at AND (dismissed_at IS NULL OR completed_at < dismissed_at) AS followed
    FROM choices
  )
SELECT offer, client,
  count(DISTINCT distinct_id) AS observed_people,
  count(*) AS exposures,
  count(CASE WHEN mature THEN 1 END) AS eligible_exposures,
  count(CASE WHEN mature AND opened THEN 1 END) AS clicks,
  count(CASE WHEN mature AND dismissed THEN 1 END) AS dismissals,
  count(CASE WHEN mature AND opened AND followed THEN 1 END) AS follow_through
FROM outcomes
GROUP BY offer, client
ORDER BY offer, client
LIMIT 4
