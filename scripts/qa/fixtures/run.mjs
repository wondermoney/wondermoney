import { fixtureEnvironment, fixtures } from './plan.mjs'

// IPC only. Never accept a database URL, password or fixture SQL on argv.
if (!process.send) throw Error('Start fixtures through the QA supervisor')
process.once('message', async (request) => {
  try {
    fixtureEnvironment(process.env)
    if (!Object.hasOwn(fixtures, request.fixture)) throw Error('Unknown fixture')
    const plan = fixtures[request.fixture]
    // Load the API's certificate decorators before the legacy copy brought
    // in by the WebAuthn adapter when the account helpers initialize.
    if (request.fixture === 'waiting-key')
      await import('../../../apps/api/src/services/enable-banking/enable-banking-certificate.ts')
    process.send('connecting to the private seed')
    const { RequestContext } = await import('@mikro-orm/core')
    const { connectDatabase, closeDatabase, DI } = await import('../../../apps/api/src/database/di.ts')
    await connectDatabase()
    try {
      const em = DI.em.fork()
      // The reviewer household these sales belong to already has its keys.
      if (plan.sales) {
        const { addSales } = await import('./sales.mjs')
        await RequestContext.create(em, () => addSales(em, request.ownerEmail))
      } else if (request.reserve || !plan.role) {
        process.send('reserving the catalog keys on a fresh seed')
        await reserveKeys(em, plan)
      }
      if (!request.reserve && !plan.sales) {
        process.send('loading the local account helpers')
        const { closeBetterAuthPool } = await import('../../../apps/api/src/services/auth/better-auth.ts')
        try {
          const { prepareAccount } = await import('./account.mjs')
          await prepareAccount(em, request, plan)
        } finally {
          await closeBetterAuthPool()
        }
      }
    } finally {
      await closeDatabase()
    }
    process.send('ready')
  } catch {
    // Exceptions may contain SQL parameters. The parent reports the failed stage.
    process.exitCode = 1
  } finally {
    process.disconnect()
  }
})

// No other writer runs between reserving a key and the fixture's first save.
// Only skip unused keys. Never move a sequence back or relabel an existing row.
async function reserveKeys(em, plan) {
  for (const table of ['account', 'portfolio']) {
    const key = plan[table + 'Key']
    if (!key) continue
    const sequence = 'public.' + table + '_' + table + '_key_seq'
    const rows = await em.execute(
      `select setval('${sequence}', ?, false)
         from ${sequence}
        where last_value + is_called::int <= ?
          and not exists (select 1 from public.${table} where ${table}_key >= ?)`,
      [key, key, key],
    )
    if (rows.length !== 1) throw Error('Catalog key already in use')
  }
}
