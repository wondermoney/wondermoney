import type { IncomingMessage } from 'node:http';
import { type EventLoopUtilization, performance } from 'node:perf_hooks';

interface RequestTiming {
  loop: EventLoopUtilization;
  started: number;
  tenantReadyMs?: number;
}

const timings = new WeakMap<IncomingMessage, RequestTiming>();

export function markTenantReady(req: IncomingMessage): void {
  const timing = timings.get(req);
  if (timing) timing.tenantReadyMs ??= Math.round(performance.now() - timing.started);
}

export function startHttpTiming(req: IncomingMessage): void {
  timings.set(req, { loop: performance.eventLoopUtilization(), started: performance.now() });
}

export function withHttpTiming(req: IncomingMessage, fields: object): object {
  const timing = timings.get(req);
  if (timing?.tenantReadyMs === undefined) return fields;

  // This measures the whole event loop while the request was in flight, including
  // work on concurrent requests. It cannot attribute CPU time to a single route.
  const { utilization } = performance.eventLoopUtilization(timing.loop);
  return { ...fields, eventLoopBusyPct: Math.round(utilization * 100), tenantReadyMs: timing.tenantReadyMs };
}
