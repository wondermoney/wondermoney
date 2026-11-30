/**
 * The properties every analytics event carries, whichever surface sent it, so the PostHog
 * project's insights can filter by tag instead of by host: other products and the staging
 * servers send into the same project.
 *
 * - `app`: always `wondermoney`.
 * - `surface`: what sent the event. Wider than the catalogue's `ANALYTICS_SURFACES`, which lists
 *   only the surfaces that send catalogue events: the marketing site and the docs site send page
 *   views and their own events.
 * - `environment`: the deployment, from each surface's own environment setting (never its host).
 *
 * The marketing and docs sites do not depend on this package, so they repeat these values; the
 * API, web and mobile take them from here.
 */
export const ANALYTICS_APP = 'wondermoney';

export const ANALYTICS_SOURCE_SURFACES = ['landing', 'docs', 'web', 'mobile', 'server'] as const;
export type AnalyticsSourceSurface = (typeof ANALYTICS_SOURCE_SURFACES)[number];

export const ANALYTICS_ENVIRONMENTS = ['production', 'staging', 'development'] as const;
export type AnalyticsEnvironment = (typeof ANALYTICS_ENVIRONMENTS)[number];

export type AnalyticsSuperProperties = Readonly<{
  app: typeof ANALYTICS_APP;
  environment: AnalyticsEnvironment;
  surface: AnalyticsSourceSurface;
}>;

/**
 * An environment setting's value as one of the three environments: `production` and `staging`
 * as they are, anything else (unset, `development`, `test`, `local`, `preview`) `development`.
 */
export function toAnalyticsEnvironment(value: string | null | undefined): AnalyticsEnvironment {
  const candidate = value?.trim().toLowerCase();
  return candidate === 'production' || candidate === 'staging' ? candidate : 'development';
}

export function analyticsSuperProperties(
  surface: AnalyticsSourceSurface,
  environment: AnalyticsEnvironment,
): AnalyticsSuperProperties {
  return { app: ANALYTICS_APP, environment, surface };
}
