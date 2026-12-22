/**
 * Text that needs no decoding beyond the bytes: `.txt` and `.md` files (docs/05 § File
 * parsing, "txt/md: as-is"), and the two source types that are text to begin with
 * (docs/05 § Text and Q&A).
 */
import type { FileInput, ParsedDocument, ParsedFile } from './types';

const BYTE_ORDER_MARK = '\uFEFF';

/**
 * Bytes to the string the rest of the stage works on.
 *
 * Line endings are normalised because everything downstream is line-anchored: docs/05
 * § Chunking splits on H1/H2/H3, and a heading followed by `\r` is not a heading. The BOM
 * is stripped for the same reason — a leading U+FEFF hides the `#` of a first-line heading.
 */
export function decodeText(buffer: Buffer): string {
  const text = buffer.toString('utf8');
  return (text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text).replace(/\r\n?/g, '\n');
}

/** "pricing-2024.md" → "pricing 2024". The fallback when a file carries no title of its own. */
export function titleFromFilename(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  const stem = base.replace(/\.[^.]+$/, '');
  const cleaned = stem.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > 0 ? cleaned : base;
}

/** The first ATX heading, which is what a hand-written markdown file uses as its title. */
export function titleFromMarkdown(markdown: string): string | undefined {
  const match = /^#{1,6}[ \t]+(.+?)[ \t]*#*$/m.exec(markdown);
  const heading = match?.[1]?.trim();
  return heading !== undefined && heading.length > 0 ? heading : undefined;
}

export function parsePlain(input: FileInput): ParsedFile {
  const content = decodeText(input.buffer).trim();
  if (content.length === 0) return { content: '', error: 'the file is empty' };

  const title = titleFromMarkdown(content);
  return { content, ...(title === undefined ? {} : { title }) };
}

export interface TextSourceInput {
  text: string;
  title?: string | null | undefined;
}

/**
 * docs/05 § Text and Q&A: "Text: single document." Pasted text is never split into several
 * documents — the split that matters happens later, at chunk boundaries, and one document
 * per paste is what makes the sources list show one row for one thing the owner added.
 */
export function textSourceDocument(input: TextSourceInput): ParsedDocument {
  const content = decodeText(Buffer.from(input.text, 'utf8')).trim();
  // `?? ` alone would accept a whitespace-only title — `sources.title` is a free-text field
  // with a `null` default, so "   " is a value it really can hold — and that would both
  // suppress the heading fallback and label the row "Pasted text".
  const given = input.title?.trim();
  const title = given !== undefined && given.length > 0 ? given : titleFromMarkdown(content);

  return {
    urlOrName: title !== undefined && title.length > 0 ? title : 'Pasted text',
    ...(title === undefined || title.length === 0 ? {} : { title }),
    content,
    authoritative: false,
  };
}

export interface QnaSourceInput {
  question: string;
  answer: string;
}

/**
 * docs/05 § Text and Q&A: "Q&A: one document per pair, one chunk, `authoritative: true`."
 *
 * The question and the answer are rendered into one body on purpose: retrieval matches the
 * visitor's phrasing against the question, and the answer has to be in the same chunk or the
 * match retrieves a question with no answer attached. Keeping the pair whole is also what
 * lets docs/05 hold it to a single chunk — well under the 700-token target of docs/05
 * § Chunking — so the x1.5 authoritative boost (docs/02 § Retrieval math) lands on the whole
 * pair rather than on a fragment of it.
 */
export function qnaSourceDocument(input: QnaSourceInput): ParsedDocument {
  const question = input.question.trim();
  const answer = input.answer.trim();

  return {
    urlOrName: question,
    ...(question.length === 0 ? {} : { title: question }),
    content: `Q: ${question}\nA: ${answer}`,
    // The one flag docs/09 D3 turns on: "add as Q&A" must change the next answer.
    authoritative: true,
  };
}
