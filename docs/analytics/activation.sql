-- Activation: of the people who signed up in the last 90 days, how many reached each step,
-- by the platform they signed up on and the website page they came from.
-- Each step counts people who also reached the steps before it, in any order after signup.
-- First account within 24h is independent of onboarding and plans, for signups at least 24h old.
-- The first signup across all history fixes attribution and the clock before cohort filtering.
-- Production WonderMoney events only; legacy events without deployment tags are retained.
-- First portfolio sits beside the steps, not in them: a portfolio is not a plan. It counts only
-- from the release that added `first_portfolio_created` (#1293); earlier portfolios are not in it.
-- Week 2 is a `user_active` day 7 to 13 days after signup, counted only for people whose whole
-- week 2 is past and fell after `user_active` began on 2026-11-22 (`week_2_eligible`). Platform
-- is `unknown` for signups before that day too.
WITH
  first_signups AS (
    SELECT
      distinct_id,
      min(timestamp) AS signed_up_at,
      argMin(coalesce(properties.landing_source, '(none)'), timestamp) AS landing_source
    FROM events
    WHERE event = 'signup'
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
      -- `signup` carries no platform: the first `user_active` of the person is the client
      -- that signed them up.
      argMinIf(e.properties.platform, e.timestamp, e.event = 'user_active') AS platform,
      countIf(e.event = 'onboarding_completed') > 0 AS completed_onboarding,
      countIf(e.event = 'first_account_created') > 0 AS has_account,
      countIf(e.event = 'first_account_created'
        AND e.timestamp < s.signed_up_at + INTERVAL 24 HOUR) > 0 AS account_within_24h,
      countIf(e.event IN ('first_budget_created', 'first_goal_created')) > 0 AS has_plan,
      countIf(e.event = 'first_portfolio_created') > 0 AS has_portfolio
    FROM events AS e
    INNER JOIN signups AS s ON e.distinct_id = s.distinct_id
    WHERE e.event IN ('user_active', 'onboarding_completed', 'first_account_created', 'first_budget_created', 'first_goal_created', 'first_portfolio_created')
      AND e.timestamp >= s.signed_up_at
      AND e.timestamp <= now()
      AND coalesce(e.properties.app, 'wondermoney') = 'wondermoney'
      AND coalesce(e.properties.environment, 'production') = 'production'
    GROUP BY distinct_id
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
  coalesce(r.platform, 'unknown') AS platform,
  coalesce(s.landing_source, '(none)') AS landing_source,
  count() AS signups,
  countIf(r.completed_onboarding) AS onboarding_completed,
  countIf(r.has_account) AS first_account,
  countIf(s.account_24h_eligible) AS account_24h_eligible,
  countIf(s.account_24h_eligible AND r.account_within_24h) AS first_account_within_24h,
  countIf(r.has_account AND r.has_plan) AS first_budget_or_goal,
  countIf(r.has_portfolio) AS first_portfolio,
  countIf(s.week_2_eligible) AS week_2_eligible,
  countIf(s.week_2_eligible AND r.has_account AND r.has_plan
    AND s.distinct_id IN (SELECT distinct_id FROM week_two)) AS back_in_week_2
FROM signups AS s
LEFT JOIN reached AS r ON r.distinct_id = s.distinct_id
GROUP BY platform, landing_source
ORDER BY signups DESC
LIMIT 1000
