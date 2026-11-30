import type { SecurityAlertBrowser, SecurityAlertDevice, SecurityAlertOs } from '@wondermoney/react-email';

const MAX_USER_AGENT_LENGTH = 512;

/**
 * What a security email says about the device a change came from, read from its user agent: the
 * browser family and the operating system, or the mobile app and its system. Deliberately coarse:
 * no version, no device model, never the address. The same reading names the device a sign-in
 * came from (`deviceKey`), so a browser update is not a new device.
 *
 * The mobile app sends its own user agent on the pairing and demo calls (`WonderMoney/<version>
 * (ios)`); its other requests carry React Native's networking stack's, `CFNetwork … Darwin` on iOS
 * and `okhttp` on Android, which only an app sends.
 */
export function describeUserAgent(userAgent: null | string | undefined): SecurityAlertDevice | undefined {
  // A real user agent is a few hundred characters; reading a longer one only costs time.
  const ua = userAgent?.slice(0, MAX_USER_AGENT_LENGTH).trim() ?? '';
  if (!ua) return undefined;

  const app = /^WonderMoney\/\S+\s*\((ios|android)\b/i.exec(ua)?.[1]?.toLowerCase();
  if (app) return { kind: 'app', os: app === 'ios' ? 'iOS' : 'Android' };
  if (/\bCFNetwork\/.*\bDarwin\//.test(ua)) return { kind: 'app', os: 'iOS' };
  if (/^okhttp\//i.test(ua)) return { kind: 'app', os: 'Android' };
  if (/^WonderMoney\//i.test(ua)) return { kind: 'app' };

  const os = operatingSystem(ua);
  const browser = browserFamily(ua);
  if (!browser && !os) return undefined;
  return { kind: 'browser', ...(browser ? { browser } : {}), ...(os ? { os } : {}) };
}

/**
 * The device a sign-in counts as, for telling a new one from one seen before: `browser:firefox:windows`,
 * `app:ios`, or `unknown` when the user agent names nothing.
 */
export function deviceKey(device: SecurityAlertDevice | undefined): string {
  if (!device) return 'unknown';
  const part = (value: string | undefined) => (value ?? '').toLowerCase().replaceAll(' ', '-');
  return device.kind === 'app' ? `app:${part(device.os)}` : `browser:${part(device.browser)}:${part(device.os)}`;
}

function operatingSystem(ua: string): SecurityAlertOs | undefined {
  if (/\b(?:iPhone|iPad|iPod)\b/.test(ua)) return 'iOS';
  if (/\bAndroid\b/.test(ua)) return 'Android';
  if (/\bCrOS\b/.test(ua)) return 'ChromeOS';
  if (/\bWindows\b/.test(ua)) return 'Windows';
  if (/\bMacintosh\b|\bMac OS X\b/.test(ua)) return 'macOS';
  if (/\bLinux\b|\bX11\b/.test(ua)) return 'Linux';
  return undefined;
}

/** The order matters: Edge, Opera and Samsung Internet also say Chrome, and Chrome also says Safari. */
function browserFamily(ua: string): SecurityAlertBrowser | undefined {
  if (/\bSamsungBrowser\//.test(ua)) return 'Samsung Internet';
  if (/\bEdg(?:e|A|iOS)?\//.test(ua)) return 'Edge';
  if (/\bOPR\/|\bOpera\b/.test(ua)) return 'Opera';
  if (/\bFirefox\/|\bFxiOS\//.test(ua)) return 'Firefox';
  if (/\bChrome\/|\bCriOS\//.test(ua)) return 'Chrome';
  if (/\bVersion\/[\d.].*\bSafari\//.test(ua)) return 'Safari';
  return undefined;
}
