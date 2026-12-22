/**
 * When a conversation stops being the AI's. docs/10-handoff-v1.md § Triggers.
 *
 * Four triggers are specified. Three are decidable from text and history and live here;
 * the fourth (a guardrail hit with `escalate`) belongs to the guardrail classifier, which
 * is E7's, and is absent rather than half-implemented.
 *
 * docs/10 says the request trigger is "keywords + a mini-model check when keywords absent".
 * Only the keyword half is here: a model check costs the customer a provider call on EVERY
 * turn that is not obviously a handoff, which is the wrong trade for a v1.0 whose failure
 * mode is "the visitor types 'talk to a human' a second time". Recorded in DECISIONS-LOG.md.
 */
export type HandoffReason = 'visitor_requested' | 'double_fallback' | 'keyword';

export interface HandoffTriggers {
  onRequest: boolean;
  onDoubleFallback: boolean;
  keywords: readonly string[];
}

/**
 * Phrases that mean "stop answering, get me a person", as a whole-phrase match.
 *
 * The earlier `\b(human|agent|person|someone real)\b` fired on "is this run by a human?",
 * "which agent should I use?" and "the person who signed up" — three ordinary support
 * questions, each of which would have silenced the bot for the rest of the conversation.
 * Requiring a request verb next to the noun is what separates asking ABOUT a person from
 * asking FOR one.
 */
const REQUEST_PATTERNS: readonly RegExp[] = [
  /\b(?:talk|speak|chat)\s+(?:to|with)\s+(?:a\s+|an\s+|the\s+)?(?:human|person|someone|agent|representative|rep|support)\b/i,
  /\b(?:connect|transfer|put|pass)\s+me\s+(?:to|through|on)\b/i,
  /\b(?:can|could|may)\s+i\s+(?:get|have|speak\s+to)\s+(?:a\s+)?(?:human|person|agent)\b/i,
  /\b(?:i\s+(?:want|need|would\s+like))\s+(?:to\s+(?:talk|speak)\s+(?:to|with)\s+)?(?:a\s+)?(?:human|person|real\s+person|agent)\b/i,
  /\b(?:real|live)\s+(?:human|person|agent|support)\b/i,
  /\bhuman\s+(?:support|agent|please)\b/i,
  /\bagent\s+please\b/i,
];

export function looksLikeHandoffRequest(message: string): boolean {
  return REQUEST_PATTERNS.some((pattern) => pattern.test(message));
}

/**
 * Whole-word, case-insensitive match for a customer-configured keyword.
 *
 * The keyword is escaped before it becomes a pattern: it is customer input, and `(` or `*`
 * would otherwise either throw or turn into a wildcard that matches every message.
 */
export function matchesKeyword(message: string, keywords: readonly string[]): boolean {
  const haystack = message.toLowerCase();
  return keywords.some((keyword) => {
    const needle = keyword.trim().toLowerCase();
    if (needle === '') return false;
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|\\W)${escaped}(?:\\W|$)`, 'i').test(haystack);
  });
}

export interface HandoffDecisionInput {
  message: string;
  triggers: HandoffTriggers;
  /** Whether the bot's previous answer was the fallback. docs/10 trigger 2. */
  previousWasFallback: boolean;
  /** Whether THIS turn is about to return the fallback. */
  currentIsFallback: boolean;
  /** A conversation already in handoff never re-triggers (docs/10 acceptance H3). */
  alreadyHandedOff: boolean;
}

export function decideHandoff(input: HandoffDecisionInput): HandoffReason | null {
  if (input.alreadyHandedOff) return null;

  if (input.triggers.onRequest && looksLikeHandoffRequest(input.message)) {
    return 'visitor_requested';
  }
  if (matchesKeyword(input.message, input.triggers.keywords)) {
    return 'keyword';
  }
  if (input.triggers.onDoubleFallback && input.previousWasFallback && input.currentIsFallback) {
    return 'double_fallback';
  }
  return null;
}
