-- Statement diagnostics (additive catalogue revision, December 2026). Alongside imports.sql:
-- phase/reason are optional and the legacy step is unchanged. Older clients and portfolio/
-- review producers have no phase; their old upload errors cannot be reconstructed or attributed
-- to storage. Run this as a separate breakdown, filtered to actual import_failed events so
-- success events do not acquire a misleading unknown reason. Counts are attempts, not sessions.
SELECT
  coalesce(properties.surface, 'unknown') AS surface,
  properties.kind AS kind,
  coalesce(properties.format, 'unknown') AS format,
  coalesce(properties.phase, 'legacy_or_other') AS phase,
  coalesce(properties.reason, 'unavailable') AS reason,
  count() AS failures
FROM events
WHERE event = 'import_failed'
  AND timestamp >= toStartOfWeek(now() - INTERVAL 12 WEEK, 1)
GROUP BY surface, kind, format, phase, reason
ORDER BY failures DESC
LIMIT 1000
