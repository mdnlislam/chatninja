/**
 * Live chat between a visitor and a person: docs/12 acceptance X2, the idempotency and
 * ordering rules behind X3, and the "nobody has replied" email.
 */
import { randomUUID } from 'node:crypto';

import { clearOutbox, getQueue, readOutbox } from '@chatninja/core';
import {
  Bot,
  Conversation,
  Message,
  User,
  Account,
  runAsSystem,
  runWithTenant,
} from '@chatninja/db';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it } from 'vitest';

import { appendAgentMessage } from '../../../apps/web/src/lib/chat/messages';
import { receiveVisitorMessage } from '../../../apps/web/src/lib/chat/receive';
import { notifyUnansweredProcessor } from '../../../apps/worker/src/processors/notify/unanswered';
import { sweepUnanswered } from '../../../apps/worker/src/unansweredSweep';
import { seedTenant, type TestTenant } from '../../fixtures/seedTenant';

let tenant: TestTenant;
let ownerEmail = '';

const scoped = <T>(work: () => Promise<T>): Promise<T> =>
  runWithTenant({ accountId: tenant.accountId }, work);

function say(sid: string, content: string, clientMsgId: string = randomUUID()) {
  return scoped(() =>
    receiveVisitorMessage({ botId: tenant.botId, sid, message: content, clientMsgId }),
  );
}

const conversationOf = (sid: string) =>
  scoped(async () => (await Conversation.findOne({ visitorSid: sid }).lean())!);

async function reply(sid: string, content: string, clientMsgId = randomUUID()) {
  const conversation = await conversationOf(sid);
  return scoped(() =>
    appendAgentMessage({
      conversationId: conversation._id,
      botId: conversation.botId,
      authorId: new Types.ObjectId(),
      content,
      clientMsgId,
    }),
  );
}

/** Runs the delayed job now, as the worker would when its delay elapses. */
async function fireAlert(sid: string, seq: number): Promise<unknown> {
  const conversation = await conversationOf(sid);
  return notifyUnansweredProcessor({
    id: 'test',
    name: 'notify.unanswered',
    queueName: 'notify',
    attemptsMade: 0,
    opts: { attempts: 8 },
    data: {
      accountId: tenant.accountId,
      botId: tenant.botId,
      conversationId: conversation._id.toHexString(),
      seq,
    },
  } as unknown as Parameters<typeof notifyUnansweredProcessor>[0]);
}

const setBot = (changes: Record<string, unknown>) =>
  scoped(() =>
    Bot.updateOne({ _id: new Types.ObjectId(tenant.botId) }, { $set: changes }).then(
      () => undefined,
    ),
  );

beforeEach(async () => {
  tenant = await seedTenant();
  ownerEmail = `owner-${randomUUID().slice(0, 8)}@example.test`;
  await runAsSystem('test: owner', async () => {
    const [owner] = await User.create([{ email: ownerEmail }]);
    await Account.updateOne(
      { _id: new Types.ObjectId(tenant.accountId) },
      { $set: { ownerUserId: owner!._id } },
    ).setOptions({ skipTenancy: true });
  });
  clearOutbox();
});

