-- Operator-only, aggregate, retained state. See setup-outcomes.md for parameters and limits.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';

WITH
  params AS (
    SELECT :'cohort_start'::timestamptz AS lo, :'cohort_end'::timestamptz AS hi,
           :'as_of'::timestamptz AS cutoff
  ),
  members AS (
    SELECT u.appuser_key, u.created_at, p.*
    FROM appuser u CROSS JOIN params p
    WHERE u.account_type = 'regular' AND u.record_active AND u.deleted_at IS NULL
      AND u.is_obfuscated IS NULL AND u.analytics_objected_at IS NULL AND u.created_at <= p.cutoff
      -- Mirror config/internal-account.ts, with the operator's private list supplied locally.
      AND lower(trim(u.email_address)) !~ '^(test-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}@wonder\.money|test\+[a-z0-9][a-z0-9-]*@[^[:space:]@]+)$'
      AND NOT EXISTS (
        SELECT 1 FROM unnest(string_to_array(:'internal_emails', ',')) AS excluded(entry)
        WHERE lower(trim(entry)) IN (
          lower(trim(u.email_address)), '@' || split_part(lower(trim(u.email_address)), '@', 2),
          regexp_replace(lower(trim(u.email_address)), '\+[^@]*@', '@')
        )
      )
  ),
  first_accounts AS (
    -- Find the first retained account before applying the cohort interval.
    SELECT DISTINCT ON (m.appuser_key) m.*, a.account_key, a.tenant_key, a.created_at AS added
    FROM members m JOIN account a ON a.account_owner_appuser_key = m.appuser_key
    JOIN tenant h ON h.tenant_key = a.tenant_key
    WHERE a.created_at BETWEEN m.created_at AND m.cutoff AND a.deleted_at IS NULL
      AND h.tenant_type = 'regular' AND h.record_active AND h.deleted_at IS NULL
    ORDER BY m.appuser_key, a.created_at, a.account_key
  ),
  booked AS (
    SELECT a.added + interval '168 hours' <= a.cutoff AS mature, first_row.source
    FROM first_accounts a
    LEFT JOIN LATERAL (
      SELECT CASE
        -- transaction-import/imported-transaction.ts (fromFileSql) and the entered-by-hand index.
        WHEN t.enable_banking_transaction_id IS NULL AND t.external_transaction_id IS NULL
          AND t.description_dirty IS NOT NULL AND (t.nordigen_internal_transaction_id IS NULL
            OR t.nordigen_internal_transaction_id = t.internal_transaction_id) THEN 'import'
        WHEN t.enable_banking_transaction_id IS NULL AND t.external_transaction_id IS NULL
          AND t.description_dirty IS NULL AND t.nordigen_internal_transaction_id IS NULL THEN 'manual_like'
        WHEN t.enable_banking_transaction_id IS NOT NULL OR t.nordigen_internal_transaction_id IS NOT NULL
          OR t.external_transaction_id IS NOT NULL THEN 'bank_like'
        ELSE 'other' END AS source
      FROM "transaction" t JOIN transaction_status s ON s.transaction_status_key = t.transaction_status_key
      WHERE t.account_key = a.account_key AND t.tenant_key = a.tenant_key AND t.deleted_at IS NULL
        AND s.name = 'BOOKED' AND t.created_at >= a.added AND t.created_at <= a.cutoff
        AND t.created_at < a.added + interval '168 hours'
      ORDER BY t.created_at, t.transaction_key LIMIT 1
    ) first_row ON true
    WHERE a.added >= a.lo AND a.added < a.hi
  ),
  incidents AS (
    SELECT i.bank_sync_incident_key, m.lo, m.hi, m.cutoff,
      min(x.completed_at) FILTER (WHERE x.final AND x.result IN ('failed', 'partial')) AS failed_at,
      min(x.completed_at) FILTER (WHERE x.final AND x.result = 'full_success') AS first_success
    FROM members m JOIN bank_sync_incident i ON i.appuser_key = m.appuser_key
    JOIN bank_sync_incident_attempt x ON x.bank_sync_incident_key = i.bank_sync_incident_key
    WHERE i.deleted_at IS NULL AND x.deleted_at IS NULL AND i.environment = 'production'
      AND i.flow = 'initial-add' AND x.completed_at <= m.cutoff
    GROUP BY i.bank_sync_incident_key, m.lo, m.hi, m.cutoff
  ),
  recovery AS (
    SELECT failed_at + interval '168 hours' <= cutoff AS mature,
      first_success < failed_at + interval '168 hours' AS succeeded
    FROM incidents i
    WHERE failed_at >= lo AND failed_at < hi AND (first_success IS NULL OR first_success > failed_at)
  )
SELECT count(*) AS first_accounts,
  count(*) FILTER (WHERE mature) AS eligible_accounts,
  count(*) FILTER (WHERE mature AND source IS NOT NULL) AS booked_accounts,
  count(*) FILTER (WHERE mature AND source = 'manual_like') AS manual_like,
  count(*) FILTER (WHERE mature AND source = 'import') AS imported,
  count(*) FILTER (WHERE mature AND source = 'bank_like') AS bank_like,
  count(*) FILTER (WHERE mature AND source = 'other') AS other,
  (SELECT count(*) FROM recovery) AS failed_incidents,
  (SELECT count(*) FROM recovery WHERE mature) AS eligible_incidents,
  (SELECT count(*) FROM recovery WHERE mature AND succeeded) AS recovered_incidents
FROM booked;
COMMIT;
