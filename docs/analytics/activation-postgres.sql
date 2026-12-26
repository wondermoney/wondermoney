-- PostgreSQL / psql, read-only aggregate. Definitions and invocation: activation-reporting.md.
-- Required UTC timestamptz variables: cohort_start (inclusive), cohort_end (exclusive), as_of.
-- Aggregate across households deliberately; no identifiers or financial values are returned.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';

WITH
  parameters AS (
    SELECT
      :'cohort_start'::timestamptz AS cohort_start,
      :'cohort_end'::timestamptz AS cohort_end,
      :'as_of'::timestamptz AS as_of
  ),
  cohort AS (
    SELECT
      u.appuser_key,
      u.created_at AS signed_up_at,
      u.onboarding_completed_at,
      p.as_of
    FROM appuser AS u
    CROSS JOIN parameters AS p
    WHERE u.created_at >= p.cohort_start
      AND u.created_at < p.cohort_end
      AND u.created_at <= p.as_of
      AND u.account_type = 'regular'
      AND u.record_active
      AND u.deleted_at IS NULL
      AND u.is_obfuscated IS NULL
      AND u.analytics_objected_at IS NULL
  ),
  owned_accounts AS (
    SELECT c.appuser_key, a.account_key, a.tenant_key, a.created_at
    FROM cohort AS c
    INNER JOIN account AS a ON a.account_owner_appuser_key = c.appuser_key
    INNER JOIN tenant AS h ON h.tenant_key = a.tenant_key
    WHERE a.created_at >= c.signed_up_at
      AND a.created_at <= c.as_of
      AND a.deleted_at IS NULL
      AND h.tenant_type = 'regular'
      AND h.record_active
      AND h.deleted_at IS NULL
  ),
  first_accounts AS (
    SELECT appuser_key, min(created_at) AS first_account_at
    FROM owned_accounts
    GROUP BY appuser_key
  ),
  first_transactions AS (
    SELECT a.appuser_key, min(t.created_at) AS first_transaction_at
    FROM owned_accounts AS a
    INNER JOIN cohort AS c ON c.appuser_key = a.appuser_key
    INNER JOIN "transaction" AS t
      ON t.account_key = a.account_key AND t.tenant_key = a.tenant_key
    INNER JOIN transaction_status AS status
      ON status.transaction_status_key = t.transaction_status_key AND status.name = 'BOOKED'
    WHERE t.deleted_at IS NULL
      AND t.created_at >= a.created_at
      AND t.created_at <= c.as_of
    GROUP BY a.appuser_key
  ),
  first_trades AS (
    SELECT c.appuser_key, min(f.created_at) AS first_trade_at
    FROM cohort AS c
    INNER JOIN portfolio AS p ON p.portfolio_owner_appuser_key = c.appuser_key
    INNER JOIN tenant AS h ON h.tenant_key = p.tenant_key
    INNER JOIN financial_transaction AS f
      ON f.portfolio_key = p.portfolio_key AND f.tenant_key = p.tenant_key
    WHERE p.deleted_at IS NULL
      AND h.tenant_type = 'regular'
      AND h.record_active
      AND h.deleted_at IS NULL
      AND f.deleted_at IS NULL
      AND f.created_at >= c.signed_up_at
      AND f.created_at <= c.as_of
    GROUP BY c.appuser_key
  ),
  milestones AS (
    SELECT
      c.*,
      c.signed_up_at + INTERVAL '24 hours' <= c.as_of AS eligible_24h,
      c.onboarding_completed_at >= c.signed_up_at
        AND c.onboarding_completed_at <= c.as_of AS completed_onboarding,
      a.first_account_at,
      t.first_transaction_at,
      -- LEAST ignores NULLs: whichever arrived first, or NULL when neither did.
      least(t.first_transaction_at, f.first_trade_at) AS activated_at
    FROM cohort AS c
    LEFT JOIN first_accounts AS a ON a.appuser_key = c.appuser_key
    LEFT JOIN first_transactions AS t ON t.appuser_key = c.appuser_key
    LEFT JOIN first_trades AS f ON f.appuser_key = c.appuser_key
  )
SELECT
  count(*) AS signups,
  count(*) FILTER (WHERE completed_onboarding) AS onboarding_completed,
  count(*) FILTER (WHERE first_account_at IS NOT NULL) AS first_account_observed,
  count(*) FILTER (WHERE first_transaction_at IS NOT NULL) AS first_transaction_observed,
  count(*) FILTER (WHERE eligible_24h) AS eligible_24h,
  count(*) FILTER (WHERE NOT eligible_24h) AS pending_24h,
  count(*) FILTER (WHERE eligible_24h AND completed_onboarding
    AND onboarding_completed_at < signed_up_at + INTERVAL '24 hours') AS onboarding_completed_within_24h,
  count(*) FILTER (WHERE eligible_24h
    AND first_account_at < signed_up_at + INTERVAL '24 hours') AS first_account_within_24h,
  count(*) FILTER (WHERE eligible_24h
    AND first_transaction_at < signed_up_at + INTERVAL '24 hours') AS first_transaction_within_24h,
  round(100.0 * count(*) FILTER (WHERE eligible_24h
    AND first_account_at < signed_up_at + INTERVAL '24 hours')
    / nullif(count(*) FILTER (WHERE eligible_24h), 0), 2) AS first_account_24h_percent,
  round(100.0 * count(*) FILTER (WHERE eligible_24h
    AND first_transaction_at < signed_up_at + INTERVAL '24 hours')
    / nullif(count(*) FILTER (WHERE eligible_24h), 0), 2) AS first_transaction_24h_percent,
  count(*) FILTER (WHERE activated_at IS NOT NULL) AS activated,
  count(*) FILTER (WHERE eligible_24h
    AND activated_at < signed_up_at + INTERVAL '24 hours') AS activated_within_24h,
  round(100.0 * count(*) FILTER (WHERE eligible_24h
    AND activated_at < signed_up_at + INTERVAL '24 hours')
    / nullif(count(*) FILTER (WHERE eligible_24h), 0), 2) AS activated_24h_percent
FROM milestones;

COMMIT;
