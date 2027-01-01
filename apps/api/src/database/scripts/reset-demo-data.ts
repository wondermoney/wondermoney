import { pathToFileURL } from 'node:url';

import { RequestContext } from '@mikro-orm/core';

import { closeDatabase, connectDatabase, DI } from '@app/database/di';
import { scriptFailure } from '@app/database/utils/script-failure';

/**
 * `pnpm demo:reset` (built `dist`, `NODE_ENV=production`) or `pnpm demo:reset:dev` (source): put the
 * demo household's core objects back as the fixtures have them, on the database `DB_*` points at. It
 * refuses anything that is not exactly the demo household (see `demo-household-reset.service.ts`).
 */
export async function main() {
  const { resetDemoHousehold } = await import('@service/demo-data/demo-household-reset.service');
  await connectDatabase();

  try {
    const result = await RequestContext.create(DI.em, () => resetDemoHousehold(DI.em));
    console.log('Demo reset complete.', result);
    return result;
  } finally {
    await closeDatabase();
  }
}

const executedAsScript = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;

if (executedAsScript) {
  main().catch((error: unknown) => {
    console.error(...scriptFailure(error));
    process.exitCode = 1;
  });
}
