/**
 * Sends the "nobody has replied" emails when there is no Redis to hold delayed jobs.
 *
 * `pendingAlertSeq` already records which conversations are waiting and since which message, so
 * the due ones can be read from MongoDB. Each is handed to the same processor the queue uses.
 * Run one worker only: nothing here stops two of them sending the same email.
 */
import { Bot, Conversation, Message, runAsSystem } from '@chatninja/db';
import { DEFAULT_UNANSWERED_MINUTES } from '@chatninja/db/models';
import { logger } from '@chatninja/shared';
import type { Job } from 'bullmq';

import { notifyUnansweredProcessor } from './processors/notify/unanswered';

const SWEEP_MS = 15_000;
const ATTEMPTS = 8;
const FIRST_RETRY_MS = 30_000;

/** Failed sends, by conversation and message, and when each may be tried again. */
const failures = new Map<string, { attempts: number; retryAt: number }>();

interface Due {
  key: string;
  data: { accountId: string; botId: string; conversationId: string; seq: number };
}

async function findDue(now: number): Promise<Due[]> {
  return runAsSystem('unanswered sweep: conversations waiting for a reply', async () => {
    const waiting = await Conversation.find({ pendingAlertSeq: { $ne: null } })
      .setOptions({ skipTenancy: true })
      .select('accountId botId pendingAlertSeq')
      .lean();

    const due: Due[] = [];
    for (const conversation of waiting) {
      const seq = conversation.pendingAlertSeq;
      if (seq == null) continue;
      const key = `${conversation._id.toHexString()}:${String(seq)}`;
      if ((failures.get(key)?.retryAt ?? 0) > now) continue;

      const [bot, message] = await Promise.all([
        Bot.findById(conversation.botId)
          .setOptions({ skipTenancy: true })
          .select('handoff.unanswered')
          .lean(),
        Message.findOne({ conversationId: conversation._id, seq })
          .setOptions({ skipTenancy: true })
          .select('createdAt')
          .lean(),
      ]);
      const minutes = bot?.handoff?.unanswered?.afterMinutes ?? DEFAULT_UNANSWERED_MINUTES;
      if (!message || message.createdAt.getTime() + minutes * 60_000 > now) continue;

      due.push({
        key,
        data: {
          accountId: conversation.accountId.toHexString(),
          botId: conversation.botId.toHexString(),
          conversationId: conversation._id.toHexString(),
          seq,
        },
      });
    }
    return due;
  });
}

export async function sweepUnanswered(now = Date.now()): Promise<void> {
  for (const { key, data } of await findDue(now)) {
    const attemptsMade = failures.get(key)?.attempts ?? 0;
    try {
      await notifyUnansweredProcessor({
        id: key,
        name: 'notify.unanswered',
        queueName: 'notify',
        attemptsMade,
        opts: { attempts: ATTEMPTS },
        data,
      } as unknown as Job);
      failures.delete(key);
    } catch {
      // Already logged by the processor, which also gives up after the last attempt.
      const attempts = attemptsMade + 1;
      if (attempts >= ATTEMPTS) failures.delete(key);
      else failures.set(key, { attempts, retryAt: now + FIRST_RETRY_MS * 2 ** attemptsMade });
    }
  }
}

/** Sweeps until stopped; `stop` waits for a sweep in progress. */
export function startUnansweredSweep(): { stop: () => Promise<void> } {
  let current: Promise<void> = Promise.resolve();
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    current = sweepUnanswered()
      .catch((error: unknown) => {
        logger().error({ err: error }, 'unanswered sweep failed');
      })
      .finally(() => {
        running = false;
      });
  }, SWEEP_MS);
  return {
    stop: () => {
      clearInterval(timer);
      return current;
    },
  };
}
