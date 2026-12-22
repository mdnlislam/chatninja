/**
 * Structural invariants over every compiled model. docs/16 § Tenancy and § Secrets.
 *
 * These assertions are what keep the S1 and S2 controls from being quietly removed by a
 * later epic: a model added without `accountId`, an exemption added without review, or an
 * encrypted path that forgets `select: false` all fail here rather than in production.
 */
import { describe, expect, it } from 'vitest';

import { mongoose } from '../connect';
import { TENANCY_EXEMPT_MODELS } from '../plugins/tenancy.allowlist';

import { BOT_E1_PATHS } from './bot';
// Side-effect import: compiles every E1 model so the registry below is complete.
import './index';

const models = () =>
  Object.keys(mongoose.models).filter((name) => !name.startsWith('NegativeControl'));

const isExempt = (name: string) =>
  (mongoose.models[name]!.schema.options as { tenancy?: boolean }).tenancy === false;

describe('tenancy invariants', () => {
  it('compiled every E1 model', () => {
    for (const name of [
      'Account',
      'AuditLog',
      'Bot',
      'Chunk',
      'Conversation',
      'DataKey',
      'Document',
      'Lead',
      'Message',
      'LoginToken',
      'Membership',
      'ProviderKey',
      'Session',
      'Source',
      'UsageEvent',
      'User',
    ]) {
      expect(models(), `${name} must be compiled`).toContain(name);
    }
  });

  it('declares exactly the reviewed set of exempt models', () => {
    const declared = models().filter(isExempt).sort();
    const reviewed = [...TENANCY_EXEMPT_MODELS].filter((name) => models().includes(name)).sort();
    expect(declared).toEqual(reviewed);
  });

  it('gives every non-exempt model a required, indexed accountId', () => {
    for (const name of models().filter((n) => !isExempt(n))) {
      const path = mongoose.models[name]!.schema.path('accountId');
      expect(path, `${name} must declare accountId`).toBeDefined();
      expect(path.options['required'], `${name}.accountId must be required`).toBe(true);
      expect(path.options['index'], `${name}.accountId must be indexed`).toBe(true);
      expect(path.instance, `${name}.accountId must be an ObjectId`).toBe('ObjectId');
    }
  });

  it('never enables autoIndex on a schema', () => {
    for (const name of models()) {
      expect(mongoose.models[name]!.schema.get('autoIndex'), `${name}`).not.toBe(true);
    }
  });

  /**
   * Two collections are append-only event logs whose own `at` field IS the timestamp, so
   * Mongoose's createdAt/updatedAt pair would be redundant — and `at` is also the TTL
   * anchor. Every other model must carry timestamps. The exception list is explicit so
   * adding to it is a reviewed act rather than a default.
   */
  const EVENT_LOG_MODELS = ['AuditLog', 'UsageEvent'];

  it('timestamps every model except the append-only event logs', () => {
    const settings = models().map((name) => ({
      name,
      timestamps: mongoose.models[name]!.schema.get('timestamps'),
    }));

    const missing = settings
      .filter((entry) => !EVENT_LOG_MODELS.includes(entry.name))
      .filter((entry) => entry.timestamps !== true);
    expect(missing).toEqual([]);

    const eventLogs = settings.filter((entry) => EVENT_LOG_MODELS.includes(entry.name));
    expect(eventLogs.filter((entry) => entry.timestamps !== false)).toEqual([]);
  });

  it('gives every append-only event log the `at` field it uses instead', () => {
    const withoutAt = EVENT_LOG_MODELS.filter((name) => !mongoose.models[name]?.schema.path('at'));
    expect(withoutAt).toEqual([]);
  });
});

describe('secret handling invariants (S1)', () => {
  /** Every path whose name says it holds key material, across every model. */
  const secretPaths = () => {
    const found: { model: string; path: string }[] = [];
    for (const name of models()) {
      mongoose.models[name]!.schema.eachPath((pathName) => {
        if (
          /^(encryptedSecret|wrapped|passwordHash|mfaSecret|csrfSecret|tokenHash|slackWebhookSecret|identitySecret)$/.test(
            pathName,
          )
        ) {
          found.push({ model: name, path: pathName });
        }
      });
    }
    return found;
  };

  it('found the secret-bearing paths it means to police', () => {
    const paths = secretPaths().map((p) => `${p.model}.${p.path}`);
    for (const expected of [
      'ProviderKey.encryptedSecret',
      'DataKey.wrapped',
      'User.passwordHash',
      'Session.csrfSecret',
      'Bot.slackWebhookSecret',
      'Account.identitySecret',
    ]) {
      expect(paths).toContain(expected);
    }
  });

  it('never selects a secret-bearing path by default', () => {
    // tokenHash is the lookup key for its own document, so it must stay selectable.
    const mustBeHidden = secretPaths().filter(({ path }) => path !== 'tokenHash');
    const exposed = mustBeHidden.filter(
      ({ model, path }) => mongoose.models[model]!.schema.path(path).options['select'] !== false,
    );
    expect(
      exposed.map((p) => `${p.model}.${p.path}`),
      'must be select: false',
    ).toEqual([]);
  });

  it('strips secrets from toJSON even when explicitly selected', () => {
    const cases: [string, Record<string, unknown>, string][] = [
      [
        'ProviderKey',
        { encryptedSecret: { iv: 'a', ct: 'b', tag: 'c', dekId: 'd' } },
        'encryptedSecret',
      ],
      ['DataKey', { wrapped: { iv: 'a', ct: 'b', tag: 'c' } }, 'wrapped'],
      ['User', { passwordHash: 'argon2id$leak' }, 'passwordHash'],
      ['Session', { csrfSecret: 'leak' }, 'csrfSecret'],
      [
        'Bot',
        { slackWebhookSecret: { iv: 'a', ct: 'leak', tag: 'c', dekId: 'd' } },
        'slackWebhookSecret',
      ],
      [
        'Account',
        { identitySecret: { iv: 'a', ct: 'leak', tag: 'c', dekId: 'd' } },
        'identitySecret',
      ],
    ];

    for (const [modelName, fields, secretField] of cases) {
      const ModelCtor = mongoose.models[modelName] as unknown as new (
        fields: Record<string, unknown>,
      ) => { toJSON: () => unknown };
      const serialized = JSON.stringify(new ModelCtor(fields).toJSON());
      expect(serialized, `${modelName}.${secretField} must not survive toJSON`).not.toContain(
        secretField,
      );
      expect(serialized).not.toContain('leak');
      expect(serialized).not.toContain('__v');
    }
  });
});

describe('frozen bots stub', () => {
  it('keeps the six E1 paths, which later epics may only add to', () => {
    const paths = Object.keys(mongoose.models['Bot']!.schema.paths);
    for (const frozen of BOT_E1_PATHS) {
      expect(paths, `frozen path ${frozen} must remain`).toContain(frozen);
    }
  });
});
