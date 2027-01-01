/** How both generated documents describe the key of a route behind `savedOnce` (`middleware/request-key.ts`). */
export const REQUEST_KEY_HEADER = {
  description: 'A key you make up for this one change, such as a UUID: 16 to 100 letters, digits, hyphens or underscores. '
    + 'The same request sent again with the same key within 24 hours makes the change once and gets the first answer. '
    + 'A refused request does not use its key up, so a corrected one can have it. Without the header every request makes its change.',
  name: 'Idempotency-Key',
  pattern: '^[A-Za-z0-9_-]{16,100}$',
} as const;

/** What the key adds to an operation's errors, each after what the status already means there. */
export const REQUEST_KEY_RESPONSES = {
  400: 'Code `request_key_invalid`: the `Idempotency-Key` is not 16 to 100 letters, digits, hyphens or underscores.',
  409: 'Code `request_key_in_progress`: a request with this `Idempotency-Key` is still being worked on. Send it again with the same key after `Retry-After` seconds.',
  422: 'Code `request_key_reused`: the `Idempotency-Key` was already used for another request.',
} as const;
