/**
 * Heading-aware recursive chunking — the last shaping step before embedding.
 *
 * docs/05-ingestion.md § Chunking is authoritative: "split on H1/H2/H3, then paragraphs,
 * then sentences; target 700 tokens (tiktoken `cl100k_base`), overlap 12%; prepend heading
 * path to each chunk (`"Pricing > Refunds\n..."`); never split tables mid-row; chunk `ord`
 * sequential." docs/02 § Retrieval math holds the same numbers; both read them from
 * CHUNKING in ./config.
 *
 * Two properties matter to the retrieval side (E4) and are therefore load-bearing here:
 *   - `content` is exactly what gets embedded and exactly what a citation snippet renders,
 *     so the heading path lives inside the text rather than beside it. "Refunds take five
 *     business days" retrieves badly alone; "Pricing > Refunds\nRefunds take five business
 *     days" also answers a question phrased about pricing.
 *   - `ord` is sequential and gapless per document, which is what the `(botId, documentId,
 *     ord)` index in docs/04 § chunks is for: a neighbour-expansion step can read ord±1
 *     without a second lookup structure.
 *
 * Structure is preserved instead of blindly windowed. A markdown table is cut only between
 * rows and each part repeats the header, because half a row is unparseable to the model and
 * a headerless row is unlabelled data. A fenced code block is never cut at all — an
 * oversized fence is allowed to exceed the target, since an unterminated fence misleads the
 * model about where code ends far worse than a long chunk hurts recall.
 */
import { Tiktoken, type TiktokenBPE } from 'js-tiktoken/lite';
import cl100kBaseRanks from 'js-tiktoken/ranks/cl100k_base';

import { CHUNKING } from './config';

/** One row of the `chunks` collection's text fields (docs/04 § chunks). */
export interface Chunk {
  /** Heading path + body, as embedded and as cited. */
  content: string;
  /** `"Pricing > Refunds"`; absent for text that precedes the first H1–H3. */
  heading?: string | undefined;
  /** Sequential from 0 across the whole document, gapless. */
  ord: number;
  /** cl100k_base token count of `content`, including the heading path. */
  tokens: number;
}

export interface ChunkOptions {
  /** Defaults to CHUNKING.targetTokens. */
  targetTokens?: number | undefined;
  /** Defaults to CHUNKING.overlapRatio. */
  overlapRatio?: number | undefined;
}

/**
 * Only the one rank table docs/05 names is imported, rather than reaching for
 * `getEncoding()` from the package root, which pulls every encoding's ranks (several MB of
 * base64 parsed at import) into a worker that will only ever use this one. Keying the table
 * off CHUNKING.encoding keeps the constant load-bearing: changing it is a type error here
 * until the matching ranks are added.
 */
const RANKS: Record<typeof CHUNKING.encoding, TiktokenBPE> = { cl100k_base: cl100kBaseRanks };

let encoder: Tiktoken | undefined;

/** Built on first use: constructing the BPE table costs ~100 ms and most processes never chunk. */
function encoding(): Tiktoken {
  encoder ??= new Tiktoken(RANKS[CHUNKING.encoding]);
  return encoder;
}

/** Token count under the embedding tokenizer (docs/05 § Chunking). */
export function countTokens(text: string): number {
  if (text === '') return 0;
  return encoding().encode(text).length;
}

/**
 * The separator to place before a unit when it is joined to the one ahead of it. Blocks are
 * rejoined with a blank line, lines within a block with a newline, sentences and words with
 * a space — so a chunk reads back as the markdown it was cut from.
 */
type Join = '\n\n' | '\n' | ' ';

/** The smallest piece the packer moves: never split further, never reordered. */
interface Unit {
  text: string;
  tokens: number;
  join: Join;
  /**
   * False for tables and code fences. They may be repeated as overlap only at the cost of
   * duplicating a whole structure into a neighbouring chunk, which reads as a second,
   * truncated table and pollutes the embedding — so overlap is taken from prose only.
   */
  overlappable: boolean;
}

type BlockKind = 'text' | 'table' | 'code';

interface Block {
  kind: BlockKind;
  text: string;
}

/** A run of blocks under one H1–H3 path. `path` is empty above the first heading. */
interface Section {
  path: string[];
  blocks: Block[];
}

