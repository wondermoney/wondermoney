// Local lifecycle owned by the QA supervisor. Use the same Express application
// as server.ts but accept only loopback traffic, on a dedicated ephemeral port.
import '../src/config/preload-dotenv.ts';
import { once } from 'node:events';

if (
  !process.send ||
  process.env.DOTENV_CONFIG_PATH !== '/dev/null' ||
  process.env.DB_HOST !== '127.0.0.1' ||
  process.env.DB_DATABASE !== 'wm_work'
)
  throw Error('Start with pnpm wm env up');
process.on('disconnect', () => process.exit());

const { assertEnv } = await import('../src/config/env.ts');
const { closeDatabase, connectDatabase } = await import('../src/database/di.ts');
const { closeBetterAuthPool } = await import('../src/services/auth/better-auth.ts');
let stop;
if (process.env.WORKER_PROCESS === 'true') {
  assertEnv('worker');
  const { createWorker } = await import('../src/jobs/worker.ts');
  const worker = createWorker();
  await connectDatabase();
  await worker.start();
  stop = () => worker.stop();
} else {
  assertEnv('api');
  const { default: Application } = await import('../src/app.ts');
  const app = new Application();
  await app.connect();
  await app.init(false);
  app.server = app.host.listen(Number(process.env.PORT), '127.0.0.1');
  await once(app.server, 'listening');
  stop = async () => {
    app.server.close();
    app.server.closeAllConnections();
  };
}
process.once('SIGTERM', async () => {
  await stop();
  await Promise.allSettled([closeDatabase(), closeBetterAuthPool()]);
  process.exit();
});
process.send('ready');
