import { setTimeout as sleep } from 'node:timers/promises';
import { inspect } from 'node:util';

import { Migration } from '@mikro-orm/migrations';
import { Client } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { type LockLimit, migratorWithLockLimit } from '@app/database/migration-lock-limit';
import { migrationFailure } from '@app/migrate';

/** A migration that runs `statements`, outside a transaction when `transactional` is false. */
const migration = (name: string, statements: string[], transactional = true) => ({
  class: class extends Migration {
    override isTransactional() { return transactional; }
    override up() { for (const sql of statements) this.addSql(sql); }
  },
  name,
});

const CREATES_A_TABLE = migration('Migration20990101000000', ['create table probe_other (id int)']);
const CHANGES_BUSY_TABLE = migration('Migration20990102000000', ['create table probe_part (id int)', 'alter table probe add column note text']);

/*
 * The API migrates when it starts, while the previous version still answers requests. An exclusive
 * lock that has to wait puts everybody else who needs the table in a queue behind it, so the
 * migration has to leave the queue and come back.
 */
describe.runIf(process.env['TEST_POSTGRES_URL'])('a migration whose table another transaction holds', () => {
  const db = useTestDatabase({ postgresUrl: process.env['TEST_POSTGRES_URL'] });
  const clients: Client[] = [];

  async function connect() {
    const url = new URL(process.env['TEST_POSTGRES_URL'] ?? '');
    url.pathname = `/${encodeURIComponent(String(db.orm.config.get('dbName')))}`;
    const client = new Client({ connectionString: url.toString() });
    await client.connect();
    clients.push(client);
    return client;
  }

  /** A transaction that has written to the table and stays open. */
  async function holdTable() {
    const holder = await connect();
    await holder.query('begin');
    await holder.query("insert into probe (amount) values (4273.91)");
    return { release: () => holder.query('commit') };
  }

  function migrate(migrationsList: ReturnType<typeof migration>[], limit: LockLimit) {
    db.orm.config.set('migrations', { ...db.orm.config.get('migrations'), allOrNothing: false, migrationsList });
    return migratorWithLockLimit(db.em(), limit).up();
  }

  const rows = <T extends object>(sql: string) => db.em().getConnection().execute<T[]>(sql);
  const recorded = async () => (await rows<{ name: string }>('select name from mikro_orm_migrations order by id')).map(({ name }) => name);
  const tableExists = async (table: string) => (await rows<{ found: boolean }>(`select to_regclass('${table}') is not null as found`))[0]?.found;
  const untilWaiting = () => vi.waitFor(async () => {
    const waiting = await rows("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
    expect(waiting).not.toHaveLength(0);
  }, { interval: 10, timeout: 5000 });

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await rows('drop table if exists probe, probe_other, probe_part, mikro_orm_migrations');
    await rows('create table probe (id serial primary key, amount numeric not null)');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(clients.splice(0).map((client) => client.end()));
  });

  it('lets reads and writes through while it waits, then applies once the table is free', async () => {
    const holder = await holdTable();
    const applied = migrate([CREATES_A_TABLE, CHANGES_BUSY_TABLE], { lockTimeoutMs: 200, pauseMs: 200, tries: 100 });
    await untilWaiting();

    // The holder is still open, so these only finish if the migration gives up its place.
    const visitor = await connect();
    await visitor.query("set lock_timeout = '3s'");
    await visitor.query('insert into probe (amount) values (1)');
    expect((await visitor.query('select amount from probe')).rows).toHaveLength(1);

    await untilWaiting();
    await holder.release();

    expect((await applied).map(({ name }) => name)).toEqual([CREATES_A_TABLE.name, CHANGES_BUSY_TABLE.name]);
    expect(await recorded()).toEqual([CREATES_A_TABLE.name, CHANGES_BUSY_TABLE.name]);
    expect(await rows('select note from probe')).toHaveLength(2);
  });

  it('gives up after the last try with nothing of it applied, and the next start finishes the work', async () => {
    const holder = await holdTable();

    const failure: unknown = await migrate([CREATES_A_TABLE, CHANGES_BUSY_TABLE], { lockTimeoutMs: 50, pauseMs: 10, tries: 3 }).catch((error: unknown) => error);

    const printed = migrationFailure(failure, CHANGES_BUSY_TABLE.name).map((part) => (typeof part === 'string' ? part : inspect(part))).join(' ');
    expect(printed).toMatch(/failed in Migration20990102000000 .*another transaction.*3 tries/is);
    expect(printed).toContain('code 55P03');
    expect(printed).not.toMatch(/4273|alter table/);
    expect(await recorded()).toEqual([CREATES_A_TABLE.name]);
    expect(await tableExists('probe_part')).toBe(false);

    await holder.release();
    const applied = await migrate([CREATES_A_TABLE, CHANGES_BUSY_TABLE], { lockTimeoutMs: 50, pauseMs: 10, tries: 3 });
    expect(applied.map(({ name }) => name)).toEqual([CHANGES_BUSY_TABLE.name]);
  });

  it('undoes a migration that could not be recorded', async () => {
    await migrate([CREATES_A_TABLE], { lockTimeoutMs: 50, pauseMs: 10, tries: 1 });
    await rows(`alter table mikro_orm_migrations add constraint refuses_record check (name <> '${CHANGES_BUSY_TABLE.name}')`);

    await expect(migrate([CREATES_A_TABLE, CHANGES_BUSY_TABLE], { lockTimeoutMs: 50, pauseMs: 10, tries: 1 })).rejects.toThrow('refuses_record');

    expect(await tableExists('probe_part')).toBe(false);
  });

  it('records nothing for a migration that fails when it commits', async () => {
    const failsAtCommit = migration('Migration20990106000000', ['create table probe_part (id int unique deferrable initially deferred)', 'insert into probe_part values (1), (1)']);

    await expect(migrate([CREATES_A_TABLE, failsAtCommit], { lockTimeoutMs: 50, pauseMs: 10, tries: 1 })).rejects.toThrow('probe_part');

    expect(await tableExists('probe_part')).toBe(false);
    expect(await recorded()).toEqual([CREATES_A_TABLE.name]);
  });

  it('refuses to run with one transaction around all the migrations', () => {
    db.orm.config.set('migrations', { ...db.orm.config.get('migrations'), allOrNothing: true });

    expect(() => migratorWithLockLimit(db.em())).toThrow('allOrNothing');
  });

  it('lets a migration that has its lock run for longer than the limit', async () => {
    const slow = migration('Migration20990103000000', ['alter table probe add column note text', 'select pg_sleep(0.5)']);

    await migrate([slow], { lockTimeoutMs: 50, pauseMs: 10, tries: 1 });

    expect(await recorded()).toEqual([slow.name]);
  });

  it('leaves no limit on the connections, whether the migration failed or not', async () => {
    const holder = await holdTable();
    await migrate([CHANGES_BUSY_TABLE], { lockTimeoutMs: 50, pauseMs: 10, tries: 2 }).catch(() => undefined);
    await holder.release();
    await migrate([CHANGES_BUSY_TABLE], { lockTimeoutMs: 50, pauseMs: 10, tries: 2 });

    const settings = await Promise.all(Array.from({ length: 8 }, () => rows<{ timeout: string }>("select current_setting('lock_timeout') as timeout, pg_sleep(0.1)")));

    expect(new Set(settings.map(([row]) => row?.timeout))).toEqual(new Set(['0']));
  });

  it('tries a migration that fails for another reason only once', async () => {
    const broken = migration('Migration20990104000000', ['alter table probe drop column nope']);

    await expect(migrate([broken], { lockTimeoutMs: 50, pauseMs: 60_000, tries: 2 })).rejects.toThrow('nope');
  });

  // Cut short, `create index concurrently` leaves an invalid index behind, and a second try trips over it.
  it('never cuts short or repeats a migration that runs outside a transaction', async () => {
    const concurrent = migration('Migration20990105000000', ['create index concurrently probe_amount on probe (amount)'], false);
    const holder = await holdTable();
    const applied = migrate([concurrent], { lockTimeoutMs: 50, pauseMs: 10, tries: 2 });
    await untilWaiting();
    await sleep(300);
    await holder.release();

    await applied;

    expect(await rows("select indisvalid from pg_index where indexrelid = 'probe_amount'::regclass")).toEqual([{ indisvalid: true }]);
    expect(await recorded()).toEqual([concurrent.name]);
  });
});
