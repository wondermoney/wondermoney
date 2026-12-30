-- Count all sends and visits, including anonymous visits. For the rate, match recipients to
-- later visits by campaign and identity in the same Monday-based week. Repeated sends or visits
-- count once per person in the rate. A shared campaign cannot identify an individual message.
-- Opt-outs, a different identity on mobile and visits in a later week can all lower this rate.
-- Opening an email itself is never tracked.
WITH weekly_activity AS (
  SELECT
    toStartOfWeek(timestamp, 1) AS week,
    properties.campaign AS campaign,
    distinct_id,
    countIf(event = 'comms_email_sent') AS sends,
    countIf(event = 'email_link_opened') AS openings,
    minIf(timestamp, event = 'comms_email_sent') AS first_send,
    maxIf(timestamp, event = 'email_link_opened') AS last_opening
  FROM events
  WHERE {filters.native(null)}
    AND event IN ('comms_email_sent', 'email_link_opened')
    AND properties.app = 'wondermoney'
    AND properties.environment = 'production'
    AND timestamp >= toStartOfWeek(now() - INTERVAL 12 WEEK, 1)
  GROUP BY week, campaign, distinct_id
)
SELECT
  week,
  campaign,
  sum(sends) AS emails_sent,
  countIf(sends > 0) AS recipients_sent,
  sum(openings) AS visits,
  countIf(openings > 0) AS people_opened,
  countIf(sends > 0 AND openings > 0 AND last_opening >= first_send) AS recipients_opened,
  round(
    100.0 * countIf(sends > 0 AND openings > 0 AND last_opening >= first_send)
      / nullIf(countIf(sends > 0), 0),
    1
  ) AS link_opened_rate_pct
FROM weekly_activity
GROUP BY week, campaign
ORDER BY week, emails_sent DESC, visits DESC
LIMIT 1000
