import { generateKeyPairSync } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

/** The instance-wide Enable Banking key, read through the seam instead of the disk. */
const keyFiles = vi.hoisted(() => {
  const files: Record<string, string> = {};
  return { files };
});
vi.mock('@utils/read-secret-file', () => ({
  readSecretFile: (path: string) => {
    const content = keyFiles.files[path];
    if (content === undefined) throw Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });
    return content;
  },
}));

/** Whether anyone has signed up yet; its caching is tested in instance-setup.test.ts. */
const setup = vi.hoisted(() => ({ isSetupRequired: vi.fn(() => Promise.resolve(false)) }));
vi.mock('@service/auth/instance-setup', () => setup);

import { mockReq, mockRes } from '@app/__tests__/__helpers__/mock-request';
import { buildInfo } from '@utils/constants';

import { getInstance } from '../instance';

const INTEGRATION_KEYS = ['AI_API_KEY', 'AI_BASE_URL', 'AI_MODEL', 'AI_MODEL_STATEMENT_IMPORT', 'AI_PROVIDER', 'ANTHROPIC_API_KEY', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AZURE_AI_FOUNDRY_API_KEY', 'AZURE_AI_FOUNDRY_API_VERSION', 'AZURE_AI_FOUNDRY_ENDPOINT', 'AZURE_OPENAI_API_KEY', 'AZURE_OPENAI_API_VERSION', 'AZURE_OPENAI_DEPLOYMENT', 'AZURE_OPENAI_ENDPOINT', 'AZURE_OPENAI_OCR_DEPLOYMENT', 'AZURE_OPENAI_STATEMENT_IMPORT_DEPLOYMENT', 'CRYPTO_BTC_EXPLORER_URL', 'CRYPTO_ETH_EXPLORER_URL', 'DEMO_SIGN_IN_ENABLED', 'EMAIL_DRIVER', 'ENABLE_BANKING_APP_ID', 'ENABLE_BANKING_PRIVATE_KEY_FILE', 'EODHD_API_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'INSTANCE_NAME', 'MARKET_DATA_PROVIDERS', 'MIN_APP_VERSION', 'PRIVACY_POLICY_URL', 'RESEND_API_KEY', 'SIGNUP_MODE', 'SMTP_HOST', 'SPONSOR_URL', 'STATEMENT_IMPORT_MAX_BYTES', 'STATEMENT_IMPORT_MAX_PAGES', 'SUPPORT_EMAIL'];

