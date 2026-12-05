/**
 * A pg-boss delivery's hold on the background operation it claimed.
 *
 * pg-boss runs a job again under the same id: after its handler throws, and after its handler
 * outlives `expireInSeconds`. In that second case pg-boss fails the job and schedules the retry
 * without stopping the handler, so two deliveries of one job can be alive at once. The lease is
 * how each of them knows whether the operation is still its own:
 *
 * - `token` is the operation's `attempt_count` as the claim left it. Any later claim moves it on,
 *   so a holder whose token no longer matches has lost the operation and must leave it alone.
 * - `queueAttempt` is the delivery (`retry_count + 1`). A later delivery that finds the operation
 *   still held records itself on the operation (`queue_attempt`) and does not run it. From then on
 *   the holder may still finish the operation, but not hand it back to `queued`: the delivery that
 *   would have picked it up has already been and gone.
 */
export interface JobLease {
  correlationId: string;
  queueAttempt: number;
  queueJobId: string;
  token: number;
}

export type JobLeaseClaim =
  | { claimed: false; heldByEarlierAttempt: boolean }
  | { claimed: true; lease: JobLease };

/** Why a holder could not move its operation: someone else holds it, or nothing would retry it. */
export type JobLeaseRefusal = 'lost' | 'no-retry-left';

export class JobLeaseError extends Error {
  constructor(readonly refusal: JobLeaseRefusal) {
    super(refusal === 'lost' ? 'The background operation is held by another attempt' : 'No retry is left to hand the background operation to');
    this.name = 'JobLeaseError';
  }
}
