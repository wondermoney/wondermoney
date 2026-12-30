-- Event evidence of a write by this person: a saved manual entry, a portfolio transaction
-- or an import that wrote rows. Sync events can describe empty accounts. Use
-- activation-postgres.sql for booked bank rows and attribution to the owner in a household.
-- Of the people who signed up in the last 90 days, how many reached each step,
-- by the platform they signed up on and the website page they came from.
-- Each step counts people who also reached the steps before it, in any order after signup.
-- `activated` and the 24h columns stand on their own, whatever the other steps; the 24h ones count
-- only signups at least 24h old.
-- The first signup across all history fixes attribution and the clock before cohort filtering.
-- Production WonderMoney events only; legacy events without deployment tags are retained.
-- First portfolio sits beside the steps, not in them: a portfolio is not a plan. It counts only
-- from the release that added `first_portfolio_created` (#1293); earlier portfolios are not in it.
-- Week 2 is a `user_active` day 7 to 13 days after signup, counted only for people whose whole
-- week 2 is past and fell after `user_active` began on 2026-11-22 (`week_2_eligible`). Platform
-- is `unknown` when neither signup nor activity identifies a client.
WITH
  first_signups AS (
    SELECT
      distinct_id,
      min(timestamp) AS signed_up_at,
      argMin(coalesce(properties.platform, 'unknown'), timestamp) AS signup_platform,
      argMin(coalesce(properties.landing_source, '(none)'), timestamp) AS landing_source
    FROM events
    WHERE {filters.native(null)}
      AND event = 'signup'
      AND coalesce(properties.app, 'wondermoney') = 'wondermoney'
      AND coalesce(properties.environment, 'production') = 'production'
    GROUP BY distinct_id
  ),
  signups AS (
    SELECT
      *,
      signed_up_at + INTERVAL 24 HOUR <= now() AS account_24h_eligible,
      signed_up_at < now() - INTERVAL 14 DAY
        AND signed_up_at + INTERVAL 7 DAY >= toDateTime('2026-11-23 00:00:00') AS week_2_eligible
    FROM first_signups
    WHERE signed_up_at > now() - INTERVAL 90 DAY
      AND signed_up_at <= now()
  ),
  reached AS (
    SELECT
      e.distinct_id AS distinct_id,
      -- Only a fallback for older signups that omitted the platform.
      argMinIf(e.properties.platform, e.timestamp, e.event = 'user_active') AS first_active_platform,
      countIf(e.event = 'onboarding_completed') > 0 AS completed_onboarding,
      countIf(e.event = 'first_account_created') > 0 AS has_account,
      countIf(e.event = 'first_account_created'
        AND e.timestamp < s.signed_up_at + INTERVAL 24 HOUR) > 0 AS account_within_24h,
      countIf(e.event IN ('import_committed', 'portfolio_transaction_created', 'first_manual_transaction_created')) > 0 AS is_activated,
      countIf(e.event IN ('import_committed', 'portfolio_transaction_created', 'first_manual_transaction_created')
        AND e.timestamp < s.signed_up_at + INTERVAL 24 HOUR) > 0 AS activated_in_24h,
      countIf(e.event IN ('first_budget_created', 'first_goal_created')) > 0 AS has_plan,
      countIf(e.event = 'first_portfolio_created') > 0 AS has_portfolio
    FROM events AS e
    INNER JOIN signups AS s ON e.distinct_id = s.distinct_id
    WHERE e.event IN ('user_active', 'onboarding_completed', 'first_account_created', 'first_budget_created', 'first_goal_created', 'first_portfolio_created',
      'import_committed', 'portfolio_transaction_created', 'first_manual_transaction_created')
      AND e.timestamp >= s.signed_up_at
      AND e.timestamp <= now()
      AND coalesce(e.properties.app, 'wondermoney') = 'wondermoney'
      AND coalesce(e.properties.environment, 'production') = 'production'
    GROUP BY e.distinct_id
  ),
  week_two AS (
    SELECT DISTINCT e.distinct_id AS distinct_id
    FROM events AS e
    INNER JOIN signups AS s ON e.distinct_id = s.distinct_id
    WHERE e.event = 'user_active'
      AND coalesce(e.properties.app, 'wondermoney') = 'wondermoney'
      AND coalesce(e.properties.environment, 'production') = 'production'
      AND e.timestamp > now() - INTERVAL 90 DAY
      AND e.timestamp >= s.signed_up_at + INTERVAL 7 DAY
      AND e.timestamp < s.signed_up_at + INTERVAL 14 DAY
  )
SELECT
  coalesce(nullIf(s.signup_platform, 'unknown'), r.first_active_platform, 'unknown') AS platform,
  coalesce(s.landing_source, '(none)') AS landing_source,
  count() AS signups,
  countIf(r.is_activated) AS activated,
  countIf(s.account_24h_eligible AND r.activated_in_24h) AS activated_within_24h,
  countIf(r.completed_onboarding) AS onboarding_completed,
  countIf(r.has_account) AS first_account,
  countIf(s.account_24h_eligible) AS account_24h_eligible,
  countIf(s.account_24h_eligible AND r.account_within_24h) AS first_account_within_24h,
  countIf(r.has_account AND r.has_plan) AS first_budget_or_goal,
  countIf(r.has_portfolio) AS first_portfolio,
  countIf(s.week_2_eligible) AS week_2_eligible,
  countIf(s.week_2_eligible AND s.distinct_id IN (SELECT distinct_id FROM week_two)) AS back_in_week_2,
  countIf(s.week_2_eligible AND r.is_activated) AS activated_week_2_eligible,
  countIf(s.week_2_eligible AND r.is_activated
    AND s.distinct_id IN (SELECT distinct_id FROM week_two)) AS activated_back_in_week_2
FROM signups AS s
LEFT JOIN reached AS r ON r.distinct_id = s.distinct_id
GROUP BY platform, landing_source
ORDER BY signups DESC
LIMIT 1000
