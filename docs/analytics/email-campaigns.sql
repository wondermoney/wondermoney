-- Email campaign performance: per week and optional email campaign, the emails accepted by the
-- provider (`comms_email_sent`, server service event), the app openings from links in that email
-- (`email_link_opened`, web and mobile behavioural event), and the send-to-link-opened rate over
-- the last 12 weeks.
-- `comms_email_sent` counts every hosted account that has not objected to service analytics;
-- `email_link_opened` counts visits unless the person turned usage analytics off, so the ratio is
-- a lower bound on link clicks. Opening an email itself is never tracked.
SELECT
  toStartOfWeek(timestamp, 1) AS week,
  properties.campaign AS campaign,
  countIf(event = 'comms_email_sent') AS emails_sent,
  count(DISTINCT if(event = 'comms_email_sent', distinct_id, NULL)) AS recipients_sent,
  countIf(event = 'email_link_opened') AS visits,
  count(DISTINCT if(event = 'email_link_opened', distinct_id, NULL)) AS people_opened,
  if(
    count(DISTINCT if(event = 'comms_email_sent', distinct_id, NULL)) > 0,
    round(
      100.0
        * count(DISTINCT if(event = 'email_link_opened', distinct_id, NULL))
        / count(DISTINCT if(event = 'comms_email_sent', distinct_id, NULL)),
      1
    ),
    NULL
  ) AS link_opened_rate_pct
FROM events
WHERE event IN ('comms_email_sent', 'email_link_opened')
  AND properties.app = 'wondermoney'
  AND properties.environment = 'production'
  AND timestamp >= toStartOfWeek(now() - INTERVAL 12 WEEK, 1)
GROUP BY week, campaign
ORDER BY week, emails_sent DESC, visits DESC
LIMIT 1000
