import './generation-env.js';

import { readFileSync, writeFileSync } from 'node:fs';

import swaggerAutogen from 'swagger-autogen';

import { REQUEST_KEY_HEADER, REQUEST_KEY_RESPONSES } from '../src/openapi/request-key-docs.js';

const doc = {
  info: {
    title: 'Wonder Money API',
    version: '1.0.0',
    description: 'Wonder Money API Documentation',
  },
  servers: [
    {
      url: 'http://localhost:3000',
      description: 'Development server',
    },
    {
      url: 'https://staging.api.wonder.money',
      description: 'Staging server',
    },
    {
      url: 'https://api.wonder.money',
      description: 'Production server',
    },
  ],
  tags: [
    { name: 'Account', description: 'Account management and transactions' },
    { name: 'Auth', description: 'Authentication' },
    { name: 'Banking', description: 'Banking integrations' },
    { name: 'Budget', description: 'Budget management' },
    { name: 'Category', description: 'Transaction categories' },
    { name: 'Configs', description: 'Configuration endpoints' },
    { name: 'Financial Markets', description: 'Financial market data' },
    { name: 'Health', description: 'Health check' },
    { name: 'Insights', description: 'Deterministic spending and budget insights' },
    { name: 'Marketing', description: 'Marketing operations' },
    { name: 'Portfolio', description: 'Investment portfolio management' },
    { name: 'Support', description: 'Support and feedback' },
    { name: 'User', description: 'User management' },
    { name: 'Admin', description: 'Admin operations' },
  ],
  components: {
    securitySchemes: {
      cookieAuth: {
        type: 'apiKey',
        in: 'cookie',
        name: 'better-auth.session_token',
        description: 'better-auth session cookie (automatically set during sign-in)',
      },
      adminApiKey: {
        type: 'apiKey',
        in: 'header',
        name: 'x-api-key',
        description: 'Admin API key for admin endpoints',
      },
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        description: 'Personal API token (`wm_pat_...`) from Settings → API tokens',
      },
    },
  },
  security: [{ cookieAuth: [] }, { bearerAuth: [] }],
};

const outputFile = './src/generated/swagger.json';

// Point to app.ts which has the proper route mappings with prefixes
const routes = ['./src/app.ts'];

await swaggerAutogen({ openapi: '3.0.0' })(outputFile, routes, doc);
await documentRequestKeys();
console.log('Swagger documentation generated successfully!');
// The routers it loads keep timers running.
process.exit(0);

/** Swagger-autogen reads the handlers' source, which does not say that a route takes a request key. */
async function documentRequestKeys() {
  interface Operation { parameters?: object[]; responses: Record<string, { description: string }> }
  const { discoverAuthedRoutes } = await import('../src/openapi/route-discovery.js');
  const { toOpenApiPath } = await import('../src/openapi/build-spec.js');
  const swagger = JSON.parse(readFileSync(outputFile, 'utf8')) as { paths: Record<string, Record<string, Operation>> };
  for (const route of await discoverAuthedRoutes()) {
    if (!route.savedOnce) continue;
    const path = toOpenApiPath(`${route.mount}${route.path}`);
    const operation = swagger.paths[path]?.[route.method.toLowerCase()];
    if (!operation) throw new Error(`The generated document has no ${route.method} ${path}`);
    const { description, name, pattern } = REQUEST_KEY_HEADER;
    operation.parameters = [...(operation.parameters ?? []), { description, in: 'header', name, required: false, schema: { pattern, type: 'string' } }];
    for (const [status, text] of Object.entries(REQUEST_KEY_RESPONSES)) {
      const said = operation.responses[status]?.description;
      operation.responses[status] = { description: said && said.includes('Code `') ? `${said} ${text}` : text };
    }
  }
  writeFileSync(outputFile, JSON.stringify(swagger, null, 2));
}
