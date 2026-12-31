import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

// Use the same binaries as the capture job. A temporary HOME gives this test a
// separate lease even when a developer is running QA in this worktree.
test(
  'native PostgreSQL isolates a template and guards reset and cleanup',
  {
    skip: process.env.WM_QA_TEST_NATIVE_PG !== '1',
  },
  async (t) => {
    const home = mkdtempSync('/tmp/wm-native-')
    const previous = process.env.HOME
    process.env.HOME = home
    t.after(() => {
      process.env.HOME = previous
    })
    const { dir, claim, prepare, release, save } = await import('./lease.mjs')
    const { cloneDatabase, disposeDatabase, provision, verifyDatabase } = await import('./database.mjs')
    const { nativeCommand } = await import('./native-postgres.mjs')
    const { restoreSeed } = await import('./template.mjs')
    assert(dir.startsWith(home + '/'))
    prepare()
    let db
    const record = (value) => {
      db = value
      save(db)
    }
    const sql = async (database, statement) =>
      (
        await nativeCommand(db, 'psql', ['-XAtw', '-v', 'ON_ERROR_STOP=1', '-d', database, '-c', statement])
      ).stdout.trim()
    const count = () => sql('wm_work', 'SELECT count(*) FROM isolated')
    try {
      claim()
      try {
        const env = await provision(record, 'native')
        assert.equal(env.DB_HOST, '127.0.0.1')
        assert.equal(env.DB_PORT, await verifyDatabase(db))
        assert(!readFileSync(join(dir, 'lease.json'), 'utf8').includes(env.DB_PASSWORD))
        assert(!existsSync(join(dir, 'init-password')))
        assert.equal(
          await restoreSeed(db, false, () =>
            sql('wm_seed', 'CREATE EXTENSION pg_trgm; CREATE TABLE isolated (example int);'),
          ),
          'built',
        )
        await cloneDatabase(db)
        await sql('wm_work', 'INSERT INTO isolated VALUES (42)')
        for (const change of [{ owner: 'other' }, { port: '0' }, { started: '0' }, { pid: '1' }]) {
          await assert.rejects(cloneDatabase({ ...db, ...change }), /identity/)
          await assert.rejects(disposeDatabase({ ...db, ...change }), /identity/)
        }
        assert.equal(await count(), '1')
        await cloneDatabase(db)
        assert.equal(await count(), '0')
      } finally {
        await release(db)
      }
      assert(!existsSync(dir))
      db = undefined
      claim()
      try {
        await provision(record, 'native')
        assert.equal(await restoreSeed(db, false, () => assert.fail('Expected seed reuse')), 'hit')
        await cloneDatabase(db)
        assert.equal(await count(), '0')
      } finally {
        await release(db)
      }
    } finally {
      if (!existsSync(dir)) rmSync(home, { recursive: true, force: true })
    }
  },
)
