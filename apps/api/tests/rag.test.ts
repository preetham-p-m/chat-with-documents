import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RetrievedChunk,
  buildSourcesXml,
  shouldAbstainBeforeLLM,
  verifyCitationsAndNormalize,
} from '../src/services/rag';

const sampleChunks: RetrievedChunk[] = [
  {
    chunkId: 'chunk-1',
    documentId: 'doc-1',
    documentTitle: 'Policy & "Rules".pdf',
    versionNumber: 2,
    chunkType: 'table',
    sectionPath: 'Termination',
    pageStart: 3,
    pageEnd: 3,
    content: '| Plan | Notice |\n| --- | --- |\n| Annual | 30 days |',
    cosineSimilarity: 0.72,
    rrfScore: 0.032,
    hasFtsMatch: true,
  },
];

test('verifyCitationsAndNormalize keeps valid citations and strips fabricated ones', () => {
  const result = verifyCitationsAndNormalize(
    'Annual plans require 30 days notice [C1], and penalties are waived [C99].',
    sampleChunks,
  );

  assert.equal(result.status, 'complete');
  assert.equal(result.cleanContent, 'Annual plans require 30 days notice [C1], and penalties are waived .');
  assert.equal(result.citations.length, 1);
  assert.equal(result.citations[0].citationIndex, 1);
  assert.equal(result.citations[0].versionNumber, 2);
});

test('verifyCitationsAndNormalize detects [ABSTAIN] prefix cleanly', () => {
  const result = verifyCitationsAndNormalize(
    '[ABSTAIN] The uploaded documents do not specify the refund window.',
    sampleChunks,
  );
  assert.equal(result.status, 'abstained');
  assert.equal(result.cleanContent, 'The uploaded documents do not specify the refund window.');
});

test('shouldAbstainBeforeLLM returns true when chunks are empty or low similarity without FTS', () => {
  assert.equal(shouldAbstainBeforeLLM([]), true);
  assert.equal(
    shouldAbstainBeforeLLM([
      { ...sampleChunks[0], cosineSimilarity: 0.12, hasFtsMatch: false },
    ]),
    true,
  );
  assert.equal(
    shouldAbstainBeforeLLM([
      { ...sampleChunks[0], cosineSimilarity: 0.12, hasFtsMatch: true },
    ]),
    false,
  );
});

test('buildSourcesXml escapes XML attribute characters safely', () => {
  const xml = buildSourcesXml(sampleChunks);
  assert.ok(xml.includes('document="Policy &amp; &quot;Rules&quot;.pdf"'));
  assert.ok(xml.includes('<source id="C1"'));
});
