/**
 * Import first in a script that loads the routers without a server. That pulls in controllers, and some
 * of those validate their environment at import time (better-auth needs the database settings). No
 * connection is ever opened, so inert placeholders are enough; they must be set before those imports.
 */
// Placeholder DB_* settings beside a shell's DATABASE_URL would be refused as two targets.
delete process.env['DATABASE_URL'];
Object.assign(process.env, {
  DB_DATABASE: process.env['DB_DATABASE'] ?? 'openapi-generation',
  DB_HOST: process.env['DB_HOST'] ?? 'localhost',
  DB_PASSWORD: process.env['DB_PASSWORD'] ?? 'openapi-generation',
  DB_PORT: process.env['DB_PORT'] ?? '5432',
  DB_USERNAME: process.env['DB_USERNAME'] ?? 'openapi-generation',
  NODE_ENV: process.env['NODE_ENV'] ?? 'test',
});
