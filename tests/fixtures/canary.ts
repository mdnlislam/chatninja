/**
 * The S1 canary.
 *
 * A single fixed string, seeded as a real provider-key secret, that must never appear in
 * a log line or an API response. The S1 suite searches for it with an exact string match
 * rather than a heuristic regex, so the assertion cannot pass by accident — and it also
 * asserts `[redacted]` appears at least once, which proves the redaction path ran instead
 * of the code never executing.
 */
export const S1_CANARY =
  process.env['S1_CANARY_KEY'] ?? 'sk-canary-S1-DO-NOT-LEAK-0000000000000000';

/** The same secret in the encodings a careless serializer might emit. */
export function canaryEncodings(): string[] {
  return [
    S1_CANARY,
    Buffer.from(S1_CANARY, 'utf8').toString('base64'),
    Buffer.from(S1_CANARY, 'utf8').toString('base64url'),
    Buffer.from(S1_CANARY, 'utf8').toString('hex'),
    encodeURIComponent(S1_CANARY),
  ];
}
