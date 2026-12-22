/**
 * The worker's equivalent of withApi: the only place a job enters a tenant context.
 *
 * Every payload is Zod-parsed before the handler sees it, and every payload extends
 * `{ accountId }`, so a job that somehow reached the queue without a tenant is rejected at
 * consume time as well as at enqueue time. Two checks rather than one because the queue is
 * durable: a job enqueued by an older, buggier build is still in Redis after the deploy
 * that fixed the bug.
 */
import { runWithTenant } from '@chatninja/db';
import { JOB_PAYLOAD_SCHEMAS, logger, type JobName, type JobPayload } from '@chatninja/shared';
import type { Job } from 'bullmq';

export interface ProcessorContext<N extends JobName> {
  job: Job;
  data: JobPayload<N>;
  log: ReturnType<typeof logger>;
}

export type ProcessorHandler<N extends JobName> = (
  context: ProcessorContext<N>,
) => Promise<unknown>;

export function defineProcessor<N extends JobName>(jobName: N, handler: ProcessorHandler<N>) {
  return async (job: Job): Promise<unknown> => {
    const parsed = JOB_PAYLOAD_SCHEMAS[jobName].safeParse(job.data);
    if (!parsed.success) {
      // A malformed payload is permanent: retrying it three times only delays the failure.
      throw new Error(
        `Job ${jobName}#${job.id ?? '?'} has an invalid payload: ${JSON.stringify(parsed.error.issues)}`,
      );
    }

    const data = parsed.data as JobPayload<N>;
    const log = logger().child({
      queue: job.queueName,
      job: jobName,
      jobId: job.id,
      accountId: data.accountId,
    });
    const startedAt = Date.now();

    return runWithTenant(
      {
        accountId: data.accountId,
        requestId: data.requestId ?? `job:${job.id ?? '?'}`,
        // Background work legitimately acts for the account rather than for a user.
        system: false,
      },
      async () => {
        try {
          const result = await handler({ job, data, log });
          log.info({ ms: Date.now() - startedAt }, 'job completed');
          return result;
        } catch (error) {
          log.error({ err: error, ms: Date.now() - startedAt }, 'job failed');
          throw error;
        }
      },
    );
  };
}
