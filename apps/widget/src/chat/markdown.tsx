/**
 * The subset of markdown docs/08 § Features names: "links, lists, code, bold".
 *
 * This renders to Preact VNODES, never to an HTML string, and nothing here touches
 * `innerHTML` or `dangerouslySetInnerHTML`. That is the whole security argument: model
 * output is attacker-influenced text (a crawled page can ask the model to emit an
 * `<img onerror=…>`), and the only durable defence is that there is no code path from this
 * text to parsed HTML. A sanitizer would be a blocklist; this is a whitelist by construction.
 *
 * The second defence is on links: `safeHref` passes only http, https and mailto, so
 * `[click](javascript:…)` renders as inert text rather than as an anchor.
 */
import type { ComponentChildren, VNode } from 'preact';

const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

export function safeHref(href: string): string | null {
  try {
    // A base is required for relative hrefs; a relative link inside bot output is almost
    // always a crawled site's path, which is meaningless on the customer's page.
    const url = new URL(href, 'https://invalid.example');
    if (!SAFE_PROTOCOLS.has(url.protocol)) return null;
    if (url.origin === 'https://invalid.example' && url.protocol !== 'mailto:') return null;
    return url.href;
  } catch {
    return null;
  }
}

const INLINE = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\[[^\]]*\]\([^)\s]+\)|\*[^*\n]+\*)/g;

/** Bold, italic, inline code and links, in one pass over a single line. */
export function renderInline(text: string, keyPrefix: string): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  let index = 0;
  let match: RegExpExecArray | null;
  INLINE.lastIndex = 0;

  while ((match = INLINE.exec(text)) !== null) {
    if (match.index > index) out.push(text.slice(index, match.index));
    const token = match[0];
    const key = `${keyPrefix}-${String(match.index)}`;

    if (token.startsWith('**') || token.startsWith('__')) {
      out.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('`')) {
      out.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith('[')) {
      const close = token.indexOf('](');
      const label = token.slice(1, close);
      const href = safeHref(token.slice(close + 2, -1));
      out.push(
        href === null ? (
          label
        ) : (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer nofollow">
            {label === '' ? href : label}
          </a>
        ),
      );
    } else {
      out.push(<em key={key}>{token.slice(1, -1)}</em>);
    }
    index = match.index + token.length;
  }

  if (index < text.length) out.push(text.slice(index));
  return out;
}

/**
 * Block-level markdown: fenced code, bullet and ordered lists, and paragraphs.
 *
 * Written as an explicit line walk rather than a grammar because the input is a STREAM: the
 * last line is routinely half-typed, an unterminated ``` fence is the normal state for a
 * second or two, and the renderer runs on every token. Every branch here therefore has to
 * produce something sensible for a partial document.
 */
export function renderMarkdown(text: string): VNode[] {
  const lines = text.split('\n');
  const blocks: VNode[] = [];

  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let fence: { language: string; lines: string[] } | null = null;
  let key = 0;

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return;
    const body = paragraph.join('\n');
    blocks.push(
      <p key={`p${String(key++)}`}>
        {body.split('\n').flatMap((line, index) => {
          const rendered = renderInline(line, `p${String(key)}-${String(index)}`);
          return index === 0 ? rendered : [<br key={`br${String(index)}`} />, ...rendered];
        })}
      </p>,
    );
    paragraph = [];
  };

  const flushList = (): void => {
    if (!list) return;
    const items = list.items.map((item, index) => (
      <li key={`li${String(index)}`}>{renderInline(item, `l${String(key)}-${String(index)}`)}</li>
    ));
    blocks.push(
      list.ordered ? (
        <ol key={`o${String(key++)}`}>{items}</ol>
      ) : (
        <ul key={`u${String(key++)}`}>{items}</ul>
      ),
    );
    list = null;
  };

  for (const line of lines) {
    if (fence !== null) {
      if (line.trimEnd().startsWith('```')) {
        blocks.push(
          <pre key={`c${String(key++)}`}>
            <code>{fence.lines.join('\n')}</code>
          </pre>,
        );
        fence = null;
      } else {
        fence.lines.push(line);
      }
      continue;
    }

    if (line.trimStart().startsWith('```')) {
      flushParagraph();
      flushList();
      fence = { language: line.trim().slice(3), lines: [] };
      continue;
    }

    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ordered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet ?? ordered) {
      flushParagraph();
      const isOrdered = ordered !== null;
      const content = (ordered ?? bullet)![1] ?? '';
      if (list && list.ordered !== isOrdered) flushList();
      list ??= { ordered: isOrdered, items: [] };
      list.items.push(content);
      continue;
    }

    if (line.trim() === '') {
      flushParagraph();
      flushList();
      continue;
    }

    flushList();
    paragraph.push(line);
  }

  // A stream that stops mid-fence still shows the code it has so far.
  if (fence !== null) {
    blocks.push(
      <pre key={`c${String(key++)}`}>
        <code>{fence.lines.join('\n')}</code>
      </pre>,
    );
  }
  flushParagraph();
  flushList();

  return blocks;
}
