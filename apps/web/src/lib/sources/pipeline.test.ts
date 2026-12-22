/**
 * The docs/05 § Pipeline fork: website and url are fetched, everything else is parsed.
 *
 * This is asserted on behaviour, not on the mapping table: what matters is that a Q&A source
 * reaches the queue that can turn it into a document (I4), and that a crawl keeps the
 * `resync` flag the change-detection path in I5 depends on.
 */
import { describe, expect, it, vi } from 'vitest';

const enqueue = vi.fn<(name: string, payload: Record<string, unknown>) => Promise<string>>(() =>
  Promise.resolve('job-1'),
);

vi.mock('@chatninja/core', () => ({
  enqueue: (name: string, payload: Record<string, unknown>) => enqueue(name, payload),
}));

const { enqueueIngest, entryJobFor } = await import('./pipeline');

describe('entryJobFor', () => {
  it('sends fetched types to the crawl queue', () => {
    expect(entryJobFor('website')).toBe('source.ingest');
    expect(entryJobFor('url')).toBe('source.ingest');
  });

  it('sends every type the crawler would refuse to the parse queue', () => {
    // apps/worker's source.ingest returns `skipped` for these; parse.source is what owns them.
    expect(entryJobFor('text')).toBe('parse.source');
    expect(entryJobFor('qna')).toBe('parse.source');
    expect(entryJobFor('file')).toBe('parse.source');
    expect(entryJobFor('notion')).toBe('parse.source');
  });
});

describe('enqueueIngest', () => {
  it('starts a crawl with the resync flag the change-detection path reads', async () => {
    enqueue.mockClear();
    await enqueueIngest({ type: 'website', sourceId: 's1', botId: 'b1', resync: true });
    expect(enqueue).toHaveBeenCalledWith('source.ingest', {
      sourceId: 's1',
      botId: 'b1',
      resync: true,
    });
  });

  it('starts a Q&A source on the parse queue, which is the only thing that reads it', async () => {
    enqueue.mockClear();
    await enqueueIngest({ type: 'qna', sourceId: 's2', botId: 'b1', resync: false });
    expect(enqueue).toHaveBeenCalledWith('parse.source', { sourceId: 's2', botId: 'b1' });
  });

  it('returns the job id so the route can hand it back to the caller', async () => {
    enqueue.mockClear();
    enqueue.mockResolvedValueOnce('job-42');
    await expect(
      enqueueIngest({ type: 'text', sourceId: 's3', botId: 'b1', resync: false }),
    ).resolves.toBe('job-42');
  });
});
