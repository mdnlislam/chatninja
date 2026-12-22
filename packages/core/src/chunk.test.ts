/**
 * docs/05-ingestion.md § Chunking · docs/02-decisions.md § Retrieval math.
 * No database, network or tokenizer download: js-tiktoken ships the rank table.
 */
import { describe, expect, it } from 'vitest';

import { chunkMarkdown, countTokens, type Chunk } from './chunk';
import { CHUNKING } from './config';

const sentence = (i: number): string =>
  `Sentence ${i} explains a refund policy detail that a support agent would otherwise have to look up by hand.`;

const paragraph = (count: number, offset = 0): string =>
  Array.from({ length: count }, (_, i) => sentence(i + offset)).join(' ');

const table = (rows: number): string =>
  [
    '| Plan | Price | Refund window |',
    '| --- | --- | --- |',
    ...Array.from(
      { length: rows },
      (_, i) => `| Plan ${i} | $${i * 10} | ${i} business days from the purchase date |`,
    ),
  ].join('\n');

const firstSentence = (text: string): string => (text.split(/(?<=[.!?])\s+/)[0] ?? '').trim();

/** `ord`s of chunks whose whole content is repeated inside another chunk — always empty. */
const subsumedChunks = (chunks: Chunk[]): number[] =>
  chunks
    .filter((chunk, i) =>
      chunks.some((other, j) => i !== j && other.content.includes(chunk.content)),
    )
    .map((chunk) => chunk.ord);

describe('countTokens', () => {
  it('counts under cl100k_base and treats the empty string as zero', () => {
    expect(countTokens('')).toBe(0);
    // " world" is a single token, so the pair is cheaper than the two words alone.
    expect(countTokens('hello world')).toBe(2);
    expect(countTokens(paragraph(1))).toBeGreaterThan(10);
  });
});

describe('heading paths', () => {
  const doc = [
    'An introduction that sits above every heading.',
    '',
    '# Pricing',
    'Prices are listed in USD.',
    '',
    '## Refunds',
    'Refunds take five business days.',
    '',
    '### Timing',
    'Timing depends on your bank.',
    '',
    '#### Bank holidays',
    'Holidays add a day.',
    '',
    '## Discounts',
    'Annual plans save twenty percent.',
  ].join('\n');

  it('nests H1 to H3 and leaves the pre-heading preamble unlabelled', () => {
    expect(chunkMarkdown(doc).map((chunk) => chunk.heading)).toEqual([
      undefined,
      'Pricing',
      'Pricing > Refunds',
      'Pricing > Refunds > Timing',
      'Pricing > Discounts',
    ]);
  });

  it('prepends the path to the content, as docs/05 spells it', () => {
    const refunds = chunkMarkdown(doc)[2];
    expect(refunds?.content).toBe('Pricing > Refunds\nRefunds take five business days.');
  });

  it('keeps H4 and deeper in the body rather than in the path', () => {
    const timing = chunkMarkdown(doc)[3];
    expect(timing?.heading).toBe('Pricing > Refunds > Timing');
    expect(timing?.content).toContain('#### Bank holidays');
  });

  it('does not treat a comment inside a code fence as a heading', () => {
    const fenced = ['# Setup', '', '```sh', '# Pricing', 'npm run dev', '```'].join('\n');
    expect(chunkMarkdown(fenced).map((chunk) => chunk.heading)).toEqual(['Setup']);
  });

  it('pops a level back out without leaving a hole in the path', () => {
    const skipped = ['# A', '', '### C', 'Body text.'].join('\n');
    expect(chunkMarkdown(skipped)[0]?.heading).toBe('A > C');
  });
});

describe('sizing', () => {
  it('splits a long headingless paragraph near the target', () => {
    const chunks = chunkMarkdown(paragraph(200));

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.heading).toBeUndefined();
    // Sentence boundaries make the fit approximate; nothing may blow past the target.
    for (const chunk of chunks) expect(chunk.tokens).toBeLessThanOrEqual(CHUNKING.targetTokens);
    // Every chunk but the last is packed, not dribbled out.
    for (const chunk of chunks.slice(0, -1)) {
      expect(chunk.tokens).toBeGreaterThan(CHUNKING.targetTokens * 0.7);
    }
  });

  it('reports the token count of the content it returns, heading path included', () => {
    for (const chunk of chunkMarkdown(`# Pricing\n\n${paragraph(60)}`)) {
      expect(chunk.tokens).toBe(countTokens(chunk.content));
      expect(chunk.content.startsWith('Pricing\n')).toBe(true);
    }
  });

  it('honours an overridden target', () => {
    const small = chunkMarkdown(paragraph(60), { targetTokens: 120 });
    expect(small.length).toBeGreaterThan(4);
    for (const chunk of small) expect(chunk.tokens).toBeLessThanOrEqual(120);
  });
});

