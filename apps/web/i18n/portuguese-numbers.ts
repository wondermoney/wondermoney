/**
 * Portuguese means Portugal here: 1234,5 and 12 345,67 €, as the app and the emails write them.
 *
 * The web locale is `pt`, which CLDR reads as Brazil (1.234,5 and € 12.345,67). It is also in every
 * address, the message files and the dates, and next-intl formats the numbers in messages with the
 * locale of the messages and takes no other. So the mapping is on the formatter itself, once, rather
 * than on each call. Plurals go through it too: in Brazil 0 is singular (0 transação), in Portugal it
 * is plural (0 transações). Dates keep `pt`.
 *
 * Imported before anything formats: instrumentation-client.ts in the browser, i18n/request.ts on the
 * server, vitest.setup.ts in the tests. The two sides must agree, or the page fails to hydrate.
 * `Number.prototype.toLocaleString` does not go through it: use `Intl.NumberFormat`.
 */
const MAPPED = Symbol.for("wondermoney.portuguese-numbers");

/** The arguments of either formatter: the locale comes first. */
const inPortugal = ([locales, ...rest]: unknown[]) => [
  locales === "pt" ? "pt-PT" : locales,
  ...rest,
];

const mapped = <
  Formatter extends typeof Intl.NumberFormat | typeof Intl.PluralRules,
>(
  formatter: Formatter,
): Formatter =>
  // A second copy of this module (a server bundle, a reload in development) finds it done.
  MAPPED in formatter
    ? formatter
    : new Proxy(formatter, {
        apply: (target, thisArg, args) =>
          Reflect.apply(target as never, thisArg, inPortugal(args)),
        construct: (target, args, newTarget) =>
          Reflect.construct(target as never, inPortugal(args), newTarget),
        has: (target, key) => key === MAPPED || Reflect.has(target, key),
      });

Object.assign(Intl, {
  NumberFormat: mapped(Intl.NumberFormat),
  PluralRules: mapped(Intl.PluralRules),
});

export {};
