import type {
  AnalyticsCatalogue,
  AnalyticsPropertySpec,
  AnalyticsPropertyValue,
  AnalyticsSurface,
  CatalogueCaptureArgs,
} from './types';

function hasOwn(object: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

const CODE_MAX_LENGTH = 64;

function isValidPropertyValue(
  property: AnalyticsPropertySpec,
  value: unknown,
): boolean {
  switch (property.type) {
    case 'enum':
      return typeof value === 'string' && property.values.includes(value);
    case 'enum_list':
      return (
        Array.isArray(value) &&
        value.length <= property.maxItems &&
        new Set(value).size === value.length &&
        value.every(
          (item) => typeof item === 'string' && property.values.includes(item),
        )
      );
    case 'boolean':
      return typeof value === 'boolean';
    case 'count':
      return (
        typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
      );
    case 'code':
      return (
        typeof value === 'string' &&
        value.length <= CODE_MAX_LENGTH &&
        property.pattern.test(value)
      );
  }
}

/**
 * What is wrong with sending `event` with `properties` from `surface`, or an empty list when it
 * matches the catalogue exactly. The types already refuse a mismatch at compile time; this is the
 * same check at runtime, for values that reach a boundary untyped (the API's outbox, a cast).
 */
export function analyticsEventProblems(
  catalogue: AnalyticsCatalogue,
  surface: AnalyticsSurface,
  event: string,
  properties: Readonly<Record<string, unknown>> = {},
): string[] {
  const spec = hasOwn(catalogue, event) ? catalogue[event] : undefined;
  if (!spec) return [`${event} is not in the event catalogue`];
  if (!spec.surfaces.includes(surface))
    return [`${event} is not sent from ${surface}`];

  const problems: string[] = [];
  for (const [key, value] of Object.entries(properties)) {
    const property = hasOwn(spec.properties, key)
      ? spec.properties[key]
      : undefined;
    if (!property) {
      problems.push(`${event} has no property ${key}`);
      continue;
    }
    if (value === undefined && property.optional) continue;
    if (!isValidPropertyValue(property, value))
      problems.push(`${event}.${key} is not a valid ${property.type}`);
  }
  for (const [key, property] of Object.entries(spec.properties)) {
    if (!property.optional && properties[key] === undefined)
      problems.push(`${event} is missing ${key}`);
  }
  return problems;
}

/**
 * The person properties `event` sets, copied from its own `properties` under the names the
 * catalogue declares (`personProperties`), or `null` when it sets none. A value the catalogue
 * refuses is never copied. A surface applies them only to a person identified by their account:
 * web's `before_send`, mobile's `createAnalytics`.
 */
export function analyticsPersonProperties(
  catalogue: AnalyticsCatalogue,
  event: string,
  properties: Readonly<Record<string, unknown>> = {},
): Record<string, AnalyticsPropertyValue> | null {
  const spec = hasOwn(catalogue, event) ? catalogue[event] : undefined;
  if (!spec?.personProperties) return null;
  const person: Record<string, AnalyticsPropertyValue> = {};
  for (const [personProperty, eventProperty] of Object.entries(
    spec.personProperties,
  )) {
    const property = hasOwn(spec.properties, eventProperty)
      ? spec.properties[eventProperty]
      : undefined;
    const value = properties[eventProperty];
    if (!property || !isValidPropertyValue(property, value)) continue;
    person[personProperty] = value as AnalyticsPropertyValue;
  }
  return Object.keys(person).length > 0 ? person : null;
}

export type CatalogueCaptureSink = (
  event: string,
  properties: Readonly<Record<string, AnalyticsPropertyValue>> | undefined,
) => void;

/**
 * A surface's capture function over a catalogue: typed by it, and checked against it again at
 * runtime, so an event that does not match (an untyped value, a cast) is dropped instead of
 * sent. `onRejected` hears about a dropped event; it gets the problems, never the values.
 */
export function createCatalogueCapture<
  C extends AnalyticsCatalogue,
  S extends AnalyticsSurface,
>(
  catalogue: C,
  surface: S,
  sink: CatalogueCaptureSink,
  onRejected?: (event: string, problems: string[]) => void,
): (...args: CatalogueCaptureArgs<C, S>) => void {
  return (...args) => {
    const [event, properties] = args as unknown as [
      string,
      Record<string, AnalyticsPropertyValue>?,
    ];
    const problems = analyticsEventProblems(
      catalogue,
      surface,
      event,
      properties,
    );
    if (problems.length > 0) {
      onRejected?.(event, problems);
      return;
    }
    sink(event, properties);
  };
}
