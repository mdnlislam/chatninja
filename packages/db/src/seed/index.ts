/**
 * Idempotent seed. `pnpm db:seed [--preset=dev|test]`
 *
 * Every write is an upsert keyed on a natural identifier and `NOW` is pinned, so running
 * this twice produces the same database — which is what makes it safe in `dev:reset`, in CI
 * before the integration project, and after a migration rollback.
 *
 * It deliberately does NOT mint real encrypted provider keys: that would require the vault
 * from @chatninja/core, and core already depends on this package. The two suites that need
 * genuine ciphertext (the S1 gate and the vault tests) create it through the real vault API
 * from tests/, which sits above both packages.
 */
import { TIER_FEATURES, TIER_LIMITS, type ROLES } from '@chatninja/shared';
import { Types } from 'mongoose';

import { connect, disconnect } from '../connect';
import { runAsSystem } from '../context';
import { Account, Bot, Membership, User } from '../models/index';

/** Pinned so a second run is byte-identical. */
const NOW = new Date('2026-09-15T12:00:00.000Z');

type Preset = 'dev' | 'test';

interface SeedAccountSpec {
  slug: string;
  name: string;
  tier: 'none' | 'starter' | 'pro' | 'agency';
  ownerEmail: string;
  members: { email: string; role: (typeof ROLES)[number] }[];
  bots: { slug: string; name: string; status: 'draft' | 'published' }[];
}

const PRESETS: Record<Preset, SeedAccountSpec[]> = {
  dev: [
    {
      slug: 'acme',
      name: 'Acme Support',
      tier: 'pro',
      ownerEmail: 'owner@acme.test',
      members: [
        { email: 'owner@acme.test', role: 'owner' },
        { email: 'admin@acme.test', role: 'admin' },
        { email: 'agent@acme.test', role: 'agent' },
      ],
      bots: [
        { slug: 'docs-bot', name: 'Docs Bot', status: 'published' },
        { slug: 'sales-bot', name: 'Sales Bot', status: 'draft' },
      ],
    },
    {
      // A second tenant from the very first seed, so cross-tenant bugs are visible in dev
      // and not only in the S2 suite.
      slug: 'globex',
      name: 'Globex Helpdesk',
      tier: 'starter',
      ownerEmail: 'owner@globex.test',
      members: [{ email: 'owner@globex.test', role: 'owner' }],
      bots: [{ slug: 'support-bot', name: 'Support Bot', status: 'published' }],
    },
  ],
  test: [
    {
      slug: 'test-a',
      name: 'Test Account A',
      tier: 'pro',
      ownerEmail: 'owner-a@example.test',
      members: [
        { email: 'owner-a@example.test', role: 'owner' },
        { email: 'agent-a@example.test', role: 'agent' },
        { email: 'viewer-a@example.test', role: 'client_viewer' },
      ],
      bots: [{ slug: 'bot-a', name: 'Bot A', status: 'published' }],
    },
    {
      slug: 'test-b',
      name: 'Test Account B',
      tier: 'pro',
      ownerEmail: 'owner-b@example.test',
      members: [{ email: 'owner-b@example.test', role: 'owner' }],
      bots: [{ slug: 'bot-b', name: 'Bot B', status: 'published' }],
    },
  ],
};

async function upsertUser(email: string): Promise<Types.ObjectId> {
  const user = await User.findOneAndUpdate(
    { email },
    { $setOnInsert: { email, name: email.split('@')[0], createdAt: NOW, updatedAt: NOW } },
    // timestamps: false — Mongoose would otherwise inject its own updatedAt into $set and
    // collide with the pinned value in $setOnInsert.
  ).setOptions({ upsert: true, returnDocument: 'after', timestamps: false });
  // `upsert` with `returnDocument: 'after'` always yields a document.
  if (!user) throw new Error(`upsert of user ${email} returned nothing`);
  return user._id;
}

async function seedAccount(spec: SeedAccountSpec): Promise<void> {
  const ownerId = await upsertUser(spec.ownerEmail);

  const existing = await Account.findOne({ slug: spec.slug })
    .setOptions({ skipTenancy: true })
    .lean();
  const accountId = existing?._id ?? new Types.ObjectId();

  await Account.updateOne(
    { _id: accountId },
    {
      $set: {
        accountId,
        name: spec.name,
        slug: spec.slug,
        tier: spec.tier,
        ownerUserId: ownerId,
        limits: TIER_LIMITS[spec.tier],
        features: Object.fromEntries(TIER_FEATURES[spec.tier].map((f) => [f, true])),
        updatedAt: NOW,
      },
      $setOnInsert: { createdAt: NOW },
    },
  ).setOptions({ upsert: true, skipTenancy: true, timestamps: false });

  for (const member of spec.members) {
    const userId = member.email === spec.ownerEmail ? ownerId : await upsertUser(member.email);
    await Membership.updateOne(
      { userId, accountId },
      {
        $set: { role: member.role, acceptedAt: NOW, updatedAt: NOW },
        $setOnInsert: { createdAt: NOW },
      },
    ).setOptions({ upsert: true, skipTenancy: true, timestamps: false });
  }

  for (const bot of spec.bots) {
    await Bot.updateOne(
      { accountId, slug: bot.slug },
      {
        $set: { name: bot.name, status: bot.status, updatedAt: NOW },
        $setOnInsert: { createdAt: NOW },
      },
    ).setOptions({ upsert: true, skipTenancy: true, timestamps: false });
  }
}

export async function seed(preset: Preset = 'dev'): Promise<void> {
  const specs = PRESETS[preset];
  // Seeding spans tenants by definition, and creates the very accounts a scope would
  // reference, so it declares itself as system work.
  await runAsSystem(`seed:${preset}`, async () => {
    for (const spec of specs) await seedAccount(spec);
  });
}

const isDirectRun =
  process.argv[1] !== undefined &&
  import.meta.url.endsWith(process.argv[1].replace(/^.*?(?=\/packages)/, ''));

if (isDirectRun || process.argv.some((a) => a.startsWith('--preset'))) {
  const presetArg = process.argv.find((a) => a.startsWith('--preset'))?.split('=')[1];
  const preset: Preset = presetArg === 'test' ? 'test' : 'dev';

  await connect();
  await seed(preset);
  await disconnect();
  // eslint-disable-next-line no-console -- a CLI must report what it did
  console.log(`seeded preset "${preset}"`);
}
