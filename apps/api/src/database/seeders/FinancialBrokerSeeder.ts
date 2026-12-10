import type { Dictionary, EntityManager } from '@mikro-orm/core';
import { Seeder } from '@mikro-orm/seeder';

import { FinancialBroker } from '@entity/FinancialBroker';

/** The brokers an import can name, in the order they were added: a new one goes last. */
const BROKERS = [
  { displayName: 'Degiro', name: 'degiro' },
  { displayName: 'Interactive Broker', name: 'ikbr' },
  { displayName: 'Trading212', name: 'trading212' },
  { displayName: 'Coinbase', name: 'coinbase' },
  { displayName: 'Revolut', name: 'revolut' },
] as const;

/**
 * Reference data that must also reach databases seeded before a broker was added, so it is
 * idempotent: it adds whichever broker is missing, by name, and changes nothing else. `migrate.ts`
 * runs it on every start. Returns every broker it knows, as stored.
 */
export async function ensureFinancialBrokers(em: EntityManager): Promise<FinancialBroker[]> {
  const existing = await em.find(FinancialBroker, { name: { $in: BROKERS.map((broker) => broker.name) } });
  const byName = new Map(existing.map((broker) => [broker.name, broker]));
  const brokers = BROKERS.map((broker) => byName.get(broker.name) ?? em.create(FinancialBroker, broker, { partial: true }));
  await em.flush();
  return brokers;
}

export class FinancialBrokerSeeder extends Seeder {
  async run(em: EntityManager, ctx: Dictionary): Promise<void> {
    ctx['financialBrokers'] = await ensureFinancialBrokers(em);
  }
}
