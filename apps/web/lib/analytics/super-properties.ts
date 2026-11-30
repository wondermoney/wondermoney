import {
  type AnalyticsEnvironment,
  type AnalyticsSuperProperties,
  analyticsSuperProperties,
} from "@wondermoney/shared/analytics";

import { env } from "@/lib/utils/env";

/**
 * The deployment the web app is, for the `environment` every event carries. The hosted app is
 * deployed to Vercel: production with `--prod`, and staging (develop) and the pull request
 * previews as preview deployments, which talk to the staging API
 * (`.github/workflows/web-staging.yml`, `web-preview.yml`). The self-hosting image runs outside
 * Vercel, so without `NEXT_PUBLIC_VERCEL_ENV` a production build is production.
 */
export function webAnalyticsEnvironment(input: {
  readonly vercelEnv: string | undefined;
  readonly nodeEnv: string | undefined;
}): AnalyticsEnvironment {
  switch (input.vercelEnv) {
    case "production":
      return "production";
    case "preview":
      return "staging";
    case "development":
      return "development";
    default:
      return input.nodeEnv === "production" ? "production" : "development";
  }
}

/** `app`, `surface` and `environment`, added to every web event (AnalyticsInit's `before_send`). */
export function webAnalyticsSuperProperties(): AnalyticsSuperProperties {
  return analyticsSuperProperties(
    "web",
    webAnalyticsEnvironment({
      vercelEnv: env.NEXT_PUBLIC_VERCEL_ENV,
      nodeEnv: process.env.NODE_ENV,
    }),
  );
}
