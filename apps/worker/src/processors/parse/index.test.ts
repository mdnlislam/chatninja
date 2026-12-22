/**
 * The dispatch and the source-to-documents mapping, which are the two places a mistake is
 * silent: a mis-routed file parses as the wrong format, and a Q&A source that loses its
 * authoritative flag still ingests, still retrieves, and simply stops winning — docs/09 D3
 * would fail with nothing in any log to explain why.
 *
 * `parse.source` itself still owes an integration test — it really writes `documents` and
 * really enqueues `embed.document` — but the two decisions it makes on its own are covered
 * here against stubbed models: what it does with a document nothing changed (docs/05
 * § Dedupe, I5), and which failures fail the source rather than the job.
 */
import type * as Core from '@chatninja/core';
import type * as Db from '@chatninja/db';
import type { Job } from 'bullmq';
import { Types } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  documentsForSource,
  isAuthoritativeSource,
  MAX_FILE_BYTES,
  parseFile,
  parseSourceProcessor,
  setFileStore,
  setVirusScanner,
  type ParseableSource,
} from './index';

/**
 * The models and the queue, stubbed: `parse.source` is one function whose whole job is to
 * decide *which* writes to make, and those decisions are testable without Mongo.
 */
const stub = vi.hoisted(() => {
  const state = {
    source: null as Record<string, unknown> | null,
    /** What `documents` already holds for this urlOrName, i.e. the previous sync's result. */
    existing: null as { hash: string; status: string } | null,
    sourceUpdates: [] as Record<string, unknown>[],
    documentUpdates: [] as Record<string, unknown>[],
  };

  return {
    state,
    enqueue: vi.fn(() => Promise.resolve('job-1')),
    Source: {
      findById: () => Promise.resolve(state.source),
      updateOne: (_filter: unknown, update: Record<string, unknown>) => {
        state.sourceUpdates.push(update);
        return Promise.resolve({ acknowledged: true });
      },
    },
    CrawledDocument: {
      findOne: () => ({ select: () => ({ lean: () => Promise.resolve(state.existing) }) }),
      findOneAndUpdate: (_filter: unknown, update: Record<string, unknown>) => {
        state.documentUpdates.push(update);
        return Promise.resolve({ _id: { toHexString: () => 'doc-1' } });
      },
    },
  };
});

vi.mock('@chatninja/core', async () => ({
  ...(await vi.importActual<typeof Core>('@chatninja/core')),
  enqueue: stub.enqueue,
}));

// Only the two models are replaced: runWithTenant stays real, so the processor still runs
// inside the tenant context defineProcessor establishes.
vi.mock('@chatninja/db', async () => ({
  ...(await vi.importActual<typeof Db>('@chatninja/db')),
  Source: stub.Source,
  CrawledDocument: stub.CrawledDocument,
}));

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** An in-memory MinIO and an always-clean ClamAV; both seams are the integrator's to wire. */
function installFile(content: string | Buffer, { clean = true, signature = '' } = {}): void {
  const buffer = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
  setFileStore({ get: () => Promise.resolve(buffer) });
  setVirusScanner({
    scan: () => Promise.resolve({ clean, ...(signature ? { signature } : {}) }),
  });
}

const fileSource = (filename: string, mime: string): ParseableSource => ({
  type: 'file',
  file: { fileKey: `acct/src/${filename}`, filename, mime },
});

afterEach(() => {
  setFileStore(undefined);
  setVirusScanner(undefined);
});

describe('parseFile', () => {
  it('routes by media type', async () => {
    const result = await parseFile({
      buffer: Buffer.from('plan\nPro\n', 'utf8'),
      filename: 'plans.csv',
      mime: 'text/csv',
    });
    expect(result.content).toBe('plan: Pro');
  });

  it('ignores a charset parameter on an otherwise known type', async () => {
    const result = await parseFile({
      buffer: Buffer.from('# Hi', 'utf8'),
      filename: 'a.md',
      mime: 'text/markdown; charset=utf-8',
    });
    expect(result.content).toBe('# Hi');
  });

  it('falls back to the extension, because browsers send octet-stream for .md and .csv', async () => {
    const result = await parseFile({
      buffer: Buffer.from('plan\nPro\n', 'utf8'),
      filename: 'plans.CSV',
      mime: 'application/octet-stream',
    });
    expect(result.content).toBe('plan: Pro');
  });

  it('rejects an unknown type with a message that names it and the alternatives', async () => {
    const result = await parseFile({
      buffer: Buffer.from('PK', 'utf8'),
      filename: 'archive.zip',
      mime: 'application/zip',
    });

    expect(result.content).toBe('');
    expect(result.error).toBe(
      'unsupported file type "application/zip" (.zip); Chat Ninja reads pdf, docx, txt, md and csv files',
    );
  });

  it('rejects a file with neither a usable type nor an extension', async () => {
    const result = await parseFile({ buffer: Buffer.alloc(4), filename: 'README', mime: '' });
    expect(result.error).toContain('unsupported file type "unknown"');
  });
});

