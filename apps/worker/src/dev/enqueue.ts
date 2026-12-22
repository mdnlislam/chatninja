/**
 * Development helper: push a job without going through the UI.
 *
 *   pnpm --filter @chatninja/worker enqueue dek.rewrap '{"accountId":"..."}'
 *
 * Worth its twenty lines several times over from E3 onward, when a crawl has to be
 * re-triggered dozens of times while a parser is being written.
 */
import { closeQueues, enqueue } from '@chatninja/core';
import { activeMasterKey } from '@chatninja/core/vault';
import { connect, disconnect, runAsSystem } from '@chatninja/db';
import type { JobName } from '@chatninja/shared';

const [, , jobName, payloadJson] = process.argv;

if (!jobName) {
  console.error('usage: enqueue <jobName> [payloadJson]');
  process.exit(1);
}

await connect();

const payload = payloadJson ? (JSON.parse(payloadJson) as Record<string, unknown>) : {};
if (jobName === 'dek.rewrap' && payload['toMasterKeyId'] === undefined) {
  payload['toMasterKeyId'] = activeMasterKey().id;
}

const id = await runAsSystem('dev: manual enqueue', () =>
  enqueue(jobName as JobName, payload as never),
);

console.log(`enqueued ${jobName} as ${id}`);

await closeQueues();
await disconnect();
