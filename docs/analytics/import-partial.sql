-- Partial imports by main failure class, over the last 12 weeks. import_committed comes from the
-- server, once per import that wrote at least one row. failed_rows is a range, and both properties
-- are absent from imports committed before the release that added them (shown as 'unavailable').
SELECT
  properties.kind AS kind,
  properties.format AS format,
  coalesce(properties.failure_class, 'unavailable') AS failure_class,
  coalesce(properties.failed_rows, 'unavailable') AS failed_rows,
  count() AS imports
FROM events
WHERE {filters.native(null)}
  AND event = 'import_committed'
  AND properties.result = 'partial'
  AND timestamp >= toStartOfWeek(now() - INTERVAL 12 WEEK, 1)
GROUP BY kind, format, failure_class, failed_rows
ORDER BY imports DESC
LIMIT 1000