describe('isAuthoritativeSource', () => {
  it('is true for qna and nothing else', () => {
    expect(isAuthoritativeSource('qna')).toBe(true);
    for (const type of ['website', 'url', 'file', 'text', 'notion']) {
      expect(isAuthoritativeSource(type)).toBe(false);
    }
  });
});

describe('documentsForSource', () => {
  it('turns a text source into exactly one document', async () => {
    const result = await documentsForSource({
      type: 'text',
      title: 'House rules',
      text: 'Refunds within 30 days.\n\nSupport answers in one business day.',
    });

    expect(result).toEqual({
      documents: [
        {
          urlOrName: 'House rules',
          title: 'House rules',
          content: 'Refunds within 30 days.\n\nSupport answers in one business day.',
          authoritative: false,
        },
      ],
    });
  });

  it('turns a Q&A source into one authoritative document', async () => {
    const result = await documentsForSource({
      type: 'qna',
      qna: { question: 'How do I get a refund?', answer: 'Email support within 30 days.' },
    });

    expect('documents' in result).toBe(true);
    if (!('documents' in result)) return;

    // docs/05 § Text and Q&A: one document per pair. docs/02 boosts the chunk x1.5.
    expect(result.documents).toHaveLength(1);
    expect(result.documents[0]?.authoritative).toBe(true);
    expect(result.documents[0]?.content).toBe(
      'Q: How do I get a refund?\nA: Email support within 30 days.',
    );
  });

  it('refuses a half-filled Q&A pair, which would retrieve a question with no answer', async () => {
    expect(
      await documentsForSource({ type: 'qna', qna: { question: 'Why?', answer: ' ' } }),
    ).toEqual({ error: 'a Q&A source needs both a question and an answer' });
  });

  it('refuses an empty text source rather than storing an empty document', async () => {
    expect(await documentsForSource({ type: 'text', text: '  \n ' })).toEqual({
      error: 'the source has no text',
    });
  });

  it('sends a website source back to the crawl queue instead of guessing', async () => {
    const result = await documentsForSource({ type: 'website' });
    expect('error' in result && result.error).toContain('does not handle a "website" source');
  });

  it('reads a file source through the store and the scanner', async () => {
    installFile('plan,price\nPro,49\n');

    const result = await documentsForSource(fileSource('plans.csv', 'text/csv'));

    expect(result).toEqual({
      documents: [
        {
          urlOrName: 'plans.csv',
          title: 'plans',
          content: 'plan: Pro\nprice: 49',
          authoritative: false,
        },
      ],
    });
  });

  it('refuses a file the scanner flags, naming the signature', async () => {
    installFile('anything', { clean: false, signature: 'Eicar-Test-Signature' });

    expect(await documentsForSource(fileSource('invoice.pdf', 'application/pdf'))).toEqual({
      error: 'the virus scan rejected this file (Eicar-Test-Signature)',
    });
  });

  it('refuses a file over the 20 MB limit docs/05 sets', async () => {
    installFile(Buffer.alloc(MAX_FILE_BYTES + 1));

    expect(await documentsForSource(fileSource('huge.txt', 'text/plain'))).toEqual({
      error: 'the file is 21 MB; the limit is 20 MB',
    });
  });

  it('refuses a file source with nothing stored', async () => {
    expect(await documentsForSource({ type: 'file', file: { filename: 'x.txt' } })).toEqual({
      error: 'the source has no stored file',
    });
  });

  it('passes a parser error through unchanged, so "no text layer" reaches the owner', async () => {
    installFile('this is not a pdf');

    const result = await documentsForSource(fileSource('scan.pdf', 'application/pdf'));
    expect('error' in result && result.error).toMatch(/^could not read the PDF: /);
  });

  it('throws — rather than failing the source — when the store is not wired', async () => {
    // Infrastructure, not content: BullMQ should retry it, and an unwired scanner must
    // never degrade into parsing unscanned bytes (docs/05 § File parsing).
    await expect(documentsForSource(fileSource('a.txt', 'text/plain'))).rejects.toThrow(
      /No file store is installed/,
    );

    setFileStore({ get: () => Promise.resolve(Buffer.from('hi')) });
    await expect(documentsForSource(fileSource('a.txt', 'text/plain'))).rejects.toThrow(
      /No virus scanner is installed/,
    );
  });

  it('routes a docx file source to the docx parser', async () => {
    installFile(Buffer.from('not really a docx', 'utf8'));

    const result = await documentsForSource(fileSource('handbook.docx', DOCX_MIME));
    expect('error' in result && result.error).toMatch(/^could not read the \.docx: /);
  });
});

