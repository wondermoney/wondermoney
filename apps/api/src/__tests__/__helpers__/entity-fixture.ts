/**
 * A real entity for isolated tests with no entity manager. Supply only the
 * fields the scenario needs. Database-backed tests use getRef or em.create.
 */
export function entityFixture<T extends object>(Entity: new () => T, fields: Partial<T>): T {
  return Object.assign(new Entity(), fields);
}
