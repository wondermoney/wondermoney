-- PostHog SQL. Enable Filter out internal and test users. See discovery-outcomes.md.
-- First observed web display per identity and feature. Keep earlier use in the history.
WITH
  history AS (
    SELECT DISTINCT distinct_id, timestamp AS at_time,
      CASE
        WHEN event = 'in_app_nudge_interacted' AND properties.nudge = 'page_tour'
          AND properties.feature IN ('accounts', 'transactions', 'budget_month', 'budget_year')
          THEN properties.feature
        WHEN event = 'in_app_nudge_interacted'
          AND properties.nudge IN ('ai_connections', 'mobile_companion')
          THEN properties.nudge
        WHEN event = 'feature_screen_viewed' AND properties.surface = 'mobile'
          AND properties.screen = 'dashboard' THEN 'mobile_companion'
        WHEN event = 'feature_screen_viewed' AND properties.surface = 'web'
          AND properties.screen = 'settings' THEN 'ai_connections'
        WHEN event = 'feature_screen_viewed'
          AND properties.screen IN ('accounts', 'transactions', 'budget_month', 'budget_year')
          THEN properties.screen
        WHEN event IN ('account_created', 'first_account_created') THEN 'accounts'
        WHEN event = 'first_manual_transaction_created'
          OR (event = 'import_committed' AND properties.kind = 'transactions'
              AND properties.result IN ('succeeded', 'partial')) THEN 'transactions'
        WHEN event IN ('budget_created', 'first_budget_created') THEN 'budget_month'
        WHEN event = 'ai_client_connected' THEN 'ai_connections'
        WHEN event = 'user_active' AND properties.platform = 'mobile' THEN 'mobile_companion'
      END AS topic,
      CASE
        WHEN event = 'in_app_nudge_interacted' THEN properties.action
        WHEN event = 'feature_screen_viewed' THEN 'visit'
        ELSE 'use'
      END AS signal
    FROM events
    WHERE {filters.native(null)}
      AND properties.app = 'wondermoney' AND properties.environment = 'production'
      AND distinct_id != '' AND timestamp <= now()
      AND (
        (properties.surface = 'web' AND event = 'in_app_nudge_interacted'
          AND (properties.action IN ('shown', 'clicked', 'dismissed')
            OR (properties.action = 'completed' AND properties.nudge = 'page_tour')))
        OR (properties.surface IN ('web', 'mobile') AND event = 'feature_screen_viewed')
        OR (properties.surface = 'server' AND event IN (
          'account_created', 'first_account_created', 'first_manual_transaction_created',
          'import_committed', 'budget_created', 'first_budget_created',
          'ai_client_connected', 'user_active'
        ))
      )
  ),
  signals AS (
    SELECT distinct_id, at_time, topic, signal FROM history WHERE topic IS NOT NULL
    UNION ALL
    -- Either budget tour can precede a budget creation. Keep the two rows separate.
    SELECT distinct_id, at_time, 'budget_year' AS topic, signal FROM history
    WHERE topic = 'budget_month' AND signal = 'use'
  ),
  timeline AS (
    SELECT distinct_id, topic, signal, at_time,
      min(CASE WHEN signal = 'shown' THEN at_time END)
        OVER (PARTITION BY distinct_id, topic) AS shown_at
    FROM signals
  ),
  people AS (
    SELECT distinct_id, topic, shown_at,
      min(CASE WHEN signal = 'use' THEN at_time END) AS first_use_at,
      min(CASE WHEN signal = 'use' AND at_time > shown_at THEN at_time END) AS later_use_at,
      max(CASE WHEN signal = 'use' AND at_time > shown_at THEN at_time END) AS last_use_at,
      min(CASE WHEN signal = 'shown' AND at_time > shown_at THEN at_time END) AS repeat_at,
      min(CASE WHEN signal = 'visit' AND at_time > shown_at THEN at_time END) AS visit_at,
      min(CASE WHEN signal = 'clicked' AND at_time > shown_at THEN at_time END) AS click_at,
      min(CASE WHEN signal = 'dismissed' AND at_time > shown_at THEN at_time END) AS dismiss_at,
      min(CASE WHEN signal = 'completed' AND at_time > shown_at THEN at_time END) AS finish_at
    FROM timeline
    WHERE shown_at >= now() - INTERVAL 90 DAY AND at_time < shown_at + INTERVAL 168 HOUR
    GROUP BY distinct_id, topic, shown_at
  ),
  outcomes AS (
    SELECT topic, later_use_at, last_use_at, repeat_at, visit_at, click_at, dismiss_at, finish_at,
      shown_at + INTERVAL 168 HOUR <= now() AS mature_window,
      first_use_at IS NULL OR first_use_at > shown_at AS eligible
    FROM people
  )
SELECT topic,
  count(*) AS exposed,
  count(CASE WHEN mature_window THEN 1 END) AS mature,
  count(CASE WHEN mature_window AND repeat_at IS NOT NULL THEN 1 END) AS shown_again,
  count(CASE WHEN mature_window AND visit_at IS NOT NULL THEN 1 END) AS visited,
  count(CASE WHEN mature_window AND click_at IS NOT NULL THEN 1 END) AS clicked,
  count(CASE WHEN mature_window AND dismiss_at IS NOT NULL THEN 1 END) AS dismissed,
  count(CASE WHEN mature_window AND finish_at IS NOT NULL THEN 1 END) AS completed,
  count(CASE WHEN mature_window AND NOT eligible THEN 1 END) AS prior_use,
  count(CASE WHEN mature_window AND NOT eligible AND later_use_at IS NOT NULL THEN 1 END) AS reused,
  count(CASE WHEN mature_window AND eligible THEN 1 END) AS eligible_first_use,
  count(CASE WHEN mature_window AND eligible AND later_use_at IS NOT NULL THEN 1 END) AS adopted,
  count(CASE WHEN mature_window AND later_use_at IS NULL THEN 1 END) AS no_later_use,
  count(CASE WHEN mature_window AND last_use_at > click_at THEN 1 END) AS used_after_click,
  count(CASE WHEN mature_window AND last_use_at > finish_at THEN 1 END) AS used_after_completion,
  count(CASE WHEN mature_window AND eligible AND click_at IS NOT NULL
    AND (later_use_at IS NULL OR later_use_at > click_at) THEN 1 END) AS eligible_clicked,
  count(CASE WHEN mature_window AND eligible AND later_use_at > click_at THEN 1 END) AS adopted_after_click,
  count(CASE WHEN mature_window AND eligible AND finish_at IS NOT NULL
    AND (later_use_at IS NULL OR later_use_at > finish_at) THEN 1 END) AS eligible_completed,
  count(CASE WHEN mature_window AND eligible AND later_use_at > finish_at THEN 1 END) AS adopted_after_completion
FROM outcomes
GROUP BY topic
ORDER BY topic
LIMIT 10
