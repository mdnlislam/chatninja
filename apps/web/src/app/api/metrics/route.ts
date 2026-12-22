/**
 * Prometheus metrics. docs/03-architecture-deploy.md § Observability names first-token
 * latency, retrieval latency, queue depth per queue, crawl success rate, LLM error rate and
 * socket counts. E1 can only supply what exists: process metrics plus queue depth, which is
 * what the "queue depth > 5k" alert needs from day one.
 */
import { queueDepths } from '@chatninja/core';
import { env } from '@chatninja/shared';
import { collectDefaultMetrics, Gauge, Registry } from 'prom-client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const registry = new Registry();
registry.setDefaultLabels({ service: 'web' });
collectDefaultMetrics({ register: registry });

const queueDepth = new Gauge({
  name: 'bullmq_queue_depth',
  help: 'Jobs waiting, active, delayed or failed, per queue',
  labelNames: ['queue'],
  registers: [registry],
});

export async function GET(): Promise<Response> {
  if (!env().METRICS_ENABLED) return new Response('metrics disabled', { status: 404 });

  try {
    for (const [name, depth] of Object.entries(await queueDepths())) {
      queueDepth.set({ queue: name }, depth);
    }
  } catch {
    // Redis being down must not take the metrics endpoint with it — the process metrics
    // below are exactly what an operator needs while a dependency is failing.
  }

  return new Response(await registry.metrics(), {
    headers: { 'content-type': registry.contentType },
  });
}
