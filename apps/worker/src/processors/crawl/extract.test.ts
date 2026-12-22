/**
 * docs/05-ingestion.md § Website crawler (Extraction and Dedupe) and acceptance I2.
 *
 * Headings are asserted explicitly because docs/05 § Chunking splits on H1/H2/H3 and
 * prepends the heading path to every chunk: losing them here would quietly degrade every
 * grounded answer, and nothing downstream would fail.
 */
import { describe, expect, it } from 'vitest';

import {
  contentHash,
  extractFromHtml,
  MIN_TEXT_CHARS,
  normalizeText,
  renderDecision,
} from './extract';

const body = (inner: string): string => `
<!doctype html>
<html lang="en-GB">
  <head>
    <title>Refund policy — Acme</title>
    <meta name="description" content="How Acme handles refunds." />
  </head>
  <body>
    <nav><a href="/">Home</a><a href="/pricing">Pricing</a></nav>
    <div class="cookie-banner">We use cookies. <button>Accept all</button></div>
    <main><article>${inner}</article></main>
    <footer>© Acme. All rights reserved. Privacy policy. Terms of service.</footer>
  </body>
</html>`;

const article = `
  <h1>Refund policy</h1>
  <p>Acme refunds any licence within thirty days of purchase, for any reason at all, with no
  questions asked and no forms to complete beyond a single email to our support address.</p>
  <h2>How to request a refund</h2>
  <p>Email support@acme.test from the address you purchased with. We process refunds through
  Stripe, and the money is normally back on the original card within five working days.</p>
  <h3>Partial refunds</h3>
  <p>We do not issue partial refunds, because the licence is a one-time purchase rather than a
  subscription and there is nothing to pro-rate against.</p>
`;

describe('extractFromHtml', () => {
  const page = extractFromHtml(body(article), 'https://acme.test/refunds');

  it('preserves the heading hierarchy as ATX markdown', () => {
    expect(page.markdown).toContain('# Refund policy');
    expect(page.markdown).toContain('## How to request a refund');
    expect(page.markdown).toContain('### Partial refunds');
  });

  it('captures title, description and lang', () => {
    expect(page.title).toBe('Refund policy — Acme');
    expect(page.description).toBe('How Acme handles refunds.');
    expect(page.lang).toBe('en-GB');
  });

  it('strips nav, footer and the cookie banner', () => {
    expect(page.markdown).not.toMatch(/We use cookies/i);
    expect(page.markdown).not.toMatch(/All rights reserved/i);
    expect(page.text).not.toMatch(/Accept all/i);
  });

  it('keeps the prose', () => {
    expect(page.text).toContain('thirty days of purchase');
    expect(page.text).toContain('Partial refunds');
  });

  it('drops images, which contribute a URL and no answer', () => {
    const withImage = extractFromHtml(
      body(`${article}<p><img src="/diagram.png" alt="A diagram" /></p>`),
      'https://acme.test/refunds',
    );
    expect(withImage.markdown).not.toContain('diagram.png');
  });

  it('falls back to the body when the page is not article-shaped', () => {
    const linkIndex = extractFromHtml(
      `<html><body><main><h1>Docs</h1><ul><li><a href="/a">A</a></li></ul></main></body></html>`,
      'https://acme.test/docs',
    );
    expect(linkIndex.markdown).toContain('# Docs');
  });

  it('does not throw on empty or broken markup', () => {
    expect(extractFromHtml('', 'https://acme.test/').text).toBe('');
    expect(extractFromHtml('<p>unclosed', 'https://acme.test/').text).toContain('unclosed');
  });
});

describe('contentHash', () => {
  it('is stable across whitespace differences (docs/05 § Dedupe)', () => {
    const a = 'Refund policy\n\nWe refund within   thirty days.';
    const b = '  Refund policy\tWe refund within thirty days.  ';
    expect(contentHash(a)).toBe(contentHash(b));
  });

  it('ignores non-breaking spaces, which templates scatter through markup', () => {
    expect(contentHash('Thirty\u00a0days')).toBe(contentHash('Thirty days'));
  });

  it('changes when a word changes, so a re-crawl notices (I5)', () => {
    expect(contentHash('We refund within thirty days.')).not.toBe(
      contentHash('We refund within sixty days.'),
    );
  });

  it('is a sha256 hex digest', () => {
    expect(contentHash('x')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('hashes a page re-rendered with different wrapping identically', () => {
    const plain = extractFromHtml(body(article), 'https://acme.test/refunds');
    const rewrapped = extractFromHtml(
      body(article.replace(/\n\s+/g, ' ')),
      'https://acme.test/refunds',
    );
    expect(contentHash(plain.text)).toBe(contentHash(rewrapped.text));
  });
});

describe('normalizeText', () => {
  it('collapses every run of whitespace', () => {
    expect(normalizeText(' a \n\t b  ')).toBe('a b');
  });
});

describe('renderDecision', () => {
  it('renders when the source asked for it', () => {
    expect(renderDecision('x'.repeat(5000), true)).toEqual({ render: true, reason: 'requested' });
  });

  it('falls back to a render under 200 characters of text (I2)', () => {
    expect(renderDecision('x'.repeat(MIN_TEXT_CHARS - 1), false)).toEqual({
      render: true,
      reason: 'thin-text',
    });
    expect(renderDecision('', false).render).toBe(true);
  });

  it('leaves a well-populated static page alone', () => {
    expect(renderDecision('x'.repeat(MIN_TEXT_CHARS), false)).toEqual({
      render: false,
      reason: 'not-needed',
    });
  });

  it('measures the normalised text, not the raw whitespace', () => {
    // 199 characters of content padded with whitespace still needs a render.
    const padded = `${' '.repeat(400)}${'x'.repeat(MIN_TEXT_CHARS - 1)}${' '.repeat(400)}`;
    expect(renderDecision(padded, false).render).toBe(true);
  });

  it('decides a JS shell needs rendering (I2, render=false)', () => {
    const shell = extractFromHtml(
      '<html><body><div id="root"></div><script src="/app.js"></script></body></html>',
      'https://spa.test/',
    );
    expect(renderDecision(shell.text, false)).toEqual({ render: true, reason: 'thin-text' });
  });
});