describe('overlap', () => {
  it('starts each chunk with the tail of the one before it', () => {
    const chunks = chunkMarkdown(paragraph(200));
    expect(chunks.length).toBeGreaterThan(2);

    for (let i = 1; i < chunks.length; i += 1) {
      const opener = firstSentence(chunks[i]?.content ?? '');
      expect(chunks[i - 1]?.content).toContain(opener);
    }
  });

  it('keeps the overlap close to the configured ratio and never more', () => {
    const chunks = chunkMarkdown(paragraph(200));
    const previous = chunks[0]?.content ?? '';
    const shared = (chunks[1]?.content ?? '')
      .split(/(?<=[.!?])\s+/)
      .filter((part) => previous.includes(part.trim()) && part.trim() !== '')
      .join(' ');

    expect(countTokens(shared)).toBeGreaterThan(0);
    expect(countTokens(shared)).toBeLessThanOrEqual(
      CHUNKING.targetTokens * CHUNKING.overlapRatio + 1,
    );
  });

  it('produces no overlap at all when the ratio is zero', () => {
    const chunks = chunkMarkdown(paragraph(200), { overlapRatio: 0 });
    const opener = firstSentence(chunks[1]?.content ?? '');
    expect(chunks[0]?.content).not.toContain(opener);
  });

  it('never carries a whole chunk forward, so no chunk duplicates another', () => {
    // Regression: a short paragraph flushed early by an oversized neighbour (here a code
    // fence, in real docs just as often a wide table row) was small enough to fit the
    // overlap budget entirely, so the whole of it was carried into the next chunk. That
    // left chunk 0 a strict substring of chunk 1 — two Qdrant points for one piece of
    // text, both competing for a slot in the top 6.
    const fence = [
      '```ts',
      ...Array.from({ length: 60 }, (_, i) => `const value${i} = compute(${i}, 'argument');`),
      '```',
    ].join('\n');
    const chunks = chunkMarkdown(`# Snippet\n\nUse the helper.\n\n${fence}\n\nThat is all.`, {
      targetTokens: 200,
    });

    expect(chunks.length).toBeGreaterThan(1);
    expect(subsumedChunks(chunks)).toEqual([]);
  });
});

describe('tables', () => {
  it('leaves a table that fits inside one chunk', () => {
    const doc = `# Plans\n\nCompare the plans below.\n\n${table(3)}`;
    const chunks = chunkMarkdown(doc);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.content).toContain(table(3));
  });

  it('never splits mid-row, and repeats the header in every part', () => {
    const rows = table(120).split('\n');
    const chunks = chunkMarkdown(table(120), { targetTokens: 200 });

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      const lines = chunk.content.split('\n');
      // Every pipe line is a verbatim original row — no half rows anywhere.
      for (const line of lines) expect(rows).toContain(line);
      expect(lines[0]).toBe(rows[0]);
      expect(lines[1]).toBe(rows[1]);
    }
    // Every data row survives somewhere.
    for (const row of rows.slice(2)) {
      expect(chunks.some((chunk) => chunk.content.includes(row))).toBe(true);
    }
  });
});

describe('code fences', () => {
  const code = [
    '```ts',
    ...Array.from({ length: 60 }, (_, i) => `const value${i} = compute(${i}, 'argument');`),
    '```',
  ].join('\n');

  it('keeps an oversized fence whole rather than cutting it', () => {
    const doc = `# Snippet\n\nUse the helper.\n\n${code}\n\nThat is all.`;
    const chunks = chunkMarkdown(doc, { targetTokens: 200 });

    const fenced = chunks.filter((chunk) => chunk.content.includes('```'));
    expect(fenced).toHaveLength(1);
    expect(fenced[0]?.content).toContain(code);
    // A chunk that opens a fence closes it.
    for (const chunk of chunks) {
      expect((chunk.content.match(/```/g) ?? []).length % 2).toBe(0);
    }
  });
});

describe('degenerate documents', () => {
  it('yields nothing for an empty or whitespace-only document', () => {
    expect(chunkMarkdown('')).toEqual([]);
    expect(chunkMarkdown('   \n\n\t\n  ')).toEqual([]);
    // A heading with no body under it is not worth a point in Qdrant either.
    expect(chunkMarkdown('# Pricing\n\n   \n')).toEqual([]);
  });

  it('yields exactly one chunk for a short document', () => {
    const chunks = chunkMarkdown('Refunds take five business days.');
    expect(chunks).toEqual([
      {
        content: 'Refunds take five business days.',
        ord: 0,
        tokens: countTokens('Refunds take five business days.'),
      },
    ]);
  });
});

describe('ord', () => {
  it('is sequential and gapless across sections and structures', () => {
    const doc = [
      '# Pricing',
      paragraph(90),
      '',
      '## Plans',
      table(80),
      '',
      '## Refunds',
      paragraph(90, 500),
    ].join('\n\n');

    const chunks = chunkMarkdown(doc, { targetTokens: 200 });
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks.map((chunk) => chunk.ord)).toEqual(chunks.map((_, i) => i));
    // Overlap repeats parts of a neighbour; it must never repeat all of one.
    expect(subsumedChunks(chunks)).toEqual([]);
  });
});
