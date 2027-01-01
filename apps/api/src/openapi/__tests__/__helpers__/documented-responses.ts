import { expect, it } from 'vitest';
import type { z } from 'zod';

import { addTransaction, type Household, seedHousehold } from '@app/__tests__/__helpers__/finance-fixtures';
import type { TestDatabase } from '@app/__tests__/__helpers__/pg-test-db';

import { OPERATIONS } from '../../route-catalog';

/**
 * The public OpenAPI document against what the routes really send. A client generated from the
 * document reads these shapes, so a documented field the route does not send, or a body it does
 * not answer with, breaks that client. Each case calls the real router on the test database and
 * checks the response against the route's catalog entry: the success status, and either the
 * documented body or no JSON body. The documented body is checked whole: it parses (required
 * fields, types, nullability), and no object in it, however deep, carries a field the document
 * does not name (the catalog's schemas pass unknown keys through, so parsing alone would not
 * notice). A route that answers a body only sometimes (`bodyOnlyWhen`) has a case for each outcome.
 */

interface ZodDef {
  element?: z.ZodType;
  getter?: () => z.ZodType;
  in?: z.ZodType;
  innerType?: z.ZodType;
  options?: z.ZodType[];
  shape?: Record<string, z.ZodType>;
  type: string;
  valueType?: z.ZodType;
}

const defOf = (schema: z.ZodType) => (schema as unknown as { _zod: { def: ZodDef } })._zod.def;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every field `value` carries that `schema` does not document, as paths (`transactions[].splits[].notes`). */
export interface DocumentedCase {
  call: (household: Household) => Promise<{ body: unknown; headers: Record<string, string>; status: number }>;
  /** The body's lists that are right to be empty; any other empty list fails, as it proves nothing about its rows. */
  emptyLists?: string[];
  /** Which documented outcome the call produces, for a route with a body only sometimes. */
  outcome?: 'body' | 'empty';
  /** The catalog's key for the route. */
  route: string;
  /** What the body must carry for the case to prove anything, where the route answers several shapes. */
  sends?: Record<string, unknown>;
  /** Names a case when a route has more than one. */
  variant?: string;
}

function undocumentedFields(schema: z.ZodType, value: unknown, path = ''): string[] {
  const def = defOf(schema);
  switch (def.type) {
    case 'array': {
      const element = def.element;
      return Array.isArray(value) && element ? value.flatMap((item) => undocumentedFields(element, item, `${path}[]`)) : [];
    }
    case 'default':
    case 'optional':
      return value === undefined || !def.innerType ? [] : undocumentedFields(def.innerType, value, path);
    case 'lazy':
      return def.getter ? undocumentedFields(def.getter(), value, path) : [];
    case 'nullable':
      return value === null || !def.innerType ? [] : undocumentedFields(def.innerType, value, path);
    case 'object': {
      if (!isRecord(value) || !def.shape) return [];
      const shape = def.shape;
      const extra = Object.keys(value).filter((key) => !(key in shape)).map((key) => `${path}.${key}`);
      return [...extra, ...Object.entries(shape).flatMap(([key, field]) => undocumentedFields(field, value[key], `${path}.${key}`))];
    }
    case 'pipe':
      return def.in ? undocumentedFields(def.in, value, path) : [];
    case 'record': {
      const valueType = def.valueType;
      return isRecord(value) && valueType ? Object.entries(value).flatMap(([key, item]) => undocumentedFields(valueType, item, `${path}.${key}`)) : [];
    }
    case 'union': {
      // The option the value parses as; parsing reports a value that matches none.
      const matching = (def.options ?? []).filter((option) => option.safeParse(value).success);
      const candidates = matching.map((option) => undocumentedFields(option, value, path));
      return candidates.sort((a, b) => a.length - b.length)[0] ?? [];
    }
    default:
      return [];
  }
}

/** One test per case, each on a new household with one card payment. */
export function itAnswersAsDocumented(db: TestDatabase, cases: DocumentedCase[]) {
  const titled = cases.map((testCase) => {
    const qualifier = testCase.outcome ? (testCase.outcome === 'body' ? 'with a body' : 'no body') : testCase.variant;
    return { ...testCase, title: qualifier ? `${testCase.route} (${qualifier})` : testCase.route };
  });

  it.each(titled)('$title', async ({ call, emptyLists = [], outcome, route, sends }) => {
    const em = db.em();
    const household = await seedHousehold(em);
    await addTransaction(em, household, { amount: -12.5, date: new Date(), status: 'BOOKED' });
    const definition = OPERATIONS[route];
    expect(definition, `${route} is not in the catalog`).toBeDefined();
    const sendsBody = outcome ? outcome === 'body' : !definition?.noContent;
    // Answering without the documented body is right only where the catalog says so.
    const documentsNoBody = Boolean(definition?.noContent) || definition?.bodyOnlyWhen !== undefined;
    expect(sendsBody || documentsNoBody, `${route} documents a body on every success`).toBe(true);

    const response = await call(household);

    if (definition?.contentType) {
      // A file, such as an image: its type is all the document says about it.
      expect({ status: response.status, type: response.headers['content-type'] }).toEqual({ status: 200, type: expect.stringMatching(new RegExp(`^${definition.contentType.replace('*', '.+')}`)) as string });
      return;
    }
    const schema = sendsBody ? definition?.response : undefined;
    const sentJson = (response.headers['content-type'] ?? '').includes('application/json');
    // An error answer comes along, so a failing fixture says why.
    const error = response.status >= 400 ? response.body : undefined;
    expect({ error, json: sentJson, status: response.status }).toEqual({ error: undefined, json: schema !== undefined, status: definition?.status ?? 200 });
    if (!schema) return;
    if (sends) expect(response.body).toMatchObject(sends);
    const lists = Object.entries(response.body as Record<string, unknown>).filter(([, value]) => Array.isArray(value) && value.length === 0);
    expect(lists.map(([name]) => name), 'empty lists').toEqual(emptyLists);
    expect(schema.safeParse(response.body).error?.issues ?? []).toEqual([]);
    expect([...new Set(undocumentedFields(schema, response.body))].sort(), 'fields the document does not name').toEqual([]);
  });
}
