-- PostHog SQL. Enable Filter out internal and test users. See setup-outcomes.md.
-- Independent first-observed trouble and assistance cohorts. Sync provider is unknown.
WITH
  history AS (
    SELECT DISTINCT distinct_id, timestamp AS at_time, event, properties.surface AS client,
      properties.provider AS provider, properties.nudge AS nudge, properties.action AS action,
      properties.choice AS choice, properties.flow AS flow, properties.result AS result,
      toString(properties.final) AS is_final, properties.reason AS reason,
      toString(properties.automatic) AS automatic, properties.kind AS import_kind
    FROM events
    WHERE {filters.native(null)}
      AND properties.app = 'wondermoney' AND properties.environment = 'production'
      AND distinct_id != '' AND timestamp <= now()
      AND ((properties.surface IN ('web', 'mobile')
          AND (event = 'bank_connection_started' OR (event = 'in_app_nudge_interacted'
            AND properties.nudge IN ('bank_app_inactive_notice', 'bank_setup_help', 'waiting_bank_key_card', 'empty_account_actions'))))
        OR (properties.surface = 'server' AND event IN (
          'bank_key_activation_failed', 'bank_key_activated', 'bank_key_certificate_created',
          'bank_key_setup_abandoned', 'bank_connection_failed', 'bank_connection_completed',
          'account_add_sync_failed', 'bank_sync_completed', 'account_sync_succeeded',
          'first_manual_transaction_created', 'import_committed')))
  ),
  anchors AS (
    SELECT distinct_id AS person_ref, client AS surface,
      CASE
        WHEN event = 'bank_key_activation_failed' AND automatic = 'false'
          AND reason IN ('credential_refused', 'application_not_found') THEN 'manual_key_failure'
        WHEN event = 'bank_connection_failed' AND provider = 'simplefin' THEN 'simplefin_failure'
        WHEN event = 'bank_connection_failed' AND provider = 'enable_banking' THEN 'enable_banking_failure'
        WHEN event = 'account_add_sync_failed' AND flow = 'initial-add' AND is_final = 'true'
          AND result IN ('partial', 'failed') THEN 'initial_sync_failure'
        WHEN event = 'in_app_nudge_interacted' AND action = 'shown' THEN nudge
      END AS cohort,
      min(at_time) AS anchor_at
    FROM history
    GROUP BY distinct_id, client, cohort
  ),
  followup AS (
    SELECT a.person_ref AS subject, a.surface AS surface, a.cohort AS cohort, a.anchor_at AS anchor_at,
      h.at_time AS observed_at, h.event AS signal, h.nudge AS nudge, h.action AS action,
      h.choice AS choice, h.client AS client, h.result AS result, h.flow AS flow,
      h.is_final AS is_final, h.import_kind AS import_kind,
      (a.cohort IN ('empty_account_actions', 'initial_sync_failure') AND h.provider IN ('simplefin', 'enable_banking'))
        OR (a.cohort = 'simplefin_failure' AND h.provider = 'simplefin')
        OR (a.cohort IN ('enable_banking_failure', 'bank_app_inactive_notice', 'manual_key_failure', 'bank_setup_help', 'waiting_bank_key_card')
          AND h.provider = 'enable_banking') AS matching_provider,
      min(CASE WHEN a.cohort IN ('bank_setup_help', 'waiting_bank_key_card', 'manual_key_failure')
          AND h.event IN ('bank_key_certificate_created', 'bank_key_setup_abandoned')
        THEN h.at_time ELSE a.anchor_at + INTERVAL 168 HOUR END)
        OVER (PARTITION BY a.person_ref, a.surface, a.cohort) AS stop_at
    FROM anchors AS a INNER JOIN history AS h ON a.person_ref = h.distinct_id
    WHERE a.cohort IS NOT NULL AND a.anchor_at >= now() - INTERVAL 90 DAY
      AND h.at_time >= a.anchor_at AND h.at_time < a.anchor_at + INTERVAL 168 HOUR
  ),
  attempts AS (
    SELECT *, CASE WHEN signal = 'in_app_nudge_interacted' AND nudge = cohort
        AND action = 'clicked' AND client = surface AND observed_at > anchor_at
        AND (cohort != 'bank_app_inactive_notice' OR (client = 'web' AND choice IN ('guide', 'settings')))
      THEN coalesce(choice, 'continue') END AS chosen
    FROM followup
    WHERE observed_at < stop_at OR observed_at = anchor_at
  ),
  people AS (
    SELECT subject, surface, cohort, anchor_at,
      count(CASE WHEN signal = 'in_app_nudge_interacted' AND nudge = cohort
          AND action = 'shown' AND client = surface THEN 1 END) AS views,
      min(CASE WHEN signal = 'in_app_nudge_interacted' AND nudge = 'bank_setup_help'
          AND action = 'shown' AND observed_at > anchor_at THEN observed_at END) AS help_at,
      min(CASE WHEN chosen IS NOT NULL THEN observed_at END) AS clicked_at,
      min(CASE WHEN chosen = 'retry' THEN observed_at END) AS retry_at,
      count(CASE WHEN chosen = 'continue' AND cohort = 'waiting_bank_key_card' THEN 1 END) AS continued,
      count(CASE WHEN chosen = 'guide' THEN 1 END) AS picked_guide,
      count(CASE WHEN chosen = 'settings' THEN 1 END) AS picked_settings,
      count(CASE WHEN chosen = 'existing_key' THEN 1 END) AS existing_key,
      count(CASE WHEN chosen = 'import' THEN 1 END) AS picked_import,
      count(CASE WHEN chosen = 'add' THEN 1 END) AS picked_add,
      count(CASE WHEN chosen = 'connect' THEN 1 END) AS picked_connect,
      min(CASE WHEN signal = 'bank_key_activated' AND observed_at > anchor_at THEN observed_at END) AS activated_at,
      min(CASE WHEN signal = 'bank_connection_started' AND matching_provider AND observed_at > anchor_at THEN observed_at END) AS started_at,
      min(CASE WHEN signal = 'bank_connection_completed' AND matching_provider AND observed_at > anchor_at THEN observed_at END) AS linked_at,
      max(CASE WHEN signal = 'bank_sync_completed' AND flow = 'initial-add' AND result = 'full_success'
          AND is_final = 'true' AND observed_at > anchor_at THEN observed_at END) AS initial_at,
      max(CASE WHEN signal = 'account_sync_succeeded' AND flow = 'scheduled-refresh' AND result = 'full_success'
          AND is_final = 'true' AND observed_at > anchor_at THEN observed_at END) AS refreshed_at,
      max(CASE WHEN observed_at > anchor_at AND (signal = 'first_manual_transaction_created'
          OR (signal = 'import_committed' AND import_kind = 'transactions' AND result IN ('succeeded', 'partial')))
        THEN observed_at END) AS write_at
    FROM attempts
    GROUP BY subject, surface, cohort, anchor_at
  ),
  outcomes AS (
    SELECT *, anchor_at + INTERVAL 168 HOUR <= now() AS mature FROM people
  )
