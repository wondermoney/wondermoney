// Preloaded by the API's dev scripts (`pnpm dev`, `debug`, `worker:dev`), which run
// `node --watch-path=src --import tsx/esm --import ./scripts/dev-watch.mjs <entry>`.
//
// - `tsx/esm` rather than the `tsx` CLI: the CLI's CommonJS hooks load the ESM-only
//   `@peculiar/asn1-schema` a second time when `@simplewebauthn/server`'s CommonJS asn1 packages
//   require it, splitting its schema registry, and creating an Enable Banking certificate then
//   fails with "Cannot get schema for 'AlgorithmIdentifier' target". Node's own `require(esm)`
//   shares the one instance, as in production (#1384).
// - Node's watch mode sets `WATCH_REPORT_DEPENDENCIES`, and every thread then posts the modules it
//   loads to its parent. In pino's pretty-print transport thread that message reaches
//   thread-stream, which stops the process ("this should not happen: undefined").
//   `--watch-path=src` watches the folder itself, so no report is needed: dropping the variable
//   here, before the logger starts its thread, keeps restarts working.
delete process.env.WATCH_REPORT_DEPENDENCIES;