const ATX_HEADING = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
/** A table's delimiter row: `|---|:--:|`, the line that makes the block above it a header. */
const TABLE_DELIMITER = /^ {0,3}\|?[\s:|-]*-[\s:|-]*\|[\s:|-]*$/;
const SENTENCE_BOUNDARY = /(?<=[.!?…]["')\]]?)\s+/;

/**
 * Split markdown into H1–H3 sections of blocks.
 *
 * Headings deeper than H3 stay in the body as ordinary text: docs/05 fixes the path at
 * three levels, and an H4 is usually a label for the paragraph right below it, which is
 * worth keeping adjacent to its content. Fences are tracked first so that a `# comment`
 * line inside a code block never rewrites the heading path.
 */
function parseSections(markdown: string): Section[] {
  const sections: Section[] = [];
  let path: string[] = [];
  let blocks: Block[] = [];
  let buffer: string[] = [];
  let fence: string | undefined;

  const flushBuffer = (): void => {
    if (buffer.length > 0) blocks.push(...classifyBuffer(buffer));
    buffer = [];
  };

  const flushSection = (): void => {
    flushBuffer();
    if (blocks.length > 0) sections.push({ path: [...path], blocks });
    blocks = [];
  };

  for (const line of markdown.split(/\r?\n/)) {
    if (fence !== undefined) {
      buffer.push(line);
      // A fence closes on a run of the same character at least as long as the opener.
      const marker = line.trim();
      if (marker.length >= fence.length && marker === fence[0]?.repeat(marker.length)) {
        fence = undefined;
        flushBuffer();
      }
      continue;
    }

    const open = FENCE_OPEN.exec(line);
    if (open?.[1] !== undefined) {
      flushBuffer();
      fence = open[1];
      buffer.push(line);
      continue;
    }

    const heading = ATX_HEADING.exec(line);
    const level = heading?.[1]?.length ?? 0;
    if (heading?.[2] !== undefined && level <= 3) {
      flushSection();
      // slice-then-push rather than index assignment, so H1 → H3 yields a two-level path
      // instead of a path with a hole in it.
      path = [...path.slice(0, level - 1), heading[2]];
      continue;
    }

    if (line.trim() === '') {
      flushBuffer();
      continue;
    }

    buffer.push(line);
  }

  flushSection();
  return sections;
}

/**
 * Turn one blank-line-delimited run of lines into blocks, separating a trailing table from
 * any prose that shares the run. Tables are recognised by their delimiter row, which is the
 * only line markdown guarantees a table has.
 */
function classifyBuffer(lines: string[]): Block[] {
  if (lines[0] !== undefined && FENCE_OPEN.test(lines[0])) {
    return [{ kind: 'code', text: lines.join('\n') }];
  }

  const start = lines.findIndex((line, i) => {
    const next = lines[i + 1];
    return line.trim().startsWith('|') && next !== undefined && TABLE_DELIMITER.test(next);
  });

  if (start === -1) return [{ kind: 'text', text: lines.join('\n') }];

  const blocks: Block[] = [];
  if (start > 0) blocks.push({ kind: 'text', text: lines.slice(0, start).join('\n') });
  blocks.push({ kind: 'table', text: lines.slice(start).join('\n') });
  return blocks;
}

/** Greedy packing of pieces that are each already within budget. */
function packWords(text: string, budget: number, join: Join): Unit[] {
  const words = text.split(/\s+/).filter((word) => word !== '');
  const units: Unit[] = [];
  let buffer: string[] = [];
  let tokens = 0;

  const flush = (): void => {
    if (buffer.length === 0) return;
    const packed = buffer.join(' ');
    units.push({
      text: packed,
      tokens: countTokens(packed),
      join: units.length === 0 ? join : ' ',
      overlappable: true,
    });
    buffer = [];
    tokens = 0;
  };

  for (const word of words) {
    const cost = countTokens(word) + 1;
    if (buffer.length > 0 && tokens + cost > budget) flush();
    buffer.push(word);
    tokens += cost;
  }
  flush();
  return units;
}

/**
 * The "recursive" half of the algorithm: a block that does not fit is split on the
 * strongest boundary it still contains — lines, then sentences, then words — so the coarsest
 * cut that works is always the one taken (docs/05 § Chunking).
 */
function textUnits(text: string, budget: number, join: Join): Unit[] {
  // trimEnd, not trim: leading whitespace is list indentation, which is the markdown.
  const body = text.trimEnd();
  if (body.trim() === '') return [];

  const tokens = countTokens(body);
  if (tokens <= budget) return [{ text: body, tokens, join, overlappable: true }];

  const lines = body.split('\n');
  if (lines.length > 1) return descend(lines, '\n', budget, join);

  const sentences = body.split(SENTENCE_BOUNDARY);
  if (sentences.length > 1) return descend(sentences, ' ', budget, join);

  return packWords(body, budget, join);
}

function descend(parts: string[], childJoin: Join, budget: number, join: Join): Unit[] {
  const units: Unit[] = [];
  for (const part of parts) {
    units.push(...textUnits(part, budget, units.length === 0 ? join : childJoin));
  }
  return units;
}

/**
 * Split a table between rows, repeating header and delimiter in every part. Cutting inside a
 * row is forbidden by docs/05; a row wider than the budget is therefore emitted whole.
 */
function tableUnits(text: string, budget: number): Unit[] {
  const tokens = countTokens(text);
  if (tokens <= budget) return [{ text, tokens, join: '\n\n', overlappable: false }];

  const lines = text.split('\n');
  const header = lines.slice(0, 2).join('\n');
  const headerTokens = countTokens(header);
  const units: Unit[] = [];
  let rows: string[] = [];
  let rowTokens = 0;

  const flush = (): void => {
    if (rows.length === 0) return;
    const part = `${header}\n${rows.join('\n')}`;
    units.push({ text: part, tokens: countTokens(part), join: '\n\n', overlappable: false });
    rows = [];
    rowTokens = 0;
  };

  for (const row of lines.slice(2)) {
    const cost = countTokens(row) + 1;
    if (rows.length > 0 && headerTokens + rowTokens + cost > budget) flush();
    rows.push(row);
    rowTokens += cost;
  }
  flush();
  return units.length > 0 ? units : [{ text, tokens, join: '\n\n', overlappable: false }];
}

function blockUnits(block: Block, budget: number): Unit[] {
  switch (block.kind) {
    // Never split, at any size: see the file header.
    case 'code':
      return [
        { text: block.text, tokens: countTokens(block.text), join: '\n\n', overlappable: false },
      ];
    case 'table':
      return tableUnits(block.text, budget);
    case 'text':
      return textUnits(block.text, budget, '\n\n');
  }
}

function render(units: Unit[], heading: string | undefined): string {
  const body = units.map((unit, i) => (i === 0 ? unit.text : unit.join + unit.text)).join('');
  return heading === undefined ? body : `${heading}\n${body}`;
}

/**
 * Split an already-extracted markdown document into embeddable chunks.
 *
 * Returns `[]` for an empty or whitespace-only document rather than one empty chunk, so a
 * source that parsed to nothing produces no Qdrant points to reconcile later.
 */
export function chunkMarkdown(markdown: string, options?: ChunkOptions): Chunk[] {
  const target = Math.max(1, Math.floor(options?.targetTokens ?? CHUNKING.targetTokens));
  const ratio = Math.min(Math.max(options?.overlapRatio ?? CHUNKING.overlapRatio, 0), 0.5);

  const chunks: Chunk[] = [];
  let ord = 0;

  for (const section of parseSections(markdown)) {
    const heading = section.path.length > 0 ? section.path.join(' > ') : undefined;
    // The heading path is repeated in every chunk of the section, so it is spent from the
    // token target rather than added on top of it. A pathological path never starves the
    // body below a quarter of the target.
    const prefixTokens = heading === undefined ? 0 : countTokens(`${heading}\n`);
    const budget = Math.max(target - prefixTokens, Math.ceil(target / 4));
    const overlapBudget = Math.floor(budget * ratio);

    const units = section.blocks.flatMap((block) => blockUnits(block, budget));

    let current: Unit[] = [];
    /** Leading units of `current` carried over as overlap; they are not new content. */
    let carried = 0;
    let tokens = 0;

    const emit = (): void => {
      const content = render(current, heading);
      chunks.push({
        content,
        ...(heading === undefined ? {} : { heading }),
        ord: ord++,
        tokens: countTokens(content),
      });
    };

    /** docs/05: 12% overlap. Taken as whole prose units so no chunk starts mid-sentence. */
    const overlapTail = (): Unit[] => {
      const tail: Unit[] = [];
      let total = 0;
      // Stops at index 1, never 0. Carrying *every* unit of the chunk just emitted would
      // make that chunk a strict substring of its successor — two Qdrant points, one of
      // them pure duplication, competing for the same slot in the top 6. It happens
      // whenever a short paragraph is flushed early by an oversized neighbour (a long code
      // fence, a wide table row), which is common in docs. Leaving one unit behind keeps
      // every chunk carrying at least one thing no other chunk has.
      for (let i = current.length - 1; i >= 1; i -= 1) {
        const unit = current[i];
        if (unit === undefined || !unit.overlappable) break;
        if (total + unit.tokens > overlapBudget) break;
        tail.unshift(unit);
        total += unit.tokens;
      }
      return tail;
    };

    for (const unit of units) {
      const cost = unit.tokens + (current.length > 0 ? 1 : 0);
      if (tokens + cost > budget) {
        if (current.length > carried) {
          emit();
          current = overlapTail();
        } else {
          // Nothing but carried overlap would be emitted — that chunk would duplicate its
          // predecessor. Drop the overlap and give the oversized unit a chunk of its own.
          current = [];
        }
        carried = current.length;
        tokens = current.reduce((sum, carriedUnit) => sum + carriedUnit.tokens, 0);
      }
      current.push(unit);
      tokens += unit.tokens + (current.length > 1 ? 1 : 0);
    }

    if (current.length > carried) emit();
  }

  return chunks;
}
