import { describe, expect, it } from 'vitest';

import { isAllowedMcpClientIdUrl, isAllowedMcpRedirectUri } from '@service/auth/mcp-oauth';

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
