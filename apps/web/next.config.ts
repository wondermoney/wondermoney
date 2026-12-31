// This file sets a custom webpack configuration to use your Next.js app with Sentry.
// https://nextjs.org/docs/api-reference/next.config.js/introduction
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import { execSync } from "node:child_process";

import type { SentryBuildOptions } from "@sentry/nextjs/config";
import { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import path from "path";

import { securityHeaders } from "./lib/security/security-headers";
import { isSentryEnabled } from "./lib/utils/sentry-enabled";

const withBundleAnalyzer = require("@next/bundle-analyzer")({
  enabled: process.env.ANALYZE === "true",
});

const withNextIntl = createNextIntlPlugin();

/**
 * The version shown in the app. It is the release tag (`WM_VERSION`, passed by
 * `publish-images.yml` as a build argument), so the web app and the API report the same
 * number for the same release. A build that is not from a release (local dev, a branch
 * preview) reports `dev`; the commit it was built from is shown beside it. The SHA comes
 * from GitHub Actions, Vercel's own git builds, or the GIT_COMMIT_SHA build argument of the
 * self-hosting image.
 */
function buildVersion(): string {
  return process.env.WM_VERSION?.trim() || "dev";
}

function buildCommit(): string {
  const sha = (
    process.env.GIT_COMMIT_SHA ||
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.GITHUB_SHA ||
    localGitCommit()
  ).trim();
  return /^[0-9a-f]{7,40}$/i.test(sha) ? sha : "";
}

/** A local `next dev` has no CI commit variable; read the checkout's HEAD when there is one. */
function localGitCommit(): string {
  try {
    return execSync("git rev-parse HEAD", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

const commit = buildCommit();
// Releases are shared across Sentry projects. Keep the web build separate from the API deploy.
const sentryRelease = /^[0-9a-f]{40}$/i.test(commit) ? `web@${commit}` : undefined;

const publicEnv: NextConfig["env"] = {
  PKG_COMMIT: commit.slice(0, 7),
  PKG_SENTRY_RELEASE: sentryRelease ?? "",
  PKG_VERSION: buildVersion(),
};

const nextConfig: NextConfig = {
  // The self-hosting image (Dockerfile) builds a standalone server; Vercel builds as before.
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" as const } : {}),
  // Keep the idle Next badge off the phone navigation during managed QA captures.
  ...(process.env.WM_QA === "1" ? { devIndicators: false as const } : {}),
  poweredByHeader: false,
  // Next 16.3+ makes `next dev` write a managed "agent rules" block into AGENTS.md whenever it
  // detects a coding agent, and rewrite it whenever the installed version words it differently,
  // so the file kept showing up as modified. AGENTS.md is hand-maintained here and already
  // points at the bundled docs, so the generation is off (documented: next-config-js/agentRules).
  agentRules: false,
  // Next's upgrade reminders write a second block there, and stop a `next dev` or `next build` that
  // a coding agent runs. Dependabot reports security updates.
  experimental: { agentUpgrade: false },
  images: {
    // Intentional: Vercel image optimization is cost-prohibitive for the current
    // WonderMoney image usage, so the app relies on upstream/CDN image sizing.
    unoptimized: true,
    // Empty on purpose: `unoptimized: true` above means next/image never
    // enforces `remotePatterns` (the hostname check lives in the default
    // loader, which `unoptimized` skips entirely).
    remotePatterns: [],
  },
  reactStrictMode: true,
  // `@wondermoney/shared/decimal` is published as TypeScript source (it has no
  // dependencies and no build step), so Next compiles it with the app.
  transpilePackages: ["@wondermoney/shared"],
  /**
   * The loans module lived at /credits until we renamed it to the word we
   * actually use. Emails already sent, bookmarks and anything else holding the
   * old path keep working — there is no reason to serve those a 404.
   *
   * The locale segment is matched explicitly rather than with a bare `:locale`
   * so this cannot swallow some future top-level `/<something>/credits`.
   */
  async redirects() {
    return [
      {
        source: "/:locale(en|pt|es)/credits/:path*",
        destination: "/:locale/loans/:path*",
        permanent: true,
      },
      {
        source: "/credits/:path*",
        destination: "/loans/:path*",
        permanent: true,
      },
    ];
  },
  /**
   * nosniff, Referrer-Policy, X-Frame-Options, Permissions-Policy and HSTS on every response
   * (lib/security/security-headers.ts). The Content-Security-Policy, with `frame-ancestors
   * 'none'`, carries a per-request nonce, so proxy.ts sets it on every page.
   */
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders({
          production: process.env.NODE_ENV === "production",
        }),
      },
    ];
  },
  // Dependencies are installed at the monorepo root, so both bundlers and the standalone
  // output's file tracing have to look there.
  turbopack: { root: path.join(__dirname, "../..") },
  outputFileTracingRoot: path.join(__dirname, "../.."),
  // The Open Graph image reads its fonts and logo from disk at request time
  // (lib/og/render-og-image.tsx#OG_IMAGE_ASSET_FILES); listed so the deployed function has them
  // whatever the tracer makes of the `process.cwd()` paths.
  outputFileTracingIncludes: {
    "/\\[locale\\]/opengraph-image*": [
      "./lib/og/fonts/Geist-Regular.ttf",
      "./lib/og/fonts/Geist-Bold.ttf",
      "./public/logo.png",
    ],
  },
  // @ts-ignore
  webpack(config, { dev, isServer }) {
    if (dev && !isServer && process.env.NEXT_PUBLIC_ENABLE_WDYR === "1") {
      const originalEntry = config.entry;
      config.entry = async () => {
        const wdrPath = path.resolve(__dirname, "./scripts/wdyr.ts");
        const entries = await originalEntry();

        if (entries["main.js"] && !entries["main.js"].includes(wdrPath)) {
          entries["main.js"].push(wdrPath);
        }
        return entries;
      };
    }

    return config;
  },
  env: publicEnv,
};

function isSentryConfigEnabled() {
  return isSentryEnabled();
}

const sentryWebpackPluginOptions: SentryBuildOptions = {
  org: "wonder-money",
  project: "web",
  telemetry: false,
  silent: !process.env.CI,
  release: sentryRelease
    ? {
        name: sentryRelease,
        finalize: false,
        // The container build has no Git checkout. Its deploy job has the full history.
        setCommits: process.env.NEXT_OUTPUT === "standalone"
          ? false
          : { auto: true, ignoreMissing: true, ignoreEmpty: true },
      }
    : { create: false },
  sourcemaps: {
    deleteSourcemapsAfterUpload: true,
  },
  widenClientFileUpload: true,
  reactComponentAnnotation: {
    enabled: true,
  },
};

const baseConfig = [withBundleAnalyzer, withNextIntl].reduce(
  (config, plugin) => plugin(config),
  nextConfig,
);

const withSentryConfig = (...args: any[]) =>
  require("@sentry/nextjs/config").withSentryConfig(...args);

module.exports = isSentryConfigEnabled()
  ? withSentryConfig(baseConfig, sentryWebpackPluginOptions)
  : baseConfig;
