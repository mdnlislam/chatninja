import { describe, expect, it } from 'vitest';

import { renderInline, renderMarkdown, safeHref } from './markdown';

/** Flattens a VNode tree to `[tagName, …]` plus the text it would display. */
function tags(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const child of node) tags(child, out);
    return out;
  }
  if (node && typeof node === 'object' && 'type' in node) {
    const vnode = node as { type: unknown; props: { children?: unknown } };
    if (typeof vnode.type === 'string') out.push(vnode.type);
    tags(vnode.props.children, out);
  }
  return out;
}

function text(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string') {
    out.push(node);
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) text(child, out);
    return out;
  }
  if (node && typeof node === 'object' && 'props' in node) {
    text((node as { props: { children?: unknown } }).props.children, out);
  }
  return out;
}

function props(node: unknown, tag: string): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (value && typeof value === 'object' && 'type' in value) {
      const vnode = value as { type: unknown; props: Record<string, unknown> };
      if (vnode.type === tag) found.push(vnode.props);
      walk(vnode.props['children']);
    }
  };
  walk(node);
  return found;
}

describe('safeHref', () => {
  it('passes http, https and mailto', () => {
    expect(safeHref('https://example.com/a')).toBe('https://example.com/a');
    expect(safeHref('http://example.com')).toBe('http://example.com/');
    expect(safeHref('mailto:a@b.com')).toBe('mailto:a@b.com');
  });

  /** The injection this function exists for. */
  it('refuses every scheme that can execute', () => {
    for (const href of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      ' javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
    ]) {
      expect(safeHref(href)).toBeNull();
    }
  });

  it('refuses a relative href, which is meaningless on the host page', () => {
    expect(safeHref('/pricing')).toBeNull();
  });
});

describe('renderInline', () => {
  it('renders bold, italic, code and links', () => {
    expect(tags(renderInline('**b** *i* `c` [l](https://e.test)', 'k'))).toEqual([
      'strong',
      'em',
      'code',
      'a',
    ]);
  });

  it('renders a dangerous link as plain text, keeping the label', () => {
    // No parentheses in the href: a markdown link's URL ends at the first `)`, so
    // `javascript:alert(1)` would be cut short by the grammar before the scheme check even
    // runs — and this test is about the scheme check.
    const rendered = renderInline('[click](javascript:alert`1`)', 'k');
    expect(tags(rendered)).toEqual([]);
    expect(text(rendered).join('')).toBe('click');
  });

  it('marks external links noopener', () => {
    const [anchor] = props(renderInline('[l](https://e.test)', 'k'), 'a');
    expect(anchor?.['rel']).toContain('noopener');
    expect(anchor?.['target']).toBe('_blank');
  });

  /**
   * The whole point of rendering to vnodes: markup in the model's output is TEXT. Preact
   * escapes it on render, and nothing here ever produces an element from it.
   */
  it('never turns markup in the text into an element', () => {
    const rendered = renderMarkdown('<img src=x onerror="alert(1)"> and <script>alert(1)</script>');
    expect(tags(rendered)).toEqual(['p']);
    expect(text(rendered).join('')).toContain('<img src=x onerror="alert(1)">');
  });
});

describe('renderMarkdown', () => {
  it('splits paragraphs on a blank line', () => {
    expect(tags(renderMarkdown('one\n\ntwo'))).toEqual(['p', 'p']);
  });

  it('keeps a single newline as a line break inside one paragraph', () => {
    expect(tags(renderMarkdown('one\ntwo'))).toEqual(['p', 'br']);
  });

  it('renders bullet and ordered lists', () => {
    expect(tags(renderMarkdown('- a\n- b'))).toEqual(['ul', 'li', 'li']);
    expect(tags(renderMarkdown('1. a\n2. b'))).toEqual(['ol', 'li', 'li']);
  });

  it('starts a new list when the kind changes', () => {
    expect(tags(renderMarkdown('- a\n1. b'))).toEqual(['ul', 'li', 'ol', 'li']);
  });

  it('renders a fenced code block', () => {
    const rendered = renderMarkdown('```js\nconst a = 1;\n```');
    expect(tags(rendered)).toEqual(['pre', 'code']);
    expect(text(rendered).join('')).toBe('const a = 1;');
  });

  /**
   * The renderer runs on every streamed token, so a half-written document is its NORMAL
   * input, not an edge case: an unterminated fence must show the code so far rather than
   * swallowing the rest of the answer.
   */
  it('renders a fence that has not closed yet', () => {
    const rendered = renderMarkdown('```\nconst a = 1;');
    expect(tags(rendered)).toEqual(['pre', 'code']);
    expect(text(rendered).join('')).toBe('const a = 1;');
  });

  it('renders a link that is still being typed as text', () => {
    expect(text(renderMarkdown('see [the docs'))).toEqual(['see [the docs']);
  });

  it('renders nothing for empty input', () => {
    expect(renderMarkdown('')).toEqual([]);
  });
});