describe('GET /v1/instance', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const headers: Record<string, string> = {};
  const describeInstance = async () => {
    const json = vi.fn();
    const setHeader = vi.fn((name: string, value: string) => {
      headers[name.toLowerCase()] = value;
    });
    await getInstance(mockReq(), Object.assign(mockRes({ json }), { setHeader }));
    return json.mock.calls[0]?.[0] as Record<string, unknown>;
  };

  it('describes a bare install: open signup, push on, and no price provider', async () => {
    for (const key of INTEGRATION_KEYS) vi.stubEnv(key, '');

    expect((await describeInstance())).toEqual({
      apiVersion: 1,
      // APP_URL (vitest.setup.ts): where a link to the web app goes.
      appUrl: 'https://app.example.test',
      ...buildInfo(),
      enableBankingSetup: {
        applicationDescription: 'Personal use: reads my own bank accounts into WonderMoney.',
        applicationName: 'WonderMoney',
        privacyUrl: 'https://docs.wonder.money/about/privacy-policy',
        redirectUrl: expect.stringMatching(/\/v1\/banking\/enable-banking\/callback$/) as unknown,
        termsUrl: 'https://docs.wonder.money/about/terms-of-service',
      },
      features: {
        ai: { assistant: false, csvMapping: false, enrichment: false, monthlyStory: false, ocr: false, statementImport: false },
        bankKeySetupEmail: false,
        bankSync: true,
        bankSyncCredentials: 'user',
        bankSyncProviders: ['enable_banking'],
        contactForm: false,
        cryptoWalletChains: [],
        demo: false,
        email: false,
        // Example data needs the demo switched on and a seeded demo household.
        exampleData: false,
        feedback: false,
        fileStorage: false,
        goalAmountCurrency: true,
        goalMoneyNotes: true,
        googleSignIn: false,
        marketData: false,
        marketDataCapabilities: ['reports'],
        marketDataProviders: ['yahoo'],
        mcp: true,
        mcpOAuth: false,
        oidc: null,
        passkey: true,
        // APP_URL's hostname (vitest.setup.ts): passkeys belong to the web app.
        passkeyRpId: 'app.example.test',
        passwordSignIn: true,
        // Push needs no setting: it is on wherever the mobile app can reach the server.
        push: true,
        statementImport: null,
      },
      firstAccountAdmin: true,
      minAppVersion: null,
      name: 'WonderMoney',
      setupRequired: false,
      signupMode: 'open',
      sponsorUrl: null,
      supportEmail: null,
    });
  });

  it('is never kept by a cache, so setup ends everywhere at the first account', async () => {
    await describeInstance();
    expect(headers['cache-control']).toBe('no-store');
  });

  it('says the first account becomes admin unless single sign-on groups decide', async () => {
    for (const key of [...INTEGRATION_KEYS, 'OIDC_ADMIN_GROUPS', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'OIDC_ISSUER']) vi.stubEnv(key, '');
    expect(await describeInstance()).toMatchObject({ firstAccountAdmin: true });

    vi.stubEnv('OIDC_ISSUER', 'https://id.example.com');
    vi.stubEnv('OIDC_CLIENT_ID', 'wondermoney');
    vi.stubEnv('OIDC_CLIENT_SECRET', 'client-secret');
    expect(await describeInstance()).toMatchObject({ firstAccountAdmin: true });

    vi.stubEnv('OIDC_ADMIN_GROUPS', 'finance-admins');
    expect(await describeInstance()).toMatchObject({ firstAccountAdmin: false });
  });

  it('asks for setup until the first account exists', async () => {
    setup.isSetupRequired.mockResolvedValueOnce(true);
    expect(await describeInstance()).toMatchObject({ setupRequired: true });

    expect(await describeInstance()).toMatchObject({ setupRequired: false });
  });

  it('reports what the operator configured', async () => {
    for (const key of INTEGRATION_KEYS) vi.stubEnv(key, '');
    vi.stubEnv('AI_BASE_URL', 'http://localhost:11434/v1');
    vi.stubEnv('AI_MODEL', 'llama3.1');
    vi.stubEnv('EODHD_API_KEY', 'key');
    vi.stubEnv('GOOGLE_CLIENT_ID', 'client-id');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'client-secret');
    vi.stubEnv('INSTANCE_NAME', 'Casa');
    vi.stubEnv('MIN_APP_VERSION', '2.1.0');
    vi.stubEnv('SIGNUP_MODE', 'invite');
    vi.stubEnv('SMTP_HOST', 'smtp.example.com');
    vi.stubEnv('SPONSOR_URL', 'https://opencollective.com/example');
    vi.stubEnv('SUPPORT_EMAIL', 'help@example.com');

    expect((await describeInstance())).toMatchObject({
      features: { ai: { assistant: true, ocr: true }, bankKeySetupEmail: true, contactForm: true, email: true, feedback: true, googleSignIn: true, marketData: true, marketDataCapabilities: ['search', 'quote', 'dailyHistory', 'dividends', 'splits', 'reports'], marketDataProviders: ['eodhd', 'yahoo'], push: true },
      minAppVersion: '2.1.0',
      name: 'Casa',
      signupMode: 'invite',
      sponsorUrl: 'https://opencollective.com/example',
      supportEmail: 'help@example.com',
    });
  });

  it('offers crypto wallets only on the chains whose explorer the operator set', async () => {
    for (const key of INTEGRATION_KEYS) vi.stubEnv(key, '');
    vi.stubEnv('CRYPTO_ETH_EXPLORER_URL', 'https://blockscout.example.org');
    expect((await describeInstance())).toMatchObject({ features: { cryptoWalletChains: ['ethereum'] } });

    vi.stubEnv('CRYPTO_BTC_EXPLORER_URL', 'https://mempool.example.org/api');
    expect((await describeInstance())).toMatchObject({ features: { cryptoWalletChains: ['bitcoin', 'ethereum'] } });
  });

  it('reports market data from free providers an operator listed, and only what they can do', async () => {
    for (const key of INTEGRATION_KEYS) vi.stubEnv(key, '');
    vi.stubEnv('MARKET_DATA_PROVIDERS', 'eodhd,stooq');

    expect((await describeInstance())).toMatchObject({
      features: { marketData: true, marketDataCapabilities: ['quote', 'dailyHistory'], marketDataProviders: ['stooq'] },
    });
  });

  it('reports the one-click demo only when the operator turned it on', async () => {
    for (const key of INTEGRATION_KEYS) vi.stubEnv(key, '');
    expect((await describeInstance())).toMatchObject({ features: { demo: false } });

    vi.stubEnv('DEMO_SIGN_IN_ENABLED', 'false');
    expect((await describeInstance())).toMatchObject({ features: { demo: false } });

    vi.stubEnv('DEMO_SIGN_IN_ENABLED', 'true');
    expect((await describeInstance())).toMatchObject({ features: { demo: true, exampleData: false } });
  });

  it('reports the AI features as enabled for an Anthropic setup', async () => {
    for (const key of INTEGRATION_KEYS) vi.stubEnv(key, '');
    vi.stubEnv('AI_PROVIDER', 'anthropic');
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test');
    vi.stubEnv('AI_MODEL', 'claude-sonnet-4-5');

    expect((await describeInstance())).toMatchObject({
      features: { ai: { assistant: true, csvMapping: true, enrichment: true, monthlyStory: true, ocr: true, statementImport: true } },
    });
  });

  it('names who reads PDF statements, and the largest one taken, once a model for it is set', async () => {
    for (const key of INTEGRATION_KEYS) vi.stubEnv(key, '');
    vi.stubEnv('AI_BASE_URL', 'https://api.openai.com/v1');
    vi.stubEnv('AI_MODEL', 'gpt-4.1-mini');
    expect((await describeInstance())).toMatchObject({ features: { ai: { statementImport: false }, statementImport: null } });

    vi.stubEnv('AI_MODEL_STATEMENT_IMPORT', 'gpt-4o');
    vi.stubEnv('STATEMENT_IMPORT_MAX_PAGES', '5');
    expect((await describeInstance())).toMatchObject({
      features: { ai: { statementImport: true }, statementImport: { maxBytes: 10 * 1024 * 1024, maxPages: 5, providerKind: 'openai-compatible' } },
    });
  });

  it('offers PDF statement import on Azure with only the receipt-scanning deployment set', async () => {
    for (const key of INTEGRATION_KEYS) vi.stubEnv(key, '');
    vi.stubEnv('AZURE_OPENAI_API_KEY', 'azure-key');
    vi.stubEnv('AZURE_OPENAI_API_VERSION', '2024-08-01-preview');
    vi.stubEnv('AZURE_OPENAI_ENDPOINT', 'https://example.openai.azure.com');
    vi.stubEnv('AZURE_OPENAI_DEPLOYMENT', 'assistant-deployment');
    expect((await describeInstance())).toMatchObject({ features: { ai: { ocr: false, statementImport: false }, statementImport: null } });

    vi.stubEnv('AZURE_OPENAI_OCR_DEPLOYMENT', 'ocr-deployment');
    expect((await describeInstance())).toMatchObject({
      features: { ai: { ocr: true, statementImport: true }, statementImport: { maxBytes: 10 * 1024 * 1024, maxPages: 20, providerKind: 'azure-openai' } },
    });
  });

  it.each([
    ['an OpenAI-compatible endpoint on an internal host', { AI_API_KEY: 'sk-internal-secret', AI_BASE_URL: 'http://ollama.lan.internal:11434/v1', AI_MODEL: 'llama3.1', AI_MODEL_STATEMENT_IMPORT: 'qwen2.5vl' }, ['ollama.lan.internal', '11434', 'sk-internal-secret', 'qwen2.5vl', 'llama3.1']],
    ['Anthropic', { AI_MODEL: 'claude-sonnet-4-5', AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-secret' }, ['anthropic.com', 'sk-ant-secret', 'claude-sonnet-4-5']],
    ['Azure', { AZURE_AI_FOUNDRY_API_KEY: 'foundry-secret', AZURE_AI_FOUNDRY_API_VERSION: '2024-05-01-preview', AZURE_AI_FOUNDRY_ENDPOINT: 'https://foundry-host.services.ai.azure.com', AZURE_OPENAI_API_KEY: 'azure-secret', AZURE_OPENAI_API_VERSION: '2024-08-01-preview', AZURE_OPENAI_DEPLOYMENT: 'assistant-deployment', AZURE_OPENAI_ENDPOINT: 'https://private-resource.openai.azure.com', AZURE_OPENAI_OCR_DEPLOYMENT: 'ocr-deployment', AZURE_OPENAI_STATEMENT_IMPORT_DEPLOYMENT: 'statements-deployment' }, ['private-resource', 'foundry-host', 'azure.com', 'azure-secret', 'foundry-secret', 'statements-deployment', 'ocr-deployment']],
  ])('never names the address, key or model of the AI provider (%s)', async (_name, env, secrets) => {
    for (const key of INTEGRATION_KEYS) vi.stubEnv(key, '');
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    const body = (await describeInstance());
    expect(body).toMatchObject({ features: { ai: { statementImport: true } } });
    // `enableBankingSetup` carries this server's own public URLs, for registering an application,
    // and `appUrl` the web app's.
    const { appUrl: _appUrl, enableBankingSetup: _setup, ...rest } = body;
    const text = JSON.stringify(rest);
    expect(text).not.toMatch(/:\/\/|https?:/u);
    for (const secret of secrets) expect(JSON.stringify(body)).not.toContain(secret);
  });

  it('reports the read-only MCP server, and hides it when MCP_ENABLED is false', async () => {
    for (const key of INTEGRATION_KEYS) vi.stubEnv(key, '');
    vi.stubEnv('MCP_ENABLED', '');
    expect((await describeInstance())).toMatchObject({ features: { mcp: true } });

    vi.stubEnv('MCP_ENABLED', 'false');
    expect((await describeInstance())).toMatchObject({ features: { mcp: false } });
  });

  it('reports OAuth for the MCP server only when MCP_OAUTH_ENABLED turns it on', async () => {
    for (const key of INTEGRATION_KEYS) vi.stubEnv(key, '');
    vi.stubEnv('MCP_ENABLED', '');
    vi.stubEnv('MCP_OAUTH_ENABLED', '');
    expect((await describeInstance())).toMatchObject({ features: { mcpOAuth: false } });

    vi.stubEnv('MCP_OAUTH_ENABLED', 'true');
    expect((await describeInstance())).toMatchObject({ features: { mcpOAuth: true } });

    // It needs the MCP server itself.
    vi.stubEnv('MCP_ENABLED', 'false');
    expect((await describeInstance())).toMatchObject({ features: { mcpOAuth: false } });
  });

  it('offers Google sign-in only when both of its credentials are set', async () => {
    for (const key of INTEGRATION_KEYS) vi.stubEnv(key, '');
    vi.stubEnv('GOOGLE_CLIENT_ID', 'client-id');

    expect((await describeInstance())).toMatchObject({ features: { googleSignIn: false } });
  });

  it('offers single sign-on by its display name once the OIDC provider is configured', async () => {
    vi.stubEnv('OIDC_ISSUER', 'https://sso.example.com/realms/home');
    vi.stubEnv('OIDC_CLIENT_ID', 'wondermoney');
    vi.stubEnv('OIDC_CLIENT_SECRET', 'client-secret');
    vi.stubEnv('OIDC_DISPLAY_NAME', 'Home SSO');

    expect((await describeInstance())).toMatchObject({ features: { oidc: { name: 'Home SSO' }, passwordSignIn: true } });
    // The client secret and the issuer are the server's business.
    expect(JSON.stringify((await describeInstance()))).not.toContain('client-secret');
  });

  it('turns password sign-in off under OIDC_ONLY', async () => {
    vi.stubEnv('OIDC_ISSUER', 'https://sso.example.com/realms/home');
    vi.stubEnv('OIDC_CLIENT_ID', 'wondermoney');
    vi.stubEnv('OIDC_CLIENT_SECRET', 'client-secret');
    vi.stubEnv('OIDC_ONLY', 'true');

    expect((await describeInstance())).toMatchObject({ features: { oidc: { name: 'SSO' }, passwordSignIn: false } });
  });

  it('offers feedback only when it can be emailed to a support inbox', async () => {
    for (const key of INTEGRATION_KEYS) vi.stubEnv(key, '');
    vi.stubEnv('SUPPORT_EMAIL', 'help@example.com');
    expect((await describeInstance())).toMatchObject({ features: { contactForm: true, feedback: false } });

    vi.stubEnv('SUPPORT_EMAIL', '');
    vi.stubEnv('SMTP_HOST', 'smtp.example.com');
    expect((await describeInstance())).toMatchObject({ features: { feedback: false } });

    vi.stubEnv('SUPPORT_EMAIL', 'help@example.com');
    expect((await describeInstance())).toMatchObject({ features: { feedback: true } });
  });

  describe('bankSyncCredentials', () => {
    const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' });
    const withInstanceCredential = (file: string) => {
      for (const key of INTEGRATION_KEYS) vi.stubEnv(key, '');
      keyFiles.files = { [file]: pem };
      vi.stubEnv('ENABLE_BANKING_APP_ID', 'instance-app');
      vi.stubEnv('ENABLE_BANKING_PRIVATE_KEY_FILE', file);
    };

    it('reports an instance-wide credential, and never the key or the application', async () => {
      withInstanceCredential('/run/secrets/a');

      const described = (await describeInstance());
      expect(described).toMatchObject({ features: { bankSync: true, bankSyncCredentials: 'instance' } });
      expect(JSON.stringify(described)).not.toContain(pem.split('\n')[5]);
      expect(JSON.stringify(described)).not.toContain('instance-app');
      expect(JSON.stringify(described)).not.toContain('/run/secrets/a');
    });

    it('reports user credentials when Enable Banking is not enabled on the instance', async () => {
      withInstanceCredential('/run/secrets/b');
      vi.stubEnv('BANK_PROVIDERS', 'none');

      expect((await describeInstance())).toMatchObject({ enableBankingSetup: null, features: { bankSync: false, bankSyncCredentials: 'user' } });
    });

    it("gives the operator's privacy policy and instance name as the values to register an application with", async () => {
      vi.stubEnv('PRIVACY_POLICY_URL', 'https://example.org/{lang}/privacy');
      vi.stubEnv('INSTANCE_NAME', 'Family Finance');

      expect((await describeInstance())).toMatchObject({
        enableBankingSetup: { applicationName: 'Family Finance', privacyUrl: 'https://example.org/en/privacy' },
      });
    });

    it('reports user credentials when the key file cannot be read', async () => {
      withInstanceCredential('/run/secrets/c');
      keyFiles.files = {};
      vi.stubEnv('ENABLE_BANKING_PRIVATE_KEY_FILE', '/run/secrets/missing');

      expect((await describeInstance())).toMatchObject({ features: { bankSyncCredentials: 'user' } });
    });
  });
});
