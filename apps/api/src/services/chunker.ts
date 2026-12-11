import { ChunkType, ParsedBlock } from '@docchat/shared';

export interface StructuredChunk {
  chunkIndex: number;
  chunkType: ChunkType;
  sectionPath: string | null;
  pageStart: number;
  pageEnd: number;
  content: string;
  contextualText: string;
}

const PROSE_TARGET_CHARS = 2000; // ~500 tokens
const PROSE_HARD_CAP_CHARS = 2600; // ~650 tokens
const PROSE_OVERLAP_CHARS = 300; // ~75 tokens
const TABLE_MAX_CHARS = 3200; // ~800 tokens

export function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function formatContextualText(
  documentTitle: string,
  versionNumber: number,
  sectionPath: string | null,
  pageStart: number,
  pageEnd: number,
  content: string,
): string {
  return [
    `Document: ${documentTitle} (v${versionNumber})`,
    `Section: ${sectionPath || 'General'}`,
    `Pages: ${pageStart}-${pageEnd}`,
    '---',
    content,
  ].join('\n');
}

function splitMarkdownTable(tableMarkdown: string): string[] {
  if (tableMarkdown.length <= TABLE_MAX_CHARS) {
    return [tableMarkdown];
  }

  const lines = tableMarkdown.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length <= 2) {
    return [tableMarkdown];
  }

  const headerPrefix = `${lines[0]}\n${lines[1]}`;
  const dataRows = lines.slice(2);
  const subTables: string[] = [];

  let currentRows: string[] = [];
  let currentLen = headerPrefix.length;

  for (const row of dataRows) {
    if (currentRows.length > 0 && currentLen + row.length + 1 > TABLE_MAX_CHARS) {
      subTables.push(`${headerPrefix}\n${currentRows.join('\n')}`);
      currentRows = [row];
      currentLen = headerPrefix.length + 1 + row.length;
    } else {
      currentRows.push(row);
      currentLen += 1 + row.length;
    }
  }

  if (currentRows.length > 0) {
    subTables.push(`${headerPrefix}\n${currentRows.join('\n')}`);
  }

  return subTables;
}

function splitLongProse(text: string): string[] {
  if (text.length <= PROSE_HARD_CAP_CHARS) {
    return [text];
  }

  const pieces: string[] = [];
  let start = 0;

  while (start < text.length) {
    let end = Math.min(start + PROSE_TARGET_CHARS, text.length);
    if (end < text.length) {
      // Prefer breaking on paragraph or sentence boundary
      const windowSlice = text.slice(start, Math.min(start + PROSE_HARD_CAP_CHARS, text.length));
      const paraBreak = windowSlice.lastIndexOf('\n\n');
      const sentenceBreak = windowSlice.lastIndexOf('. ');
      const spaceBreak = windowSlice.lastIndexOf(' ');

      if (paraBreak > PROSE_TARGET_CHARS * 0.5) {
        end = start + paraBreak;
      } else if (sentenceBreak > PROSE_TARGET_CHARS * 0.5) {
        end = start + sentenceBreak + 1;
      } else if (spaceBreak > PROSE_TARGET_CHARS * 0.4) {
        end = start + spaceBreak;
      }
    }

    const slice = text.slice(start, end).trim();
    if (slice) {
      pieces.push(slice);
    }
    if (end >= text.length) break;
    start = Math.max(start + 1, end - PROSE_OVERLAP_CHARS);
  }

  return pieces;
}

export function buildStructuredChunks(
  blocks: ParsedBlock[],
  documentTitle: string,
  versionNumber: number,
): StructuredChunk[] {
  const chunks: StructuredChunk[] = [];
  let currentSection: string | null = null;
  let proseTexts: string[] = [];
  let prosePageStart: number | null = null;
  let prosePageEnd: number | null = null;

  const pushChunk = (
    chunkType: ChunkType,
    sectionPath: string | null,
    pageStart: number,
    pageEnd: number,
    content: string,
  ) => {
    const trimmed = content.trim();
    if (!trimmed) return;
    chunks.push({
      chunkIndex: chunks.length,
      chunkType,
      sectionPath,
      pageStart,
      pageEnd,
      content: trimmed,
      contextualText: formatContextualText(
        documentTitle,
        versionNumber,
        sectionPath,
        pageStart,
        pageEnd,
        trimmed,
      ),
    });
  };

  const flushProse = () => {
    if (proseTexts.length === 0 || prosePageStart === null || prosePageEnd === null) {
      proseTexts = [];
      prosePageStart = null;
      prosePageEnd = null;
      return;
    }

    const merged = proseTexts.join('\n\n');
    const pieces = splitLongProse(merged);
    for (const piece of pieces) {
      pushChunk('text', currentSection, prosePageStart, prosePageEnd, piece);
    }

    // Carry trailing overlap into next prose group if needed?
    // Section/table flushes intentionally start fresh so sections never bleed together.
    proseTexts = [];
    prosePageStart = null;
    prosePageEnd = null;
  };

  for (const block of blocks) {
    const content = block.content.trim();
    if (!content) continue;

    if (block.type === 'heading') {
      flushProse();
      currentSection = content.replace(/^#+\s+/, '').slice(0, 180);
      continue;
    }

    if (block.type === 'table') {
      flushProse();
      const subTables = splitMarkdownTable(content);
      for (const sub of subTables) {
        pushChunk('table', currentSection, block.pageNumber, block.pageNumber, sub);
      }
      continue;
    }

    // Prose block
    const currentLen = proseTexts.reduce((acc, s) => acc + s.length + 2, 0);
    if (proseTexts.length > 0 && currentLen + content.length > PROSE_TARGET_CHARS) {
      flushProse();
    }

    if (prosePageStart === null) {
      prosePageStart = block.pageNumber;
    }
    prosePageEnd = block.pageNumber;
    proseTexts.push(content);
  }

  flushProse();
  return chunks;
}
