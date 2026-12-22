/**
 * docs/02 § Scope by version freezes the v1.0 source list, and this schema is where that
 * freeze is enforced: a body for a type the pipeline cannot start must not reach the
 * database, and the bounds must match the model so validation fails at 400, never at 500.
 */
import { describe, expect, it } from 'vitest';

import { createSourceSchema, MAX_TEXT_CHARACTERS } from './schemas';

describe('createSourceSchema', () => {
  it('fills the crawler defaults docs/05 § Website crawler specifies', () => {
    const parsed = createSourceSchema.parse({
      type: 'website',
      startUrl: 'https://example.com/docs',
    });
    expect(parsed).toMatchObject({
      includePatterns: [],
      excludePatterns: [],
      render: false,
      respectRobots: true,
    });
  });

  it('accepts each of the four types a JSON body may create', () => {
    expect(createSourceSchema.safeParse({ type: 'url', url: 'https://a.test/x' }).success).toBe(
      true,
    );
    expect(createSourceSchema.safeParse({ type: 'text', text: 'hello' }).success).toBe(true);
    expect(createSourceSchema.safeParse({ type: 'qna', question: 'q', answer: 'a' }).success).toBe(
      true,
    );
  });

  it('rejects a file source: one is created by the upload flow after a virus scan', () => {
    const result = createSourceSchema.safeParse({ type: 'file', fileKey: 'k', filename: 'a.pdf' });
    expect(result.success).toBe(false);
  });

  it('rejects notion, which has no OAuth token before v1.1', () => {
    expect(createSourceSchema.safeParse({ type: 'notion', pageIds: ['x'] }).success).toBe(false);
  });

  it('rejects a start URL that is not a URL', () => {
    expect(createSourceSchema.safeParse({ type: 'website', startUrl: 'example.com' }).success).toBe(
      false,
    );
  });

  it('rejects empty and oversized content rather than storing it', () => {
    expect(createSourceSchema.safeParse({ type: 'text', text: '   ' }).success).toBe(false);
    expect(
      createSourceSchema.safeParse({ type: 'text', text: 'x'.repeat(MAX_TEXT_CHARACTERS + 1) })
        .success,
    ).toBe(false);
    // 20 000 is the `answer` maxlength on the model.
    expect(
      createSourceSchema.safeParse({ type: 'qna', question: 'q', answer: 'a'.repeat(20_001) })
        .success,
    ).toBe(false);
  });
});
