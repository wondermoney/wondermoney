import { describe, expect, it } from 'vitest';

import { describeUserAgent, deviceKey } from '../sign-in-device';

/*
 * What a security email says about a device, from its user agent: the browser family and system,
 * or the mobile app, and nothing finer. The same reading decides whether a sign-in is from a new
 * device, so a browser update must not make one.
 */
describe('the device a user agent names', () => {
  it.each([
    ['Chrome on Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36', { browser: 'Chrome', kind: 'browser', os: 'Windows' }],
    ['Edge on Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36 Edg/131.0.2903.70', { browser: 'Edge', kind: 'browser', os: 'Windows' }],
    ['Firefox on Linux', 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', { browser: 'Firefox', kind: 'browser', os: 'Linux' }],
    ['Safari on macOS', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', { browser: 'Safari', kind: 'browser', os: 'macOS' }],
    ['Safari on iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1', { browser: 'Safari', kind: 'browser', os: 'iOS' }],
    ['Chrome on iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1', { browser: 'Chrome', kind: 'browser', os: 'iOS' }],
    ['Samsung Internet on Android', 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.6261.105 Mobile Safari/537.36', { browser: 'Samsung Internet', kind: 'browser', os: 'Android' }],
    ['Opera on macOS', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.6723.92 Safari/537.36 OPR/115.0.5322.68', { browser: 'Opera', kind: 'browser', os: 'macOS' }],
    ['Chrome on ChromeOS', 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36', { browser: 'Chrome', kind: 'browser', os: 'ChromeOS' }],
    ['the app, pairing on iOS', 'WonderMoney/1.19.0 (ios)', { kind: 'app', os: 'iOS' }],
    ['the app, pairing on Android', 'WonderMoney/1.19.0 (android)', { kind: 'app', os: 'Android' }],
    ['the app on iOS', 'WonderMoney/45 CFNetwork/1568.200.51 Darwin/24.1.0', { kind: 'app', os: 'iOS' }],
    ['the app on Android', 'okhttp/4.12.0', { kind: 'app', os: 'Android' }],
    ['a browser it cannot name, on Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) SomethingElse/1.0', { kind: 'browser', os: 'Windows' }],
  ])('reads %s', (_name, userAgent, device) => {
    expect(describeUserAgent(userAgent)).toEqual(device);
  });

  it('names nothing for an empty or unrecognisable user agent', () => {
    for (const userAgent of [null, undefined, '', '   ', 'curl/8.7.1']) {
      expect(describeUserAgent(userAgent)).toBeUndefined();
      expect(deviceKey(describeUserAgent(userAgent))).toBe('unknown');
    }
  });

  it('reads only the first 512 characters of an overlong user agent', () => {
    const padded = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${'(KHTML) '.repeat(20_000)}Firefox/133.0`;
    expect(describeUserAgent(padded)).toEqual({ kind: 'browser', os: 'Windows' });
    expect(describeUserAgent(`WonderMoney/1.19.0 ${'x'.repeat(100_000)}`)).toEqual({ kind: 'app' });
  });

  it('counts a browser after an update, or another copy of it, as the same device, and another browser or system as a new one', () => {
    const key = (userAgent: string) => deviceKey(describeUserAgent(userAgent));
    const chrome131 = key('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36');
    const chrome132 = key('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.6834.83 Safari/537.36');
    const chromeOnMac = key('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.86 Safari/537.36');
    const firefox = key('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0');

    expect(chrome132).toBe(chrome131);
    expect(new Set([chrome131, chromeOnMac, firefox]).size).toBe(3);
    expect(key('WonderMoney/1.19.0 (ios)')).toBe(key('WonderMoney/52 CFNetwork/1568.200.51 Darwin/24.1.0'));
  });
});
