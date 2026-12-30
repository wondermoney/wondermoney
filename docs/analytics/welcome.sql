-- PostHog SQL. Filter out internal and test users. See welcome.md.
-- First signed-in visit and subsequent observable milestones before day seven.
WITH
  history AS (
    SELECT DISTINCT distinct_id, timestamp AS at_time, event,
      CASE WHEN event = 'email_link_opened' THEN properties.campaign END AS action
    FROM events
    WHERE {filters.native(null)}
      AND properties.app = 'wondermoney' AND properties.environment = 'production'
      AND distinct_id != '' AND timestamp <= now()
      AND (
        (properties.surface = 'server' AND event IN (
          'signup', 'first_account_created', 'first_manual_transaction_created',
          'import_committed', 'portfolio_transaction_created'
        ))
        OR (properties.surface = 'web' AND event = 'email_link_opened'
          AND properties.campaign IN ('welcome_setup', 'welcome_home'))
      )
  ),
  timeline AS (
    SELECT *,
      min(CASE WHEN event = 'signup' THEN at_time END) OVER (PARTITION BY distinct_id) AS signed_up
    FROM history
  ),
  people AS (
    SELECT distinct_id, signed_up,
      min(action) AS campaign,
      min(CASE WHEN event = 'email_link_opened' THEN at_time END) AS first_visit,
      count(CASE WHEN event = 'email_link_opened' THEN 1 END) AS visits,
      min(CASE WHEN event = 'first_account_created' THEN at_time END) AS first_account,
      min(CASE WHEN event IN ('first_manual_transaction_created', 'import_committed',
        'portfolio_transaction_created') THEN at_time END) AS first_write
    FROM timeline
    WHERE signed_up >= now() - INTERVAL 90 DAY
      AND at_time >= signed_up AND at_time < signed_up + INTERVAL 168 HOUR
    GROUP BY distinct_id, signed_up
    HAVING count(DISTINCT action) = 1
  ),
  observed AS (
    SELECT *, signed_up + INTERVAL 168 HOUR <= now() AS mature
    FROM people
  )
SELECT campaign,
  count(*) AS visitors,
  count(CASE WHEN mature THEN 1 END) AS mature_visitors,
  sum(CASE WHEN mature THEN visits ELSE 0 END) AS mature_visits,
  count(CASE WHEN mature AND visits > 1 THEN 1 END) AS returning_visitors,
  count(CASE WHEN mature AND (first_account IS NULL OR first_account > first_visit) THEN 1 END) AS eligible_account,
  count(CASE WHEN mature AND first_account > first_visit THEN 1 END) AS subsequent_account,
  count(CASE WHEN mature AND (first_write IS NULL OR first_write > first_visit) THEN 1 END) AS eligible_write,
  count(CASE WHEN mature AND first_write > first_visit THEN 1 END) AS subsequent_write
FROM observed
GROUP BY campaign
ORDER BY campaign
LIMIT 2
