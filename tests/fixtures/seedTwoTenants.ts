/**
 * Two fully populated, mutually invisible accounts. This is the fixture both gates run
 * against: S2 proves account A can never reach account B's rows, and S1 proves B's
 * provider-key secret never leaves the vault.
 *
 * Every string field carries a per-run marker, so an assertion can search a response body
 * for "anything belonging to B" without knowing which field leaked.
 */
import { randomBytes } from 'node:crypto';

import { encryptField, ensureAccountDek } from '@chatninja/core/vault';
import {
  Account,
  AuditLog,
  Bot,
  Conversation,
  DataKey,
  Lead,
  Membership,
  Message,
  ProviderKey,
  Source,
  runAsSystem,
  runWithTenant,
  User,
} from '@chatninja/db';
import { TIER_FEATURES, TIER_LIMITS } from '@chatninja/shared';
import { Types } from 'mongoose';

import { S1_CANARY } from './canary.js';

export interface SeededTenant {
  accountId: string;
  slug: string;
  marker: string;
  ownerId: string;
  ownerEmail: string;
  agentId: string;
  agentEmail: string;
  viewerId: string;
  viewerEmail: string;
  botId: string;
  botSlug: string;
  sourceId: string;
  providerKeyId: string;
  conversationId: string;
  messageId: string;
  leadId: string;
  auditLogId: string;
  dekId: string;
}

export interface TwoTenants {
  a: SeededTenant;
  b: SeededTenant;
  /** Every id and marker string belonging to the other tenant. */
  foreignStrings: (self: SeededTenant, other: SeededTenant) => string[];
}

const suffix = () => randomBytes(4).toString('hex');

async function seedTenant(label: string, runSuffix: string): Promise<SeededTenant> {
  const marker = `MARKER-${label}-${runSuffix}`;
  const accountId = new Types.ObjectId();
  const ownerId = new Types.ObjectId();
  const agentId = new Types.ObjectId();
  const viewerId = new Types.ObjectId();
  const botId = new Types.ObjectId();
  const sourceId = new Types.ObjectId();
  const conversationId = new Types.ObjectId();
  const messageId = new Types.ObjectId();
  const leadId = new Types.ObjectId();
  const keyId = new Types.ObjectId();
  const auditId = new Types.ObjectId();

  const ownerEmail = `owner-${label}-${runSuffix}@example.test`;
  const agentEmail = `agent-${label}-${runSuffix}@example.test`;
  const viewerEmail = `viewer-${label}-${runSuffix}@example.test`;
  const slug = `acct-${label}-${runSuffix}`;
  const botSlug = `bot-${label}-${runSuffix}`;

  await User.insertMany([
    { _id: ownerId, email: ownerEmail, name: `Owner ${marker}` },
    { _id: agentId, email: agentEmail, name: `Agent ${marker}` },
    { _id: viewerId, email: viewerEmail, name: `Viewer ${marker}` },
  ]);

  await Account.create([
    {
      _id: accountId,
      accountId,
      name: `Account ${marker}`,
      slug,
      ownerUserId: ownerId,
      tier: 'pro',
      // Materialized from the shared tier table, as a real signup would: without this the
      // schema default (bots: 1) applies and a legitimate second bot is refused.
      limits: TIER_LIMITS.pro,
      features: Object.fromEntries(TIER_FEATURES.pro.map((flag) => [flag, true])),
    },
  ]);

  await Membership.insertMany([
    { accountId, userId: ownerId, role: 'owner', acceptedAt: new Date() },
    { accountId, userId: agentId, role: 'agent', acceptedAt: new Date() },
    { accountId, userId: viewerId, role: 'client_viewer', acceptedAt: new Date() },
  ]);

  await Bot.insertMany([
    { _id: botId, accountId, name: `Bot ${marker}`, slug: botSlug, status: 'published' },
  ]);

  await Source.insertMany([
    {
      _id: sourceId,
      accountId,
      botId,
      type: 'text',
      title: `Source ${marker}`,
      text: `Fixture source ${marker}`,
      status: 'ready',
    },
  ]);

  /*
   * Genuine key material, minted through the real vault rather than hand-written rows.
   * A fixture with a fabricated masterKeyId cannot be unwrapped, so every S1 assertion
   * about decryption would fail for the wrong reason — and a fixture with fabricated
   * ciphertext would not prove that the encryption path keeps the canary out of responses.
   */
  const scoped = accountId.toHexString();
  const { dekId, encryptedSecret } = await runWithTenant({ accountId: scoped }, async () => {
    const dek = await ensureAccountDek(scoped);
    const ciphertext = await encryptField(
      'providerKeys',
      'encryptedSecret',
      `${S1_CANARY}:${label}`,
      scoped,
    );
    return { dekId: dek, encryptedSecret: ciphertext };
  });

  await ProviderKey.insertMany([
    {
      _id: keyId,
      accountId,
      provider: 'openai',
      kind: 'chat',
      label: `Key ${marker}`,
      encryptedSecret,
      last4: S1_CANARY.slice(-4),
      status: 'ok',
    },
  ]);

  /*
   * A conversation, its AI answer and a lead: the rows E5 and E6 added routes for. The S2
   * fuzz walks the App Router tree, so `/api/v1/bots/[id]/conversations/[conversationId]`
   * is probed with another account's ids the moment it exists — but only if the fixture can
   * supply one, which is what these are for.
   */
  await Conversation.insertMany([
    {
      _id: conversationId,
      accountId,
      botId,
      channel: 'widget',
      visitorSid: `sid-${marker}`,
      state: 'open',
      seqCounter: 2,
      lastMessageAt: new Date(),
      lastText: `Last text ${marker}`,
    },
  ]);

  await Message.insertMany([
    {
      _id: new Types.ObjectId(),
      accountId,
      botId,
      conversationId,
      seq: 1,
      from: 'visitor',
      type: 'text',
      content: `Visitor asked ${marker}`,
    },
    {
      _id: messageId,
      accountId,
      botId,
      conversationId,
      seq: 2,
      from: 'ai',
      type: 'text',
      content: `Bot answered ${marker}`,
    },
  ]);

  await Lead.insertMany([
    {
      _id: leadId,
      accountId,
      botId,
      conversationId,
      fields: new Map([
        ['email', `lead-${marker}@example.test`.toLowerCase()],
        ['name', `Lead ${marker}`],
      ]),
      source: 'form',
    },
  ]);

  await AuditLog.insertMany([
    {
      _id: auditId,
      accountId,
      actor: { type: 'user', id: ownerId.toHexString() },
      entity: 'account',
      entityId: accountId.toHexString(),
      action: 'account.created',
      after: { name: `Account ${marker}` },
      at: new Date(),
    },
  ]);

  return {
    accountId: accountId.toHexString(),
    slug,
    marker,
    ownerId: ownerId.toHexString(),
    ownerEmail,
    agentId: agentId.toHexString(),
    agentEmail,
    viewerId: viewerId.toHexString(),
    viewerEmail,
    botId: botId.toHexString(),
    botSlug,
    sourceId: sourceId.toHexString(),
    providerKeyId: keyId.toHexString(),
    conversationId: conversationId.toHexString(),
    messageId: messageId.toHexString(),
    leadId: leadId.toHexString(),
    auditLogId: auditId.toHexString(),
    dekId,
  };
}

