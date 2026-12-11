import PgBoss from 'pg-boss';
import { config } from '../config';
import { pool, withTransaction } from '../db/pool';
import { embedTexts, generateDocumentBrief } from './ai';
import { buildStructuredChunks } from './chunker';
import { extractDocumentBlocks } from './parser';
import { storage } from './storage';

export const INGEST_QUEUE = 'ingest-document-version';

export interface IngestJobPayload {
  documentId: string;
  versionId: string;
  userId: string;
}

let bossInstance: PgBoss | null = null;

export function getBoss(): PgBoss {
  if (!bossInstance) {
    bossInstance = new PgBoss(config.DATABASE_URL);
  }
  return bossInstance;
}

export async function enqueueIngestJob(payload: IngestJobPayload): Promise<string | null> {
  const boss = getBoss();
  return boss.send(INGEST_QUEUE, payload, {
    retryLimit: 2,
    retryDelay: 5,
  });
}

export async function cancelDocumentJobs(documentId: string): Promise<void> {
  if (!bossInstance) return;
  try {
    const res = await pool.query<{ id: string }>(
      `SELECT id FROM pgboss.job
       WHERE name = $1
         AND state IN ('created', 'retry')
         AND data->>'documentId' = $2`,
      [INGEST_QUEUE, documentId],
    );
    for (const row of res.rows) {
      await bossInstance.cancel(INGEST_QUEUE, row.id).catch(() => undefined);
    }
  } catch {
    // Non-fatal if pgboss schema hasn't queued jobs yet; worker FOR UPDATE guard handles active jobs.
  }
}

function toVectorLiteral(vec: number[]): string {
  if (vec.length !== config.EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Embedding dimension mismatch: expected ${config.EMBEDDING_DIMENSIONS}, got ${vec.length}`,
    );
  }
  return `[${vec.join(',')}]`;
}

export async function processIngestJob(payload: IngestJobPayload): Promise<void> {
  const { documentId, versionId, userId } = payload;

  // Verify version + parent document still exist before starting
  const versionRes = await pool.query<{
    id: string;
    document_id: string;
    user_id: string;
    version_number: number;
    storage_key: string;
    original_filename: string;
    mime_type: string;
    title: string;
  }>(
    `SELECT dv.id, dv.document_id, dv.user_id, dv.version_number, dv.storage_key,
            dv.original_filename, dv.mime_type, d.title
     FROM document_versions dv
     JOIN documents d ON d.id = dv.document_id
     WHERE dv.id = $1 AND dv.document_id = $2 AND dv.user_id = $3`,
    [versionId, documentId, userId],
  );

  const version = versionRes.rows[0];
  if (!version) {
    // Document was deleted before worker picked up the job
    return;
  }

  await pool.query(
    `UPDATE document_versions SET status = 'processing', error_message = NULL WHERE id = $1`,
    [versionId],
  );

  try {
    const buffer = await storage.readBuffer(version.storage_key);
    const extracted = await extractDocumentBlocks(
      buffer,
      version.mime_type,
      version.original_filename,
    );

    const chunks = buildStructuredChunks(
      extracted.blocks,
      version.title,
      version.version_number,
    );

    if (chunks.length === 0) {
      throw new Error(
        extracted.warnings[0] ||
          'No extractable text or tables were found in this document.',
      );
    }

    // Batch embeddings (size 64)
    const embeddings: number[][] = [];
    const batchSize = 64;
    for (let i = 0; i < chunks.length; i += batchSize) {
      const batchTexts = chunks.slice(i, i + batchSize).map((c) => c.contextualText);
      const batchVectors = await embedTexts(batchTexts);
      embeddings.push(...batchVectors);
    }

    // Non-fatal Document Brief generation for unfamiliar third-party docs
    const fullExcerpt = chunks.map((c) => c.content).join('\n\n');
    const brief = await generateDocumentBrief(version.title, fullExcerpt);

    // Atomic commit & version swap with deletion race guard
    const committed = await withTransaction(async (client) => {
      const lockDoc = await client.query<{ id: string }>(
        `SELECT id FROM documents WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [documentId, userId],
      );
      if (lockDoc.rows.length === 0) {
        return false; // Deleted mid-ingestion
      }

      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const vec = toVectorLiteral(embeddings[i]);
        await client.query(
          `INSERT INTO document_chunks (
             document_id, version_id, user_id, chunk_index, chunk_type,
             section_path, page_start, page_end, content, contextual_text, embedding
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::vector)`,
          [
            documentId,
            versionId,
            userId,
            chunk.chunkIndex,
            chunk.chunkType,
            chunk.sectionPath,
            chunk.pageStart,
            chunk.pageEnd,
            chunk.content,
            chunk.contextualText,
            vec,
          ],
        );
      }

      // Deactivate any previous active version and activate this one atomically
      await client.query(
        `UPDATE document_versions
         SET is_active = FALSE
         WHERE document_id = $1 AND is_active = TRUE`,
        [documentId],
      );

      await client.query(
        `UPDATE document_versions
         SET is_active = TRUE,
             status = 'ready',
             page_count = $2,
             chunk_count = $3,
             warnings = $4::jsonb,
             indexed_at = now()
         WHERE id = $1`,
        [versionId, extracted.pageCount, chunks.length, JSON.stringify(extracted.warnings)],
      );

      await client.query(
        `UPDATE documents
         SET current_version_id = $2,
             summary = COALESCE($3, summary),
             suggested_questions = CASE WHEN $4::jsonb IS NOT NULL THEN $4::jsonb ELSE suggested_questions END,
             updated_at = now()
         WHERE id = $1`,
        [
          documentId,
          versionId,
          brief?.summary ?? null,
          brief ? JSON.stringify(brief.suggestedQuestions) : null,
        ],
      );

      // Purge superseded version chunks inside the exact same transaction
      await client.query(
        `DELETE FROM document_chunks WHERE document_id = $1 AND version_id <> $2`,
        [documentId, versionId],
      );

      return true;
    });

    if (!committed) {
      await storage.deleteAll([version.storage_key]).catch(() => undefined);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Document ingestion failed.';
    await pool
      .query(
        `UPDATE document_versions
         SET status = 'failed', error_message = $2
         WHERE id = $1`,
        [versionId, message.slice(0, 1000)],
      )
      .catch(() => undefined);
    throw err;
  }
}

export async function startWorker(): Promise<PgBoss> {
  const boss = getBoss();
  boss.on('error', (err) => {
    console.error('pg-boss error:', err);
  });
  await boss.start();
  await boss.createQueue(INGEST_QUEUE);
  await boss.work<IngestJobPayload>(INGEST_QUEUE, { batchSize: 1 }, async (jobs) => {
    for (const job of jobs) {
      await processIngestJob(job.data);
    }
  });
  return boss;
}

export async function stopWorker(): Promise<void> {
  if (bossInstance) {
    await bossInstance.stop({ graceful: true, timeout: 5000 });
    bossInstance = null;
  }
}
