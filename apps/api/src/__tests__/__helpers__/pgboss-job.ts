import type { JobWithMetadata } from 'pg-boss';

/** Workers that request metadata and workers that only read the payload can use the same job. */
export function pgBossJob<T>(
  data: T,
  options: Partial<Pick<JobWithMetadata, 'expireInSeconds' | 'id' | 'name' | 'retryCount' | 'retryLimit' | 'singletonKey'>> = {},
): JobWithMetadata<T> {
  const now = new Date();
  return {
    completedOn: null,
    createdOn: now,
    data,
    deadLetter: '',
    deleteAfterSeconds: 86400,
    expireInSeconds: options.expireInSeconds ?? 60,
    heartbeatOn: null,
    heartbeatSeconds: null,
    id: options.id ?? `job-${Math.random().toString(36).slice(2, 10)}`,
    keepUntil: new Date(now.getTime() + 86_400_000),
    name: options.name ?? 'job',
    output: {},
    policy: 'standard',
    priority: 0,
    retryBackoff: false,
    retryCount: options.retryCount ?? 0,
    retryDelay: 0,
    retryLimit: options.retryLimit ?? 0,
    signal: new AbortController().signal,
    singletonKey: options.singletonKey ?? null,
    singletonOn: null,
    startAfter: now,
    startedOn: now,
    state: 'created',
  };
}
