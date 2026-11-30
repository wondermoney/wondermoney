// @vitest-environment jsdom
import assert from "node:assert/strict";

import * as Sentry from "@sentry/browser";
import { afterEach, test, vi } from "vitest";

/*
 * The real browser SDK that `@sentry/nextjs` ships to the browser (under vitest the package
 * resolves to its server build, which has no replay). A page may hold one replay integration only:
 * a second `replayIntegration()` throws in a browser, so a restart must reuse the first.
 */
const seen = vi.hoisted(() => ({
  failNextInit: false,
  integrations: [] as unknown[][],
  replays: 0,
}));
vi.mock("@sentry/nextjs", async () => {
  const real = await import("@sentry/browser");
  return {
    ...real,
    init: (options: Parameters<typeof real.init>[0]) => {
      if (seen.failNextInit) {
        seen.failNextInit = false;
        throw new Error("blocked");
      }
      seen.integrations.push((options?.integrations ?? []) as unknown[]);
      return real.init(options);
    },
    replayIntegration: (...args: Parameters<typeof real.replayIntegration>) => {
      seen.replays += 1;
      return real.replayIntegration(...args);
    },
  };
});
vi.mock("@/lib/instance", () => ({
  instanceConfig: { sentryDsn: "https://key@sentry.example.com/1" },
}));

import { initClientSentry, stopClientSentry } from "./sentry-client";

afterEach(async () => {
  await stopClientSentry();
  seen.integrations = [];
});

test("crash reports turned off and on again in the same page start Sentry again, with the same replay", async () => {
  initClientSentry();
  await stopClientSentry();
  initClientSentry();

  assert.equal(Sentry.getClient()?.getOptions().enabled, true);
  assert.equal(seen.integrations.length, 2);
  assert.equal(seen.replays, 1);
  assert.equal(seen.integrations[0]?.[0], seen.integrations[1]?.[0]);
});

test("a start that failed can be tried again", () => {
  seen.failNextInit = true;
  assert.throws(() => initClientSentry());

  initClientSentry();

  assert.equal(seen.integrations.length, 1);
});
