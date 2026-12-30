/**
 * Files in chat, from permission to clean-up, against the local store.
 */
import { randomUUID } from 'node:crypto';

import { clearOutbox, fileStore, readOutbox, saveLocalFile } from '@chatninja/core';
import {
  Account,
  Attachment,
  Conversation,
  Message,
  runAsSystem,
  runWithTenant,
  User,
} from '@chatninja/db';
import { resetEnv } from '@chatninja/shared';
import { Types } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  completeUpload,
  createUpload,
  uploadPolicy,
  type Uploader,
} from '../../../apps/web/src/lib/chat/attachments';
import { appendAgentMessage } from '../../../apps/web/src/lib/chat/messages';
import { receiveVisitorMessage } from '../../../apps/web/src/lib/chat/receive';
import { sweepAttachments } from '../../../apps/worker/src/attachmentSweep';
import { sweepUnanswered } from '../../../apps/worker/src/unansweredSweep';
import { seedTenant, type TestTenant } from '../../fixtures/seedTenant';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const DAY_MS = 24 * 60 * 60_000;

let tenant: TestTenant;

const scoped = <T>(work: () => Promise<T>, accountId = tenant.accountId): Promise<T> =>
  runWithTenant({ accountId }, work);
const botId = () => new Types.ObjectId(tenant.botId);

function useEnv(values: Record<string, string>): void {
  for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);
  resetEnv();
}

const start = (uploader: Uploader, name = 'photo.png', size = PNG.byteLength) =>
  scoped(() => createUpload({ botId: botId(), uploader, name, size }));

const finish = (uploader: Uploader, attachmentId: string) =>
  scoped(() => completeUpload({ botId: botId(), uploader, attachmentId }));

const rowOf = (id: string) => scoped(async () => (await Attachment.findById(id).lean())!);

async function upload(uploader: Uploader, bytes: Buffer = PNG, name = 'photo.png') {
  const ticket = await start(uploader, name, bytes.byteLength);
  await saveLocalFile(ticket.upload.fields['key']!, bytes);
  return finish(uploader, ticket.attachmentId);
}

const send = (sid: string, attachmentIds: string[], message = '', clientMsgId = randomUUID()) =>
  scoped(() =>
    receiveVisitorMessage({ botId: tenant.botId, sid, message, attachmentIds, clientMsgId }),
  );

beforeEach(async () => {
  useEnv({ STORAGE_PROVIDER: 'local', CLAMAV_HOST: '' });
  tenant = await seedTenant();
  clearOutbox();
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetEnv();
});

describe('sending a file', () => {
  it('stores a photo without any text, and names it in the list', async () => {
    const file = await upload({ visitorSid: 'v1' });
    const stored = await send('v1', [file.id]);

    const [message, conversation] = await scoped(() =>
      Promise.all([
        Message.findById(stored.messageId).lean(),
        Conversation.findOne({ visitorSid: 'v1' }).lean(),
      ]),
    );
    expect(message).toMatchObject({ type: 'image', content: '' });
    expect(message!.attachments).toHaveLength(1);
    expect(message!.attachments[0]).toMatchObject({ name: 'photo.png', size: PNG.byteLength });
    expect(conversation).toMatchObject({ lastText: 'Sent a photo', unreadForAgents: 1 });
    expect((await rowOf(file.id)).deleteAfter).toBeNull();
  });

  it('stores a retried send once, even when both copies race', async () => {
    const file = await upload({ visitorSid: 'v2' });
    const id = randomUUID();
    const results = await Promise.all([
      send('v2', [file.id], 'look', id),
      send('v2', [file.id], 'look', id),
    ]);
    results.push(await send('v2', [file.id], 'look', id));
    expect(new Set(results.map((result) => result.messageId)).size).toBe(1);
  });

  it('refuses to put one file into two messages', async () => {
    const file = await upload({ visitorSid: 'v3' });
    await send('v3', [file.id]);
    await expect(send('v3', [file.id])).rejects.toThrow(/no longer available/);
  });

  it('lets a person on the team send one too', async () => {
    await send('v4', [], 'hi');
    const conversation = await scoped(() => Conversation.findOne({ visitorSid: 'v4' }).lean());
    const authorId = new Types.ObjectId();
    const file = await upload({ uploadedBy: authorId }, Buffer.from('%PDF-1.7'), 'bill.pdf');
    const reply = await scoped(() =>
      appendAgentMessage({
        conversationId: conversation!._id,
        botId: botId(),
        authorId,
        content: '',
        attachmentIds: [file.id],
        clientMsgId: randomUUID(),
      }),
    );
    const message = await scoped(() => Message.findById(reply.id).lean());
    expect(message).toMatchObject({ from: 'agent', type: 'file' });
  });

  it('still refuses a message with neither text nor files', async () => {
    await expect(send('v5', [])).rejects.toThrow(/content/);
  });
});

