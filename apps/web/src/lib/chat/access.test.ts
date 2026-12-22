import { describe, expect, it } from 'vitest';

import { isBotMember } from './access';

const ACCOUNT_A = '66f000000000000000000001';
const ACCOUNT_B = '66f000000000000000000002';

describe('isBotMember (who may see the retrieval trace or override strictness)', () => {
  it('is false for an anonymous widget visitor', () => {
    expect(isBotMember(undefined, ACCOUNT_A)).toBe(false);
  });

  it('is true for a signed-in member of the bot account', () => {
    expect(isBotMember({ accountId: ACCOUNT_A }, ACCOUNT_A)).toBe(true);
  });

  it('is false for a signed-in user of ANOTHER account (cross-tenant read, CLAUDE.md rule 5)', () => {
    expect(isBotMember({ accountId: ACCOUNT_B }, ACCOUNT_A)).toBe(false);
  });
});
