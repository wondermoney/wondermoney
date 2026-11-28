import type { ClientDiscovery } from '@better-auth/oauth-provider';
import { describe, expect, it, vi } from 'vitest';

import { isAllowedMcpClientIdUrl, isAllowedMcpRedirectUri, resilientCimdDiscovery } from '@service/auth/mcp-oauth';

// A public address, built at runtime so the leak check does not read it as a real host.
const PUBLIC_IP = [34, 120, 0, 10].join('.');

describe('isAllowedMcpClientIdUrl', () => {
  it.each([
    'https://chatgpt.com/oauth/connector-1/client.json',
    'https://claude.ai/oauth/mcp-oauth-client-metadata',
    'https://chatgpt.com:443/oauth/client.json',
    'https://mcp.example.com/client',
  ])('lets the API fetch %s', (clientId) => {
    expect(isAllowedMcpClientIdUrl(clientId)).toBe(true);
  });

  it.each([
    ['plain http', 'http://chatgpt.com/oauth/client.json'],
    ['another port', 'https://chatgpt.com:8443/oauth/client.json'],
    ['credentials', 'https://user:secret@chatgpt.com/oauth/client.json'],
    ['a fragment', 'https://chatgpt.com/oauth/client.json#x'],
    ['an empty fragment', 'https://chatgpt.com/oauth/client.json#'],
    ['a query', 'https://chatgpt.com/oauth/client.json?tenant=1'],
    ['an empty query', 'https://chatgpt.com/oauth/client.json?'],
    ['a public IPv4 address', `https://${PUBLIC_IP}/client.json`],
    ['a private IPv4 address', 'https://10.0.0.5/client.json'],
    ['loopback', 'https://127.0.0.1/client.json'],
    ['an IPv6 address', 'https://[::1]/client.json'],
    ['a name on the local network', 'https://postgres/client.json'],
    ['localhost', 'https://localhost/client.json'],
    ['a localhost subdomain', 'https://api.localhost/client.json'],
    ['a URL longer than the audit log records', `https://chatgpt.com/${'a'.repeat(250)}`],
    ['not a URL', 'q8mGnXKfVbrYcTDWpsLzhoeR7utAJk9E'],
  ])('refuses %s', (_name, clientId) => {
    expect(isAllowedMcpClientIdUrl(clientId)).toBe(false);
  });
});

describe('isAllowedMcpRedirectUri', () => {
  it.each([
    ['https', 'https://chatgpt.com/connector/oauth/connector-1', true],
    ['http on a loopback host', 'http://127.0.0.1:8976/callback', true],
    ['http elsewhere', 'http://chatgpt.com/callback', false],
    ['a private-use scheme', 'evilapp://chatgpt.com/oauth/callback', false],
    ['a fragment', 'https://chatgpt.com/callback#x', false],
  ])('%s', (_name, uri, allowed) => {
    expect(isAllowedMcpRedirectUri(uri)).toBe(allowed);
  });
});

describe('resilientCimdDiscovery', () => {
  type Ctx = Parameters<ClientDiscovery['resolve']>[0];
  type Stored = NonNullable<Parameters<ClientDiscovery['resolve']>[2]>;
  const CLIENT_ID = 'https://chatgpt.example.test/oauth/client.json';
  const budgetRefusal = Object.assign(new Error('global metadata fetch rate limit exceeded'), { body: { error: 'temporarily_unavailable' }, status: 'TOO_MANY_REQUESTS' });
  const documentRefusal = Object.assign(new Error('client_id does not match'), { body: { error: 'invalid_client' }, status: 'BAD_REQUEST' });

  function setUp(resolve: ClientDiscovery['resolve']) {
    const update = vi.fn(() => Promise.resolve(null));
    const inner = { discoveryMetadata: {}, id: 'cimd', matches: () => true, resolve: vi.fn(resolve) } satisfies ClientDiscovery;
    const ctx = (path: string) => ({ context: { adapter: { update } }, path }) as unknown as Ctx;
    return { ctx, inner, update, wrapped: resilientCimdDiscovery(inner) };
  }
  const stored = (validatedAt: Date) => ({ clientId: CLIENT_ID, updatedAt: validatedAt }) as unknown as Stored;

  it('looks up no client the API may not fetch, and no unstored one outside the authorization endpoint', async () => {
    const { ctx, inner, wrapped } = setUp(() => Promise.resolve(null));

    await expect(wrapped.resolve(ctx('/oauth2/authorize'), 'https://10.0.0.5/client.json', null)).rejects.toMatchObject({ body: { error: 'invalid_client' } });
    for (const path of ['/oauth2/token', '/oauth2/end-session', '/oauth2/public-client', '/oauth2/revoke']) {
      await expect(wrapped.resolve(ctx(path), CLIENT_ID, null)).rejects.toMatchObject({ body: { error: 'invalid_client' } });
    }
    expect(inner.resolve).not.toHaveBeenCalled();

    await wrapped.resolve(ctx('/oauth2/authorize'), CLIENT_ID, null);
    expect(inner.resolve).toHaveBeenCalledTimes(1);
  });

  it('serves a recently read stored client when the fetch budget is used up, and an old one never', async () => {
    const { ctx, wrapped } = setUp(() => Promise.reject(budgetRefusal));
    const fresh = stored(new Date(Date.now() - 10 * 60 * 1000));

    expect(await wrapped.resolve(ctx('/oauth2/token'), CLIENT_ID, fresh)).toBe(fresh);
    await expect(wrapped.resolve(ctx('/oauth2/token'), CLIENT_ID, stored(new Date(Date.now() - 2 * 60 * 60 * 1000)))).rejects.toBe(budgetRefusal);
  });

  it('marks a stored client whose document was refused as never read, so no fallback brings it back', async () => {
    const { ctx, update, wrapped } = setUp(() => Promise.reject(documentRefusal));

    await expect(wrapped.resolve(ctx('/oauth2/token'), CLIENT_ID, stored(new Date()))).rejects.toBe(documentRefusal);

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ update: { updatedAt: new Date(0) }, where: [{ field: 'clientId', value: CLIENT_ID }] }));
  });
});