SELECT cohort, surface, count(*) AS observed,
  count(CASE WHEN mature THEN 1 END) AS eligible,
  count(CASE WHEN mature AND views > 1 THEN 1 END) AS repeat_viewers,
  count(CASE WHEN mature AND cohort = 'manual_key_failure' AND help_at IS NOT NULL
    AND (activated_at IS NULL OR help_at < activated_at) THEN 1 END) AS shown_help,
  count(CASE WHEN mature AND clicked_at IS NOT NULL THEN 1 END) AS clicked,
  count(CASE WHEN mature AND continued > 0 THEN 1 END) AS chose_continue,
  count(CASE WHEN mature AND picked_guide > 0 THEN 1 END) AS chose_guide,
  count(CASE WHEN mature AND picked_settings > 0 THEN 1 END) AS chose_settings,
  count(CASE WHEN mature AND existing_key > 0 THEN 1 END) AS chose_existing_key,
  count(CASE WHEN mature AND picked_import > 0 THEN 1 END) AS chose_import,
  count(CASE WHEN mature AND picked_add > 0 THEN 1 END) AS chose_add,
  count(CASE WHEN mature AND picked_connect > 0 THEN 1 END) AS chose_connect,
  count(CASE WHEN mature AND retry_at IS NOT NULL THEN 1 END) AS retried_manually,
  count(CASE WHEN mature AND activated_at IS NOT NULL THEN 1 END) AS key_activated,
  count(CASE WHEN mature AND cohort = 'manual_key_failure' AND activated_at > help_at THEN 1 END) AS activated_after_help,
  count(CASE WHEN mature AND activated_at > retry_at THEN 1 END) AS activated_after_retry,
  count(CASE WHEN mature AND linked_at > activated_at THEN 1 END) AS linked_after_key,
  count(CASE WHEN mature AND linked_at > activated_at AND (initial_at > linked_at OR refreshed_at > linked_at)
    THEN 1 END) AS synced_after_key_and_link,
  count(CASE WHEN mature AND started_at IS NOT NULL THEN 1 END) AS started,
  count(CASE WHEN mature AND linked_at IS NOT NULL THEN 1 END) AS linked,
  count(CASE WHEN mature AND linked_at > started_at THEN 1 END) AS linked_after_start,
  count(CASE WHEN mature AND initial_at > linked_at THEN 1 END) AS initial_after_link,
  count(CASE WHEN mature AND refreshed_at > linked_at THEN 1 END) AS refresh_after_link,
  count(CASE WHEN mature AND (initial_at IS NOT NULL OR refreshed_at IS NOT NULL) THEN 1 END) AS later_full_sync,
  count(CASE WHEN mature AND write_at > clicked_at THEN 1 END) AS write_after_click
FROM outcomes
GROUP BY cohort, surface
ORDER BY cohort, surface
LIMIT 20