describe('live chat', () => {
  it('stores the message for a person and schedules the email', async () => {
    await setBot({ 'handoff.unanswered': { enabled: true, afterMinutes: 7 } });
    const stored = await say('v1', 'Is anyone there?');

    expect(stored.seq).toBe(1);
    const conversation = await conversationOf('v1');
    expect(conversation).toMatchObject({ unreadForAgents: 1, pendingAlertSeq: 1, state: 'open' });

    const jobs = await getQueue('notify').getDelayed();
    const mine = jobs.filter(
      (job) => (job.data as { accountId: string }).accountId === tenant.accountId,
    );
    expect(mine).toHaveLength(1);
    expect(mine[0]!.opts.delay).toBe(7 * 60_000);
  });

  it('X2: concurrent visitor and agent sends all persist, in order, once each', async () => {
    await say('v2', 'first');
    await Promise.all([
      ...Array.from({ length: 8 }, (_, i) => say('v2', `visitor ${String(i)}`)),
      ...Array.from({ length: 8 }, (_, i) => reply('v2', `agent ${String(i)}`)),
    ]);
    const conversation = await conversationOf('v2');
    const rows = await scoped(() =>
      Message.find({ conversationId: conversation._id }).sort({ seq: 1 }).lean(),
    );
    expect(rows.map((row) => row.seq)).toEqual(Array.from({ length: 17 }, (_, i) => i + 1));
    expect(new Set(rows.map((row) => row.content)).size).toBe(17);
  });

  it('stores a retried send once, from either side', async () => {
    const id = randomUUID();
    await Promise.all([say('v3', 'hello', id), say('v3', 'hello', id)]);
    await say('v3', 'hello', id);
    const agentId = randomUUID();
    await Promise.all([reply('v3', 'hi', agentId), reply('v3', 'hi', agentId)]);

    const conversation = await conversationOf('v3');
    const count = await scoped(() => Message.countDocuments({ conversationId: conversation._id }));
    expect(count).toBe(2);
  });
});

describe('the unanswered email', () => {
  it('goes to the account owner, with the messages and a link, and re-arms afterwards', async () => {
    await say('v4', 'My order never arrived');
    await say('v4', 'Order 1234');
    await fireAlert('v4', 1);

    const sent = readOutbox();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(ownerEmail);
    expect(sent[0]!.text).toContain('My order never arrived');
    expect(sent[0]!.text).toContain('Order 1234');
    const conversation = await conversationOf('v4');
    expect(sent[0]!.text).toContain(`/conversations/${conversation._id.toHexString()}`);
    expect(conversation.pendingAlertSeq).toBeNull();

    await say('v4', 'Hello?');
    expect((await conversationOf('v4')).pendingAlertSeq).toBe(3);
  });

  it('is not sent once someone has replied', async () => {
    await say('v5', 'Quick question');
    await reply('v5', 'Sure, go ahead');
    expect(await fireAlert('v5', 1)).toEqual({ skipped: 'answered' });
    expect(readOutbox()).toHaveLength(0);
    expect(await conversationOf('v5')).toMatchObject({
      state: 'handoff',
      unreadForAgents: 0,
      pendingAlertSeq: null,
    });
  });

  it('uses the configured addresses, and nothing is armed when it is switched off', async () => {
    await setBot({ 'handoff.emails': ['team@example.test'] });
    await say('v6', 'hi');
    await fireAlert('v6', 1);
    expect(readOutbox().map((mail) => mail.to)).toEqual(['team@example.test']);

    await setBot({ 'handoff.unanswered': { enabled: false, afterMinutes: 5 } });
    await say('v6', 'again');
    expect((await conversationOf('v6')).pendingAlertSeq).toBeNull();
  });
});

describe('the sweep that replaces the queue without Redis', () => {
  const mine = () => readOutbox().filter((mail) => mail.to === ownerEmail);

  it('emails once the wait is over, and only once', async () => {
    await say('v9', 'Anyone?');
    await sweepUnanswered();
    expect(mine()).toHaveLength(0);

    const later = Date.now() + 6 * 60_000;
    await sweepUnanswered(later);
    await sweepUnanswered(later);
    expect(mine()).toHaveLength(1);
  });

  it('stays quiet after a reply', async () => {
    await say('v10', 'Anyone?');
    await reply('v10', 'Yes');
    await sweepUnanswered(Date.now() + 6 * 60_000);
    expect(mine()).toHaveLength(0);
  });
});

describe('a closed conversation', () => {
  it('X7: writing to a closed conversation reopens it', async () => {
    await say('v8', 'hi');
    const conversation = await conversationOf('v8');
    await scoped(() =>
      Conversation.updateOne({ _id: conversation._id }, { $set: { state: 'closed' } }).then(
        () => undefined,
      ),
    );
    await say('v8', 'one more thing');
    expect((await conversationOf('v8')).state).toBe('open');
  });
});
