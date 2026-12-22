/**
 * docs/05 § File parsing ("txt/md: as-is") and § Text and Q&A ("Text: single document.
 * Q&A: one document per pair, one chunk, `authoritative: true`").
 *
 * The authoritative flag is the assertion that matters: docs/02 § Retrieval math boosts an
 * authoritative chunk x1.5 in fusion, and that boost is the entire mechanism behind
 * docs/09 D3 — "add as Q&A" has to change the next answer.
 */
import { describe, expect, it } from 'vitest';

import {
  decodeText,
  parsePlain,
  qnaSourceDocument,
  textSourceDocument,
  titleFromFilename,
  titleFromMarkdown,
} from './plain';

const file = (text: string, filename = 'notes.md') => ({
  buffer: Buffer.from(text, 'utf8'),
  filename,
  mime: 'text/markdown',
});

describe('decodeText', () => {
  it('normalises CRLF and CR, so a heading is still line-anchored', () => {
    expect(decodeText(Buffer.from('# One\r\nbody\rmore', 'utf8'))).toBe('# One\nbody\nmore');
  });

  it('strips a BOM', () => {
    expect(decodeText(Buffer.from('﻿# One', 'utf8'))).toBe('# One');
  });
});

describe('parsePlain', () => {
  it('keeps the text as-is', () => {
    const result = parsePlain(file('# Refunds\n\nWithin 30 days.\n'));
    expect(result.error).toBeUndefined();
    expect(result.content).toBe('# Refunds\n\nWithin 30 days.');
  });

  it('takes its title from the first heading', () => {
    expect(parsePlain(file('# Refunds\n\nBody')).title).toBe('Refunds');
    expect(parsePlain(file('Plain body, no heading')).title).toBeUndefined();
  });

  it('reports an empty file rather than producing an empty document', () => {
    expect(parsePlain(file('   \n\n ')).error).toBe('the file is empty');
  });
});

describe('titleFromFilename', () => {
  it('reads a filename as a label', () => {
    expect(titleFromFilename('refund-policy_2024.pdf')).toBe('refund policy 2024');
    expect(titleFromFilename('/tmp/uploads/Handbook.docx')).toBe('Handbook');
  });

  it('keeps a dotfile whose whole name is the label', () => {
    expect(titleFromFilename('.env')).toBe('.env');
  });
});

describe('titleFromMarkdown', () => {
  it('finds a heading at any level and closes an ATX pair', () => {
    expect(titleFromMarkdown('body\n\n## Refunds ##\n')).toBe('Refunds');
  });

  it('ignores a hash that is not a heading', () => {
    expect(titleFromMarkdown('#notaheading\ntext')).toBeUndefined();
  });
});

describe('textSourceDocument', () => {
  it('makes one document from the whole paste', () => {
    const document = textSourceDocument({ text: 'Line one\nLine two', title: 'House rules' });

    expect(document).toEqual({
      urlOrName: 'House rules',
      title: 'House rules',
      content: 'Line one\nLine two',
      authoritative: false,
    });
  });

  it('falls back to the first heading, then to a label', () => {
    expect(textSourceDocument({ text: '# Refunds\nbody' }).title).toBe('Refunds');
    expect(textSourceDocument({ text: 'no heading' }).urlOrName).toBe('Pasted text');
  });

  it('treats a blank title as no title, rather than as one that beats the heading', () => {
    // `sources.title` is free text with a null default, so "   " is a value it can hold.
    expect(textSourceDocument({ text: '# Refunds\nbody', title: '   ' }).title).toBe('Refunds');
    expect(textSourceDocument({ text: '# Refunds\nbody', title: null }).title).toBe('Refunds');
  });

  it('is never authoritative: only a Q&A pair earns the boost', () => {
    expect(textSourceDocument({ text: 'anything' }).authoritative).toBe(false);
  });
});

describe('qnaSourceDocument', () => {
  it('marks the pair authoritative', () => {
    const document = qnaSourceDocument({
      question: 'How do I get a refund?',
      answer: 'Email support within 30 days.',
    });

    expect(document.authoritative).toBe(true);
    expect(document.title).toBe('How do I get a refund?');
  });

  it('keeps question and answer in one body, so a match retrieves both', () => {
    const document = qnaSourceDocument({ question: ' Q ? ', answer: ' A. ' });
    expect(document.content).toBe('Q: Q ?\nA: A.');
  });
});