describe('a file belongs to whoever uploaded it', () => {
  it('cannot be finished or sent by another visitor, or from another account', async () => {
    const ticket = await start({ visitorSid: 'owner' });
    await saveLocalFile(ticket.upload.fields['key']!, PNG);
    await expect(finish({ visitorSid: 'thief' }, ticket.attachmentId)).rejects.toThrow('Not found');
    await finish({ visitorSid: 'owner' }, ticket.attachmentId);
    await expect(send('thief', [ticket.attachmentId])).rejects.toThrow(/no longer available/);

    const mine = tenant;
    tenant = await seedTenant();
    await expect(send('owner', [ticket.attachmentId])).rejects.toThrow(/no longer available/);
    tenant = mine;
    await send('owner', [ticket.attachmentId]);
  });
});

describe('checking what was uploaded', () => {
  const visitor = { visitorSid: 'c1' };

  it('catches a renamed .exe, deletes it, and never lets it be sent', async () => {
    const ticket = await start(visitor, 'holiday.jpg');
    const key = ticket.upload.fields['key']!;
    await saveLocalFile(key, Buffer.from('MZ\0\0program'));
    await expect(finish(visitor, ticket.attachmentId)).rejects.toThrow(/not what its name says/);
    expect(await fileStore()!.read(key, 1000)).toBeNull();
    await expect(send('c1', [ticket.attachmentId])).rejects.toThrow(/no longer available/);
  });

  it('measures the size itself instead of trusting the browser', async () => {
    const ticket = await start(visitor, 'big.png', 10);
    await saveLocalFile(
      ticket.upload.fields['key']!,
      Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]),
    );
    await expect(finish(visitor, ticket.attachmentId)).rejects.toThrow(/too large/);
  });

  it('asks for a retry when nothing has arrived, and then accepts the file', async () => {
    const ticket = await start(visitor);
    await expect(finish(visitor, ticket.attachmentId)).rejects.toThrow(/did not finish/);
    await saveLocalFile(ticket.upload.fields['key']!, PNG);
    const done = await finish(visitor, ticket.attachmentId);
    expect(await finish(visitor, ticket.attachmentId)).toEqual(done);
  });

  it('does not let a later upload replace a checked file', async () => {
    const ticket = await start(visitor);
    const key = ticket.upload.fields['key']!;
    await saveLocalFile(key, PNG);
    await finish(visitor, ticket.attachmentId);
    await saveLocalFile(key, Buffer.from('something else'));
    expect(await fileStore()!.read(key, 1000)).toEqual(PNG);
  });

  it('limits how many files one visitor can start', async () => {
    for (let i = 0; i < 20; i += 1) await start({ visitorSid: 'busy' });
    await expect(start({ visitorSid: 'busy' })).rejects.toThrow(/Too many files/);
    await start({ visitorSid: 'someone else' });
  });
});

describe('what may be sent', () => {
  it('is images only in production until a virus scanner is configured', () => {
    useEnv({
      APP_ENV: 'production',
      STORAGE_PROVIDER: 'cloudinary',
      CLOUDINARY_CLOUD_NAME: 'c',
      CLOUDINARY_API_KEY: 'k',
      CLOUDINARY_API_SECRET: 's',
      EMAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 'r',
      TURNSTILE_SECRET_KEY: 't',
      COOKIE_DOMAIN: '.example.test',
    });
    expect(uploadPolicy()!.extensions).toEqual(['jpg', 'jpeg', 'png', 'webp']);
    useEnv({ CLAMAV_HOST: 'clamav' });
    expect(uploadPolicy()!.extensions).toContain('pdf');
  });

  it('is nothing when no storage is configured', async () => {
    useEnv({ STORAGE_PROVIDER: 'cloudinary', CLOUDINARY_CLOUD_NAME: '' });
    expect(uploadPolicy()).toBeNull();
    await expect(start({ visitorSid: 'x' })).rejects.toThrow(/not switched on/);
  });
});

describe('afterwards', () => {
  it('deletes a file nobody sent after a day, and keeps one that was sent', async () => {
    const unsent = await upload({ visitorSid: 'd1' });
    const sent = await upload({ visitorSid: 'd1' });
    await send('d1', [sent.id]);
    const { fileKey } = await rowOf(unsent.id);
    const kept = await rowOf(sent.id);

    await sweepAttachments();
    expect(await rowOf(unsent.id)).not.toBeNull();

    await sweepAttachments(new Date(Date.now() + DAY_MS + 60_000));
    expect(await rowOf(unsent.id)).toBeNull();
    expect(await fileStore()!.read(fileKey, 1000)).toBeNull();
    expect(await fileStore()!.read(kept.fileKey, 1000)).toEqual(PNG);
  });

  it('names the file in the "nobody has replied" email', async () => {
    const email = `owner-${randomUUID().slice(0, 8)}@example.test`;
    await runAsSystem('test: owner', async () => {
      const [owner] = await User.create([{ email }]);
      await Account.updateOne(
        { _id: new Types.ObjectId(tenant.accountId) },
        { $set: { ownerUserId: owner!._id } },
      ).setOptions({ skipTenancy: true });
    });
    const file = await upload({ visitorSid: 'e1' }, Buffer.from('%PDF-1.7'), 'invoice.pdf');
    await send('e1', [file.id]);
    await sweepUnanswered(Date.now() + 6 * 60_000);
    const mail = readOutbox().find((entry) => entry.to === email);
    expect(mail?.text).toContain('Sent a file: invoice.pdf');
  });
});