export async function seedTwoTenants(): Promise<TwoTenants> {
  const runSuffix = suffix();
  // Seeding spans two tenants by definition, so it declares itself as system work.
  return runAsSystem('test fixture: seed two tenants', async () => {
    const a = await seedTenant('a', runSuffix);
    const b = await seedTenant('b', runSuffix);
    return {
      a,
      b,
      foreignStrings: (_self, other) => [
        other.accountId,
        other.slug,
        other.marker,
        other.ownerId,
        other.ownerEmail,
        other.botId,
        other.botSlug,
        other.sourceId,
        other.providerKeyId,
        other.conversationId,
        other.messageId,
        other.leadId,
        other.auditLogId,
        other.dekId,
      ],
    };
  });
}

/** Removes everything the fixture created, for suites that want a clean collection. */
export async function clearSeededTenants(): Promise<void> {
  await runAsSystem('test fixture: teardown', async () => {
    await Promise.all([
      User.deleteMany({ email: /@example\.test$/ }),
      Account.deleteMany({ slug: /^acct-[ab]-/ }).setOptions({ skipTenancy: true }),
      Membership.deleteMany({}).setOptions({ skipTenancy: true }),
      Bot.deleteMany({}).setOptions({ skipTenancy: true }),
      Source.deleteMany({}).setOptions({ skipTenancy: true }),
      Conversation.deleteMany({}).setOptions({ skipTenancy: true }),
      Message.deleteMany({}).setOptions({ skipTenancy: true }),
      Lead.deleteMany({}).setOptions({ skipTenancy: true }),
      ProviderKey.deleteMany({}).setOptions({ skipTenancy: true }),
      DataKey.deleteMany({}).setOptions({ skipTenancy: true }),
      AuditLog.deleteMany({}).setOptions({ skipTenancy: true }),
    ]);
  });
}
