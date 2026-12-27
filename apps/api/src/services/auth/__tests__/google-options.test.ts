import { verifyProviderIdToken } from '@better-auth/core/oauth2';
import { google } from 'better-auth/social-providers';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConfigurationError, loadAuthConfiguration } from '@config/configuration';

import { configuredGoogleOptions } from '../google-options';

const WEB = '100-web.apps.googleusercontent.com';
const NATIVE = '100-native.apps.googleusercontent.com';
const base = { googleClientId: WEB, googleClientSecret: 'secret' };

afterEach(() => { vi.unstubAllGlobals(); });

describe('configuredGoogleOptions', () => {
  it('needs both web credentials', () => {
    expect(configuredGoogleOptions({})).toBeUndefined();
    expect(configuredGoogleOptions({ googleClientId: WEB, googleNativeAudience: NATIVE })).toBeUndefined();
  });

  it('keeps the web client alone when no native audience is set', () => {
    for (const googleNativeAudience of [undefined, null, '', ' ', WEB]) {
      expect(configuredGoogleOptions({ ...base, googleNativeAudience })).toEqual({ clientId: WEB, clientSecret: 'secret' });
    }
  });

  it('reads the native audience from the environment and puts the web client first', () => {
    const auth = loadAuthConfiguration({ GOOGLE_CLIENT_ID: WEB, GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_NATIVE_AUDIENCE: NATIVE });
    expect(configuredGoogleOptions(auth)).toEqual({ clientId: [WEB, NATIVE], clientSecret: 'secret' });
  });

  it('rejects anything but one Google client ID', () => {
    for (const googleNativeAudience of ['*', '*.apps.googleusercontent.com', `${WEB},${NATIVE}`, 'money.wonder.app']) {
      expect(() => configuredGoogleOptions({ ...base, googleNativeAudience })).toThrow(ConfigurationError);
    }
  });

  it('runs the browser flow with the web client', async () => {
    const provider = google(configuredGoogleOptions({ ...base, googleNativeAudience: NATIVE })!);
    const result = await provider.createAuthorizationURL({
      codeVerifier: 'v'.repeat(64), redirectURI: 'https://api.example.test/api/auth/callback/google', state: 'state',
    });
    expect(String(result)).toContain(`client_id=${WEB}`);
  });

  it('accepts the app\'s ID token only once its audience is allowed', async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const jwk = { ...await exportJWK(publicKey), alg: 'RS256', kid: 'test-key' };
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(Response.json({ keys: [jwk] }))));
    const token = (audience: string) => new SignJWT({ nonce: 'nonce' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer('https://accounts.google.com').setSubject('subject').setAudience(audience)
      .setIssuedAt().setExpirationTime('1h').sign(privateKey);
    const verify = async (googleNativeAudience: null | string, audience: string, nonce = 'nonce') =>
      verifyProviderIdToken(google(configuredGoogleOptions({ ...base, googleNativeAudience })!), await token(audience), nonce);

    expect(await verify(null, NATIVE)).toBe(false);
    expect(await verify(NATIVE, NATIVE)).toBe(true);
    expect(await verify(NATIVE, WEB)).toBe(true);
    expect(await verify(NATIVE, '100-other.apps.googleusercontent.com')).toBe(false);
    expect(await verify(NATIVE, NATIVE, 'another-nonce')).toBe(false);
  });
});
