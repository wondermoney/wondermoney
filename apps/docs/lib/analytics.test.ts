// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://docs.wonder.money/en/docs"}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ANALYTICS_CHOICE_COOKIE, POSTHOG_KEY, prepareDocsEvent, readAnalyticsChoice, writeAnalyticsChoice } from './analytics';

const mocked = vi.hoisted(() => ({
  client: {
    opt_in_capturing: vi.fn(),
    opt_out_capturing: vi.fn(),
    reset: vi.fn(),
    set_config: vi.fn(),
  },
  init: vi.fn(),
}));

vi.mock('posthog-js', () => ({ default: { init: mocked.init, ...mocked.client } }));

const POSTHOG_COOKIE = `ph_${POSTHOG_KEY}_posthog`;

function expireCookie(name: string) {
  for (const domain of ['', '; Domain=.wonder.money']) document.cookie = `${name}=; Max-Age=0; Path=/${domain}`;
}

/** The loader as a fresh page has it: nothing loaded yet. */
async function freshLoader() {
  vi.resetModules();
  return import('@/components/analytics');
}

/*
 * The docs site and the wonder.money website share PostHog's cookie on `.wonder.money`, and so
 * the visitor's analytics choice too (`wm_analytics`): turned off on either, it is off on both.
 */
describe('the analytics choice shared with the website', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    window.localStorage.clear();
    expireCookie(ANALYTICS_CHOICE_COOKIE);
    expireCookie(POSTHOG_COOKIE);
  });

  it('loads PostHog on a first visit, with no choice made anywhere', async () => {
    const { applyDocsAnalyticsChoice } = await freshLoader();

    applyDocsAnalyticsChoice(readAnalyticsChoice(window.localStorage));

    await vi.waitFor(() => expect(mocked.init).toHaveBeenCalledOnce());
  });

  it('does not load PostHog once analytics was turned off on the website', async () => {
    // As wonder.money writes it on `.wonder.money` when the visitor turns analytics off there.
    document.cookie = `${ANALYTICS_CHOICE_COOKIE}=off; Domain=.wonder.money; Path=/`;
    const { applyDocsAnalyticsChoice } = await freshLoader();

    applyDocsAnalyticsChoice(readAnalyticsChoice(window.localStorage));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(readAnalyticsChoice(window.localStorage)).toBe(false);
    expect(mocked.init).not.toHaveBeenCalled();
  });

  it('lets the shared choice win over this site\'s own, both ways', () => {
    window.localStorage.setItem('wondermoney.docs.analytics.v1', 'off');
    document.cookie = `${ANALYTICS_CHOICE_COOKIE}=on; Domain=.wonder.money; Path=/`;
    expect(readAnalyticsChoice(window.localStorage)).toBe(true);

    window.localStorage.setItem('wondermoney.docs.analytics.v1', 'on');
    document.cookie = `${ANALYTICS_CHOICE_COOKIE}=off; Domain=.wonder.money; Path=/`;
    expect(readAnalyticsChoice(window.localStorage)).toBe(false);
  });

  it('turned off here: tells the website, deletes PostHog\'s shared cookie and sends nothing', async () => {
    const { applyDocsAnalyticsChoice } = await freshLoader();
    applyDocsAnalyticsChoice(true);
    await vi.waitFor(() => expect(mocked.init).toHaveBeenCalledOnce());
    const beforeSend = (mocked.init.mock.calls[0]?.[1] as { before_send: (event: { properties: Record<string, unknown> }) => unknown }).before_send;
    document.cookie = `${POSTHOG_COOKIE}=%7B%22distinct_id%22%3A%22x%22%7D; Domain=.wonder.money; Path=/`;
    expect(document.cookie).toContain(POSTHOG_COOKIE);

    writeAnalyticsChoice(window.localStorage, false);
    applyDocsAnalyticsChoice(false);

    expect(document.cookie).toContain(`${ANALYTICS_CHOICE_COOKIE}=off`);
    expect(document.cookie).not.toContain(POSTHOG_COOKIE);
    expect(mocked.client.opt_out_capturing).toHaveBeenCalled();
    expect(beforeSend({ properties: { $current_url: 'https://docs.wonder.money/en/docs' } })).toBeNull();
    expect(prepareDocsEvent({ properties: {} }, readAnalyticsChoice(window.localStorage))).toBeNull();
  });
});
