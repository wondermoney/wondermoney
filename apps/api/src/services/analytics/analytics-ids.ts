/**
 * The shapes of the two PostHog ids the API links (`jobs/analytics-visitor-alias.queue.ts`),
 * dependency-free so a validator and a queue can share them.
 */

/** An account's distinct id: its external id, a canonical lowercase UUID (as the outbox requires). */
export const ACCOUNT_DISTINCT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/**
 * The id posthog-js gives an anonymous wonder.money visitor: a lowercase UUID version 7. An
 * account's external id is a version 4 UUID (better-auth's `generateId`), so a visitor id can
 * never name an account. A visitor id can still come back on a second account's signup; the
 * alias job keeps that from merging the two (`jobs/analytics-visitor-alias.worker.ts`).
 */
export const LANDING_VISITOR_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
