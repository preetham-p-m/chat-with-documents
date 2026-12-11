import mammoth from 'mammoth';
import { ParsedBlock, ParserExtractResponse } from '@docchat/shared';
import { config } from '../config';

const MARKDOWN_HEADING_RE = /^(#{1,6})\s+(.+)$/;
const TABLE_ROW_RE = /^\|.+\|$/;
const TABLE_SEP_RE = /^\|[\s:-]+(?:\|[\s:-]+)+\|?$/;

export function parseMarkdownOrTextBlocks(rawText: string): ParsedBlock[] {
  const normalized = rawText.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: ParsedBlock[] = [];

  let i = 0;
  let proseBuffer: string[] = [];

  const flushProse = () => {
    const joined = proseBuffer.join('\n').trim();
    if (joined) {
      blocks.push({ type: 'text', pageNumber: 1, content: joined });
    }
    proseBuffer = [];
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (MARKDOWN_HEADING_RE.test(trimmed)) {
      flushProse();
      blocks.push({ type: 'heading', pageNumber: 1, content: trimmed.replace(/^#+\s+/, '').trim() });
      i++;
      continue;
    }

    // Detect Markdown pipe table (header + separator + >=0 body rows)
    if (
      TABLE_ROW_RE.test(trimmed) &&
      i + 1 < lines.length &&
      TABLE_SEP_RE.test(lines[i + 1].trim())
    ) {
      flushProse();
      const tableLines: string[] = [trimmed, lines[i + 1].trim()];
      i += 2;
      while (i < lines.length && TABLE_ROW_RE.test(lines[i].trim())) {
        tableLines.push(lines[i].trim());
        i++;
      }
      blocks.push({ type: 'table', pageNumber: 1, content: tableLines.join('\n') });
      continue;
    }

    if (trimmed === '') {
      flushProse();
    } else {
      proseBuffer.push(line);
    }
    i++;
  }

  flushProse();
  return blocks;
}

function htmlTableToMarkdown(tableHtml: string): string {
  const rowMatches = [...tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
  const rows: string[][] = [];

  for (const rowMatch of rowMatches) {
    const cellMatches = [...rowMatch[1].matchAll(/<(?:th|td)[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)];
    const cells = cellMatches.map((m) =>
      m[1]
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\|/g, '\\|'),
    );
    if (cells.length > 0) {
      rows.push(cells);
    }
  }

  if (rows.length === 0) return '';
  const colCount = Math.max(...rows.map((r) => r.length));
  const padded = rows.map((r) => [...r, ...Array(colCount - r.length).fill('')]);
  const header = `| ${padded[0].join(' | ')} |`;
  const sep = `| ${Array(colCount).fill('---').join(' | ')} |`;
  const body = padded.slice(1).map((r) => `| ${r.join(' | ')} |`);
  return [header, sep, ...body].join('\n');
}

export async function extractDocumentBlocks(
  buffer: Buffer,
  mimeType: string,
  filename: string,
): Promise<ParserExtractResponse> {
  if (mimeType === 'application/pdf') {
    const formData = new FormData();
    formData.append('file', new Blob([new Uint8Array(buffer)], { type: 'application/pdf' }), filename);

    const response = await fetch(`${config.PARSER_URL}/extract`, {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(120_000),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`PDF parser error (${response.status}): ${text || response.statusText}`);
    }

    return (await response.json()) as ParserExtractResponse;
  }

  if (
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    // Convert to HTML first to preserve DOCX headings and tables
    const result = await mammoth.convertToHtml({ buffer });
    const html = result.value;
    const blocks: ParsedBlock[] = [];
    const tokenRe = /<(h[1-6]|table|p|li)[^>]*>([\s\S]*?)<\/\1>/gi;
    let match: RegExpExecArray | null;

    while ((match = tokenRe.exec(html)) !== null) {
      const tag = match[1].toLowerCase();
      const inner = match[2];
      if (tag === 'table') {
        const mdTable = htmlTableToMarkdown(match[0]);
        if (mdTable) {
          blocks.push({ type: 'table', pageNumber: 1, content: mdTable });
        }
      } else {
        const text = inner
          .replace(/<[^>]+>/g, ' ')
          .replace(/&nbsp;/gi, ' ')
          .replace(/&amp;/gi, '&')
          .replace(/&lt;/gi, '<')
          .replace(/&gt;/gi, '>')
          .replace(/\s+/g, ' ')
          .trim();
        if (!text) continue;
        blocks.push({
          type: tag.startsWith('h') ? 'heading' : 'text',
          pageNumber: 1,
          content: text,
        });
      }
    }

    if (blocks.length === 0) {
      const fallback = await mammoth.extractRawText({ buffer });
      return {
        pageCount: 1,
        warnings: [],
        blocks: parseMarkdownOrTextBlocks(fallback.value),
      };
    }

    return { pageCount: 1, warnings: [], blocks };
  }

  // Plain text / Markdown
  const text = buffer.toString('utf8');
  return {
    pageCount: 1,
    warnings: [],
    blocks: parseMarkdownOrTextBlocks(text),
  };
}