describe('parse.source', () => {
  const sourceId = new Types.ObjectId();
  const botId = new Types.ObjectId();

  const job = {
    id: '7',
    name: 'parse.source',
    queueName: 'parse',
    data: {
      accountId: new Types.ObjectId().toHexString(),
      botId: botId.toHexString(),
      sourceId: sourceId.toHexString(),
    },
  } as unknown as Job;

  /** The `$set` of the nth recorded update; `.at()` so noUncheckedIndexedAccess stays honest. */
  const setOf = (updates: Record<string, unknown>[], index: number): Record<string, unknown> => {
    const update = updates.at(index);
    expect(update, `expected an update at ${index}`).toBeDefined();
    return (update?.['$set'] ?? {}) as Record<string, unknown>;
  };

  const textSource = (text: string): Record<string, unknown> => ({
    _id: sourceId,
    type: 'text',
    title: 'House rules',
    text,
  });

  beforeEach(() => {
    stub.state.source = null;
    stub.state.existing = null;
    stub.state.sourceUpdates = [];
    stub.state.documentUpdates = [];
    stub.enqueue.mockClear();
  });

  it('embeds a document on the first sync and leaves the source embedding', async () => {
    stub.state.source = textSource('Refunds within 30 days.');

    await parseSourceProcessor(job);

    expect(stub.enqueue).toHaveBeenCalledTimes(1);
    expect(setOf(stub.state.documentUpdates, 0)['status']).toBe('parsed');
    // `ready` belongs to the embed stage: the source is not answerable until vectors exist.
    expect(setOf(stub.state.sourceUpdates, -1)['status']).toBe('embedding');
  });

  it('neither re-embeds nor demotes a document nothing changed', async () => {
    /*
     * docs/05 § Dedupe and I5 ("exactly 3 documents re-embedded, embedding call count
     * asserted"). The second assertion is the one that bites: writing `parsed` over a
     * document we deliberately did not re-embed makes it claim it has no vectors, and the
     * *third* sync would then re-embed every untouched document on the customer's key.
     */
    stub.state.source = textSource('Refunds within 30 days.');
    await parseSourceProcessor(job);

    const hash = setOf(stub.state.documentUpdates, 0)['hash'];
    expect(typeof hash).toBe('string');

    // The embed stage has since run, so the row is `embedded`. Re-sync the unchanged source.
    stub.state.existing = { hash: String(hash), status: 'embedded' };
    stub.state.sourceUpdates = [];
    stub.state.documentUpdates = [];
    stub.enqueue.mockClear();

    await parseSourceProcessor(job);

    expect(stub.enqueue).not.toHaveBeenCalled();
    expect(setOf(stub.state.documentUpdates, 0)['status']).toBe('embedded');
    expect(setOf(stub.state.sourceUpdates, -1)['status']).toBe('ready');
  });

  it('re-embeds an unchanged document that never got its vectors', async () => {
    stub.state.source = textSource('Refunds within 30 days.');
    await parseSourceProcessor(job);

    const hash = String(setOf(stub.state.documentUpdates, 0)['hash']);
    // Same text, but the embed job failed last time: matching hashes are not enough.
    stub.state.existing = { hash, status: 'parsed' };
    stub.enqueue.mockClear();
    stub.state.documentUpdates = [];

    await parseSourceProcessor(job);

    expect(stub.enqueue).toHaveBeenCalledTimes(1);
    expect(setOf(stub.state.documentUpdates, 0)['status']).toBe('parsed');
  });

  it('re-embeds a document whose text changed', async () => {
    stub.state.source = textSource('Refunds within 30 days.');
    await parseSourceProcessor(job);

    stub.state.existing = {
      hash: String(setOf(stub.state.documentUpdates, 0)['hash']),
      status: 'embedded',
    };
    stub.state.source = textSource('Refunds within 14 days.');
    stub.enqueue.mockClear();

    await parseSourceProcessor(job);

    expect(stub.enqueue).toHaveBeenCalledTimes(1);
  });

  it('fails the source, not the job, when the content is unusable', async () => {
    // A content failure is permanent: three retries cannot give a Q&A pair its missing half.
    stub.state.source = { _id: sourceId, type: 'qna', qna: { question: 'Why?', answer: '' } };

    await expect(parseSourceProcessor(job)).resolves.toMatchObject({ status: 'error' });

    expect(stub.enqueue).not.toHaveBeenCalled();
    expect(setOf(stub.state.sourceUpdates, -1)).toMatchObject({
      status: 'error',
      error: 'a Q&A source needs both a question and an answer',
    });
  });

  it('throws — so BullMQ retries — when the source row has gone', async () => {
    stub.state.source = null;
    await expect(parseSourceProcessor(job)).rejects.toThrow(/no longer exists/);
  });
});
