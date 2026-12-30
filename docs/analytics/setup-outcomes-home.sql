-- PostHog SQL. Enable Filter out internal and test users. See setup-outcomes.md.
-- First observed offer per identity, client, presentation and available path.
WITH
  history AS (
    SELECT DISTINCT distinct_id, timestamp AS at_time, event,
      properties.surface AS client, properties.presentation AS layout_kind,
      toString(properties.choices) AS offered, properties.choice AS selected_path,
      properties.method AS account_method, properties.kind AS import_kind,
      properties.provider AS provider, properties.result AS result,
      properties.flow AS flow, toString(properties.final) AS is_final
    FROM events
    WHERE {filters.native(null)}
      AND properties.app = 'wondermoney' AND properties.environment = 'production'
      AND distinct_id != '' AND timestamp <= now()
      AND ((properties.surface IN ('web', 'mobile')
            AND properties.presentation IN ('suggested', 'list')
            AND event IN ('first_account_choices_viewed', 'first_account_choice_selected'))
        OR (properties.surface = 'server' AND event IN (
          'first_account_created', 'first_manual_transaction_created', 'import_committed',
          'bank_connection_completed', 'bank_sync_completed', 'account_sync_succeeded')))
  ),
  offers AS (
    SELECT h.distinct_id AS person_ref, h.client AS surface, h.layout_kind AS presentation,
      paths.route AS choice, min(h.at_time) AS viewed_at
    FROM history AS h
    CROSS JOIN (SELECT 'manual' AS route UNION ALL SELECT 'import' AS route UNION ALL SELECT 'bank' AS route) AS paths
    WHERE h.event = 'first_account_choices_viewed'
      AND has(JSONExtractArrayRaw(h.offered), concat('"', paths.route, '"'))
    GROUP BY h.distinct_id, h.client, h.layout_kind, paths.route
  ),
  timeline AS (
    SELECT o.surface AS surface, o.presentation AS presentation, o.choice AS choice,
      o.viewed_at AS viewed_at, h.*,
      min(CASE WHEN h.event = 'first_account_created' THEN h.at_time END)
        OVER (PARTITION BY h.distinct_id, o.surface, o.presentation, o.choice) AS account_at,
      min(CASE WHEN h.event = 'first_account_choice_selected' AND h.client = o.surface
            AND h.layout_kind = o.presentation AND h.selected_path = o.choice
            AND h.at_time > o.viewed_at THEN h.at_time END)
        OVER (PARTITION BY h.distinct_id, o.surface, o.presentation, o.choice) AS selected_at
    FROM offers AS o INNER JOIN history AS h ON o.person_ref = h.distinct_id
    WHERE o.viewed_at >= now() - INTERVAL 90 DAY AND h.at_time < o.viewed_at + INTERVAL 168 HOUR
  ),
  people AS (
    SELECT surface, presentation, choice, distinct_id, viewed_at, selected_at, account_at,
      count(CASE WHEN event = 'first_account_choices_viewed' AND client = surface
          AND layout_kind = presentation AND has(JSONExtractArrayRaw(offered), concat('"', choice, '"'))
        THEN 1 END) AS views,
      count(CASE WHEN event = 'first_account_choice_selected' AND client = surface
          AND layout_kind = presentation AND selected_path = choice AND at_time > viewed_at
          AND (account_at IS NULL OR at_time < account_at) THEN 1 END) AS presses,
      min(CASE WHEN event = 'first_account_created' AND at_time = account_at THEN account_method END) AS method,
      min(CASE WHEN event = 'first_manual_transaction_created' AND at_time > account_at THEN at_time END) AS manual_at,
      min(CASE WHEN event = 'import_committed' AND import_kind = 'transactions'
          AND result IN ('succeeded', 'partial') AND at_time > account_at THEN at_time END) AS imported_at,
      min(CASE WHEN event = 'bank_connection_completed' AND provider IN ('simplefin', 'enable_banking')
          AND at_time > selected_at THEN at_time END) AS linked_at,
      max(CASE WHEN result = 'full_success' AND is_final = 'true' AND at_time > account_at
          AND ((event = 'bank_sync_completed' AND flow = 'initial-add')
            OR (event = 'account_sync_succeeded' AND flow = 'scheduled-refresh')) THEN at_time END) AS synced_at
    FROM timeline
    WHERE account_at IS NULL OR account_at > viewed_at
    GROUP BY surface, presentation, choice, distinct_id, viewed_at, selected_at, account_at
  ),
  outcomes AS (
    SELECT *, viewed_at + INTERVAL 168 HOUR <= now() AS mature,
      selected_at IS NOT NULL AND (account_at IS NULL OR selected_at < account_at) AS picked
    FROM people
  )
SELECT surface, presentation, choice,
  count(*) AS exposed,
  count(CASE WHEN mature THEN 1 END) AS eligible,
  count(CASE WHEN mature AND views > 1 THEN 1 END) AS repeat_viewers,
  count(CASE WHEN mature AND presses > 1 THEN 1 END) AS repeat_selectors,
  count(CASE WHEN mature AND picked THEN 1 END) AS selected,
  count(CASE WHEN mature AND picked AND account_at IS NOT NULL THEN 1 END) AS created,
  count(CASE WHEN mature AND picked AND method = 'manual' THEN 1 END) AS created_manual,
  count(CASE WHEN mature AND picked AND method = 'import' THEN 1 END) AS created_import,
  count(CASE WHEN mature AND picked AND method = 'bank_connection' THEN 1 END) AS created_bank,
  count(CASE WHEN mature AND picked AND manual_at IS NOT NULL THEN 1 END) AS saved_manual,
  count(CASE WHEN mature AND picked AND imported_at IS NOT NULL THEN 1 END) AS imported,
  count(CASE WHEN mature AND picked AND linked_at IS NOT NULL THEN 1 END) AS linked,
  count(CASE WHEN mature AND picked AND synced_at > linked_at THEN 1 END) AS synced_after_link_and_account
FROM outcomes
GROUP BY surface, presentation, choice
ORDER BY surface, presentation, choice
LIMIT 20
