/**
 * The wire shape the Sources tab renders, and the record shape the pipeline reads.
 */
import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';

import { buildSourceFields, deriveTitle, serializeSource, type SourceRecord } from './serialize';

const record = (overrides: Partial<SourceRecord> = {}): SourceRecord =>
  ({
    _id: new Types.ObjectId(),
    botId: new Types.ObjectId(),
    type: 'text',
    title: 'Refund policy',
    status: 'ready',
    error: null,
    pages: 1,
    pagesTotal: 1,
    characters: 42,
    chunks: 2,
    schedule: 'manual',
    lastSyncedAt: null,
    embeddingModel: 'text-embedding-3-small',
    dimensions: 1536,
    website: null,
    file: null,
    qna: null,
    text: null,
    url: null,
    contentHash: null,
    createdAt: new Date('2026-09-16T00:00:00.000Z'),
    updatedAt: new Date('2026-09-16T00:00:00.000Z'),
    ...overrides,
  }) as SourceRecord;

describe('serializeSource', () => {
  it('exposes the id as a hex string and the counters the fair-use meter reads', () => {
    const source = record();
    expect(serializeSource(source)).toMatchObject({
      id: source._id.toHexString(),
      status: 'ready',
      pages: 1,
      characters: 42,
      chunks: 2,
    });
  });

  it('previews long text instead of echoing it back in a list response', () => {
    const serialized = serializeSource(record({ type: 'text', text: 'x'.repeat(5_000) }));
    expect((serialized.config?.['preview'] as string).length).toBe(200);
  });

  it('previews a Q&A answer but keeps the question, which is the label', () => {
    const serialized = serializeSource(
      record({ type: 'qna', qna: { question: 'How do refunds work?', answer: 'y'.repeat(900) } }),
    );
    expect(serialized.config).toMatchObject({ question: 'How do refunds work?' });
    expect((serialized.config?.['answer'] as string).length).toBe(200);
  });
});

describe('deriveTitle', () => {
  it('labels a crawl by host and path', () => {
    expect(
      deriveTitle({
        type: 'website',
        startUrl: 'https://example.com/docs/',
        includePatterns: [],
        excludePatterns: [],
        render: false,
        respectRobots: true,
      }),
    ).toBe('example.com/docs/');
  });

  it('drops a bare root path so the label is just the host', () => {
    expect(deriveTitle({ type: 'url', url: 'https://example.com/', render: false })).toBe(
      'example.com',
    );
  });

  it('uses the first line of pasted text and the question of a Q&A pair', () => {
    expect(deriveTitle({ type: 'text', text: 'Shipping\nWe ship worldwide.' })).toBe('Shipping');
    expect(deriveTitle({ type: 'qna', question: 'Do you ship to Canada?', answer: 'Yes' })).toBe(
      'Do you ship to Canada?',
    );
  });

  it('prefers an explicit title', () => {
    expect(deriveTitle({ type: 'text', title: 'Shipping policy', text: 'anything' })).toBe(
      'Shipping policy',
    );
  });
});

describe('buildSourceFields', () => {
  const botId = new Types.ObjectId();

  it('stores a single URL as a one-page crawl config as well as a bare url', () => {
    const fields = buildSourceFields(
      { type: 'url', url: 'https://a.test/x', render: true },
      botId,
      1,
    );
    expect(fields['url']).toBe('https://a.test/x');
    expect(fields['website']).toMatchObject({
      startUrl: 'https://a.test/x',
      render: true,
      maxPages: 1,
    });
  });

  it('persists the clamped page budget, not the requested one', () => {
    const fields = buildSourceFields(
      {
        type: 'website',
        startUrl: 'https://a.test',
        includePatterns: [],
        excludePatterns: [],
        render: false,
        respectRobots: true,
        maxPages: 50_000,
      },
      botId,
      12,
    );
    expect(fields['website']).toMatchObject({ maxPages: 12 });
  });

  it('counts characters up front for text and Q&A, which need no fetch to measure', () => {
    expect(buildSourceFields({ type: 'text', text: 'abcde' }, botId, 1)['characters']).toBe(5);
    expect(
      buildSourceFields({ type: 'qna', question: 'ab', answer: 'cde' }, botId, 1)['characters'],
    ).toBe(5);
  });
});
