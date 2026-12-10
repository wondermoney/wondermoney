import { describe, expect, it } from 'vitest';

import { useTestDatabase } from '@app/__tests__/__helpers__/pg-test-db';
import { FinancialBroker } from '@entity/FinancialBroker';

import { ensureFinancialBrokers } from '../FinancialBrokerSeeder';

/*
 * The brokers an import can name are reference data. A database seeded before a broker was added
 * gets it on the next start, once, and the brokers it has keep their keys, which imports point to.
 */
describe('the import brokers', () => {
  const db = useTestDatabase();

  const brokers = () => db.em().find(FinancialBroker, {}, { orderBy: { financialBrokerKey: 'asc' } });

  it('are added once each', async () => {
    await ensureFinancialBrokers(db.em());
    await ensureFinancialBrokers(db.em());

    expect((await brokers()).map((broker) => [broker.name, broker.displayName])).toEqual([
      ['degiro', 'Degiro'],
      ['ikbr', 'Interactive Broker'],
      ['trading212', 'Trading212'],
      ['coinbase', 'Coinbase'],
      ['revolut', 'Revolut'],
    ]);
  });

  it('reach a database seeded before Revolut was a broker, leaving its brokers as they were', async () => {
    const em = db.em();
    for (const [name, displayName] of [['degiro', 'Degiro'], ['ikbr', 'Interactive Broker'], ['trading212', 'Trading212'], ['coinbase', 'Coinbase']]) em.create(FinancialBroker, { displayName: displayName as string, name: name as string }, { partial: true });
    await em.flush();
    const before = await brokers();

    await ensureFinancialBrokers(db.em());

    const after = await brokers();
    expect(after.slice(0, 4).map((broker) => [broker.financialBrokerKey, broker.name])).toEqual(before.map((broker) => [broker.financialBrokerKey, broker.name]));
    expect(after.map((broker) => broker.name)).toEqual(['degiro', 'ikbr', 'trading212', 'coinbase', 'revolut']);
  });
});
