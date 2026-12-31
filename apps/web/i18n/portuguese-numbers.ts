/**
 * Portuguese means Portugal here: 1234,5 and 12 345,67 €, as the app and the emails write them.
 *
 * The web locale is `pt`, which CLDR reads as Brazil (1.234,5 and € 12.345,67). It is also in every
 * address, the message files and the dates, and next-intl formats the numbers in messages with the
 * locale of the messages and takes no other. So the mapping is on the formatter itself, once, rather
 * than on each call. Dates and plurals keep `pt`.
 *
 * Imported before anything formats: instrumentation-client.ts in the browser, i18n/request.ts on the
 * server, vitest.setup.ts in the tests. The two sides must agree, or the page fails to hydrate.
 * `Number.prototype.toLocaleString` does not go through it: use `Intl.NumberFormat`.
 */
const MAPPED = Symbol.for("wondermoney.portuguese-numbers");

type Arguments = ConstructorParameters<typeof Intl.NumberFormat>;

const inPortugal = ([locales, ...rest]: Arguments): Arguments => [
  locales === "pt" ? "pt-PT" : locales,
  ...rest,
];

// A second copy of this module (a server bundle, a reload in development) finds it done.
if (!(MAPPED in Intl.NumberFormat)) {
  Intl.NumberFormat = new Proxy(Intl.NumberFormat, {
    apply: (target, thisArg, args) =>
      Reflect.apply(target, thisArg, inPortugal(args as Arguments)),
    construct: (target, args, newTarget) =>
      Reflect.construct(target, inPortugal(args as Arguments), newTarget),
    has: (target, key) => key === MAPPED || Reflect.has(target, key),
  });
}

export {};
