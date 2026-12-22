/**
 * Health and metrics for the worker, on a bare node:http server.
 *
 * /healthz  liveness — the process is up and the event loop is not wedged. No dependency
 *           checks: a Mongo blip must not make an orchestrator kill a healthy worker.
 * /readyz   readiness — Mongo connected, Redis answering, and every Worker running. This is
 *           the compose healthcheck target.
 * /metrics  the queue-depth gauge docs/03 § Observability alerts on ("queue depth > 5k").
 */
import { createServer, type Server } from 'node:http';

import { queueDepths, redis } from '@chatninja/core';
import { connectionState } from '@chatninja/db';
import { env, logger } from '@chatninja/shared';
import type { Worker } from 'bullmq';
import { collectDefaultMetrics, Gauge, Registry } from 'prom-client';

const registry = new Registry();
registry.setDefaultLabels({ service: 'worker' });
collectDefaultMetrics({ register: registry });

const queueDepthGauge = new Gauge({
  name: 'bullmq_queue_depth',
  help: 'Jobs waiting, active, delayed or failed, per queue',
  labelNames: ['queue'],
  registers: [registry],
});

/** Event-loop lag: a wedged loop is the failure /healthz exists to catch. */
function eventLoopLagMs(): Promise<number> {
  const start = process.hrtime.bigint();
  return new Promise((resolve) => {
    setImmediate(() => resolve(Number(process.hrtime.bigint() - start) / 1e6));
  });
}

export interface HealthServer {
  server: Server;
  close: () => Promise<void>;
}

export function startHealthServer(workers: Worker[]): HealthServer {
  const server = createServer((req, res) => {
    const send = (status: number, body: unknown, contentType = 'application/json') => {
      res.writeHead(status, { 'content-type': contentType });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };

    void (async () => {
      try {
        if (req.url === '/healthz') {
          const lag = await eventLoopLagMs();
          const ok = lag < 1000;
          send(ok ? 200 : 503, {
            ok,
            eventLoopLagMs: Math.round(lag),
            uptimeSeconds: Math.round(process.uptime()),
          });
          return;
        }

        if (req.url === '/readyz') {
          const mongo = connectionState() === 'connected';
          const redisOk = await redis()
            .ping()
            .then((reply) => reply === 'PONG')
            .catch(() => false);
          const queues = Object.fromEntries(
            workers.map((worker) => [worker.name, { running: worker.isRunning() }]),
          );
          const ok = mongo && redisOk && workers.every((worker) => worker.isRunning());
          send(ok ? 200 : 503, { ok, mongo, redis: redisOk, queues });
          return;
        }

        if (req.url === '/metrics') {
          if (!env().METRICS_ENABLED) {
            send(404, 'metrics disabled', 'text/plain');
            return;
          }
          try {
            for (const [name, depth] of Object.entries(await queueDepths())) {
              queueDepthGauge.set({ queue: name }, depth);
            }
          } catch (error) {
            logger().warn({ err: error }, 'could not read queue depths');
          }
          send(200, await registry.metrics(), registry.contentType);
          return;
        }

        send(404, { error: 'not found' });
      } catch (error) {
        logger().error({ err: error, url: req.url }, 'health endpoint failed');
        send(500, { ok: false });
      }
    })();
  });

  server.listen(env().WORKER_HEALTH_PORT, () => {
    logger().info({ port: env().WORKER_HEALTH_PORT }, 'worker health server listening');
  });

  return {
    server,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
