-- psql, operator-only retained snapshot. See welcome.md for parameters and retention.
\getenv internal_emails ANALYTICS_INTERNAL_EMAILS
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SET LOCAL TIME ZONE 'UTC';

WITH
  -- Same normalisation, domain and plus-tag rules as config/internal-account.ts.
  excluded AS (
    SELECT lower(trim(entry)) AS address
    FROM unnest(string_to_array(:'internal_emails', ',')) AS entry
    WHERE trim(entry) <> ''
  ),
  candidates AS (
    SELECT u.appuser_key, u.created_at AS signup, lower(trim(u.email_address)) AS address,
      u.created_at + interval '168 hours' AS deadline,
      least(:'as_of'::timestamptz, current_timestamp) AS cutoff
    FROM appuser u
    WHERE u.created_at >= :'cohort_start'::timestamptz
      AND u.created_at < :'cohort_end'::timestamptz
      AND u.account_type = 'regular' AND u.record_active
      AND u.deleted_at IS NULL AND u.is_obfuscated IS NULL AND u.analytics_objected_at IS NULL
  ),
  cohort AS (
    SELECT appuser_key, signup, deadline, cutoff
    FROM candidates c
    WHERE signup <= cutoff
      AND address !~ '^(test-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}@wonder[.]money|test[+][a-z0-9][a-z0-9-]*@[^[:space:]@]+)$'
      AND NOT EXISTS (
        SELECT FROM excluded e WHERE e.address IN (
          c.address, substring(c.address FROM '@.*$'),
          split_part(split_part(c.address, '@', 1), '+', 1) || substring(c.address FROM '@.*$')
        )
      )
  ),
  welcomes AS (
    SELECT c.*,
      CASE s.metadata->>'campaign'
        WHEN 'welcome_setup' THEN 'setup'
        WHEN 'welcome_home' THEN 'home'
        ELSE 'unclassified'
      END AS action,
      CASE
        WHEN s.sent_email_key IS NULL AND c.signup < current_timestamp - interval '720 hours' THEN 'outside_retention'
        WHEN s.sent_email_key IS NULL THEN 'missing'
        WHEN s.updated_at > c.cutoff THEN 'unresolved'
        WHEN s.terminal_reason = 'intercepted' OR s.provider_message_ids->>0 LIKE 'log-%' THEN 'intercepted'
        WHEN s.status = 'sent' AND s.provider_outcome = 'accepted' THEN 'accepted'
        WHEN s.status = 'failed' AND s.provider_outcome = 'rejected' THEN 'refused'
        WHEN s.status = 'failed' AND s.terminal_reason = 'send_error' THEN 'send_error'
        WHEN s.status = 'sending' THEN 'unresolved'
        ELSE 'unknown'
      END AS outcome
    FROM cohort c
    -- Unique (appuser_appuser_key, email_type). Keep people without a claim.
    LEFT JOIN sent_email s ON s.appuser_appuser_key = c.appuser_key AND s.email_type = 'welcome:v1'
      AND s.deleted_at IS NULL AND s.sent_at <= c.cutoff
  ),
  owned AS (
    SELECT c.appuser_key, a.account_key, a.tenant_key, a.created_at, c.deadline
    FROM cohort c
    JOIN account a ON a.account_owner_appuser_key = c.appuser_key
    JOIN tenant h ON h.tenant_key = a.tenant_key
    WHERE c.deadline <= c.cutoff AND a.created_at >= c.signup AND a.created_at < c.deadline
      AND a.deleted_at IS NULL AND h.tenant_type = 'regular' AND h.record_active AND h.deleted_at IS NULL
  ),
  first_data AS (
    SELECT a.appuser_key, min(a.created_at) AS first_account,
      min(t.created_at) FILTER (WHERE st.name = 'BOOKED') AS first_booked
    FROM owned a
    LEFT JOIN "transaction" t ON t.account_key = a.account_key AND t.tenant_key = a.tenant_key
      AND t.deleted_at IS NULL AND t.created_at >= a.created_at AND t.created_at < a.deadline
    LEFT JOIN transaction_status st ON st.transaction_status_key = t.transaction_status_key
    GROUP BY a.appuser_key
  ),
  first_trade AS (
    SELECT c.appuser_key, min(f.created_at) AS first_portfolio_transaction
    FROM cohort c
    JOIN portfolio p ON p.portfolio_owner_appuser_key = c.appuser_key
    JOIN tenant h ON h.tenant_key = p.tenant_key
    JOIN financial_transaction f ON f.portfolio_key = p.portfolio_key AND f.tenant_key = p.tenant_key
    WHERE c.deadline <= c.cutoff AND f.created_at >= c.signup AND f.created_at < c.deadline
      AND p.deleted_at IS NULL AND f.deleted_at IS NULL
      AND h.tenant_type = 'regular' AND h.record_active AND h.deleted_at IS NULL
    GROUP BY c.appuser_key
  )
SELECT coalesce(action, 'all') AS action, coalesce(outcome, 'all') AS outcome,
  count(*) AS signups,
  count(*) FILTER (WHERE deadline > cutoff) AS pending_7d,
  count(*) FILTER (WHERE deadline <= cutoff) AS eligible_7d,
  count(first_account) AS first_account_7d,
  count(first_booked) AS first_booked_7d,
  count(least(first_booked, first_portfolio_transaction)) AS activated_7d,
  round(100.0 * count(first_booked) / nullif(count(*) FILTER (WHERE deadline <= cutoff), 0), 2) AS booked_pct
FROM welcomes
LEFT JOIN first_data USING (appuser_key)
LEFT JOIN first_trade USING (appuser_key)
GROUP BY GROUPING SETS ((action, outcome), ())
ORDER BY 1, 2;

COMMIT;
