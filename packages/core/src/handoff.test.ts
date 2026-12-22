import { describe, expect, it } from 'vitest';

import { decideHandoff, looksLikeHandoffRequest, matchesKeyword } from './handoff';

const triggers = { onRequest: true, onDoubleFallback: true, keywords: [] as string[] };

describe('looksLikeHandoffRequest', () => {
  it('fires on the ways people actually ask', () => {
    for (const message of [
      'can I talk to a human',
      'I want to speak with someone',
      'connect me to support please',
      'Could I get a person?',
      'I need a real person',
      'human please',
      'transfer me to an agent',
      'agent please',
    ]) {
      expect(looksLikeHandoffRequest(message)).toBe(true);
    }
  });

  /**
   * The regression this function was written for: the first implementation matched the bare
   * words human/agent/person, and silenced the bot on ordinary product questions.
   */
  it('does not fire on a question that merely mentions a person', () => {
    for (const message of [
      'is this bot run by a human?',
      'which agent should I use for the CLI?',
      'the person who signed up owns the account, right?',
      'do you have a human resources module?',
      'what is a user agent string',
    ]) {
      expect(looksLikeHandoffRequest(message)).toBe(false);
    }
  });
});

describe('matchesKeyword', () => {
  it('matches a whole word only', () => {
    expect(matchesKeyword('I need a refund', ['refund'])).toBe(true);
    expect(matchesKeyword('refundable?', ['refund'])).toBe(false);
  });

  it('treats a keyword as text, not as a pattern', () => {
    expect(() => matchesKeyword('anything', ['('])).not.toThrow();
    expect(matchesKeyword('anything at all', ['.*'])).toBe(false);
    expect(matchesKeyword('price .* here', ['.*'])).toBe(true);
  });

  it('ignores blank keywords', () => {
    expect(matchesKeyword('hello', ['  '])).toBe(false);
  });
});

describe('decideHandoff', () => {
  const base = {
    message: 'how much does it cost',
    triggers,
    previousWasFallback: false,
    currentIsFallback: false,
    alreadyHandedOff: false,
  };

  it('returns null for an ordinary turn', () => {
    expect(decideHandoff(base)).toBeNull();
  });

  it('reports a request', () => {
    expect(decideHandoff({ ...base, message: 'talk to a human' })).toBe('visitor_requested');
  });

  it('honours the request trigger being switched off', () => {
    expect(
      decideHandoff({
        ...base,
        message: 'talk to a human',
        triggers: { ...triggers, onRequest: false },
      }),
    ).toBeNull();
  });

  it('reports a keyword even when the request trigger is off', () => {
    expect(
      decideHandoff({
        ...base,
        message: 'I want a refund',
        triggers: { onRequest: false, onDoubleFallback: false, keywords: ['refund'] },
      }),
    ).toBe('keyword');
  });

  /** docs/10 acceptance H2. */
  it('reports two consecutive fallbacks', () => {
    expect(decideHandoff({ ...base, previousWasFallback: true, currentIsFallback: true })).toBe(
      'double_fallback',
    );
  });

  it('does not report a single fallback', () => {
    expect(decideHandoff({ ...base, currentIsFallback: true })).toBeNull();
  });

  /** docs/10 acceptance H3: the card is shown once. */
  it('never re-triggers once handed off', () => {
    expect(
      decideHandoff({ ...base, message: 'talk to a human', alreadyHandedOff: true }),
    ).toBeNull();
  });
});
