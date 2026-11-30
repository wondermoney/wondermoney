import { z } from 'zod';

/**
 * `PUT /v1/user/me/service-analytics`: the person's two switches, either or both. `enabled` is
 * analytics (the API's service events and the apps' usage events), `crashReportsEnabled` the apps'
 * crash reports.
 */
export const putServiceAnalyticsSchema = z.object({
  body: z.object({
    crashReportsEnabled: z.boolean().optional(),
    enabled: z.boolean().optional(),
  }).strict().refine((body) => body.enabled !== undefined || body.crashReportsEnabled !== undefined, {
    message: 'enabled or crashReportsEnabled is required',
  }),
});
