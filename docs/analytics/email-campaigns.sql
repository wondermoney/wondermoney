-- Visits by email campaign: per week and optional email, the times the web app was opened from a
-- link in that email, and the people who did, over the last 12 weeks.
-- `email_link_opened` comes from the web app, unless the person turned usage analytics off, once
-- the linked page opens: someone who stops at the sign-in page is not counted. The emails sent are
-- not in PostHog, so this shows which emails bring people back, never a click rate.
SELECT
  toStartOfWeek(timestamp, 1) AS week,
  properties.campaign AS campaign,
  count() AS visits,
  count(DISTINCT distinct_id) AS people
FROM events
WHERE event = 'email_link_opened'
  AND properties.app = 'wondermoney'
  AND properties.environment = 'production'
  AND timestamp >= toStartOfWeek(now() - INTERVAL 12 WEEK, 1)
GROUP BY week, campaign
ORDER BY week, visits DESC
LIMIT 1000
