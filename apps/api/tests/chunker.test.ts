import assert from 'node:assert/strict';
import test from 'node:test';
import { ParsedBlock } from '@docchat/shared';
import { buildStructuredChunks } from '../src/services/chunker';

test('keeps small Markdown table intact in a single chunk with section context', () => {
  const blocks: ParsedBlock[] = [
    { type: 'heading', pageNumber: 2, content: '4.2 Pricing' },
    {
      type: 'table',
      pageNumber: 2,
      content: '| Tier | Fee |\n| --- | --- |\n| Basic | $10 |\n| Pro | $50 |',
    },
  ];

  const chunks = buildStructuredChunks(blocks, 'MSA.pdf', 2);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].chunkType, 'table');
  assert.equal(chunks[0].sectionPath, '4.2 Pricing');
  assert.equal(chunks[0].pageStart, 2);
  assert.ok(chunks[0].contextualText.includes('Document: MSA.pdf (v2)'));
  assert.ok(chunks[0].contextualText.includes('Section: 4.2 Pricing'));
  assert.ok(chunks[0].content.includes('| Pro | $50 |'));
});

test('splits oversized Markdown table at row boundaries and repeats header rows', () => {
  const header = '| ID | Description | Amount |\n| --- | --- | --- |';
  const rows = Array.from({ length: 80 }, (_, idx) => {
    const pad = 'X'.repeat(55);
    return `| R${idx + 1} | ${pad} | $${(idx + 1) * 10} |`;
  });
  const bigTable = `${header}\n${rows.join('\n')}`;

  const chunks = buildStructuredChunks(
    [{ type: 'table', pageNumber: 5, content: bigTable }],
    'Ledger.pdf',
    1,
  );

  assert.ok(chunks.length >= 2, 'Expected oversized table to split across multiple chunks');
  for (const chunk of chunks) {
    assert.equal(chunk.chunkType, 'table');
    assert.ok(chunk.content.startsWith(header), 'Every split table chunk must repeat header');
  }
});
