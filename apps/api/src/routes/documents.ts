import crypto from 'node:crypto';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { DocumentDTO, DocumentVersionDTO } from '@docchat/shared';
import { config } from '../config';
import { pool, withTransaction } from '../db/pool';
import { requireAuth } from '../middleware/auth';
import { AppError } from '../middleware/error';
import { buildStorageKey, storage } from '../services/storage';
import { cancelDocumentJobs, enqueueIngestJob } from '../services/worker';

export const documentsRouter = Router();
documentsRouter.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.MAX_UPLOAD_MB * 1024 * 1024,
    files: 1,
  },
});

const ALLOWED_TEXT_EXTS = new Set(['.txt', '.md', '.markdown']);

async function detectAndValidateFile(
  buffer: Buffer,
  originalFilename: string,
): Promise<{ mimeType: string; sha256: string }> {
  if (!buffer || buffer.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Uploaded file is empty.');
  }

  const ext = path.extname(originalFilename).toLowerCase();
  const { fileTypeFromBuffer } = await import('file-type');
  const detected = await fileTypeFromBuffer(buffer);

  if (detected) {
    if (detected.mime === 'application/pdf') {
      return { mimeType: 'application/pdf', sha256: sha256Hex(buffer) };
    }
    if (
      detected.mime ===
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      (detected.mime === 'application/zip' && ext === '.docx')
    ) {
      return {
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        sha256: sha256Hex(buffer),
      };
    }
    throw new AppError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      `Unsupported binary file type (${detected.mime}). Supported: PDF, DOCX, TXT, MD.`,
    );
  }

  // Fallback for plain text / markdown (validate UTF-8 and extension)
  if (!ALLOWED_TEXT_EXTS.has(ext)) {
    throw new AppError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Unsupported file format. Upload PDF, DOCX, TXT, or Markdown (.md).',
    );
  }

  // Reject binary payloads containing NUL bytes
  if (buffer.includes(0)) {
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'File contains binary bytes and is not valid UTF-8 text.');
  }

  const mimeType = ext === '.md' || ext === '.markdown' ? 'text/markdown' : 'text/plain';
  return { mimeType, sha256: sha256Hex(buffer) };
}

function sha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

interface VersionRow {
  id: string;
  document_id: string;
  version_number: number;
  original_filename: string;
  mime_type: string;
  file_size_bytes: string | number;
  status: DocumentVersionDTO['status'];
  error_message: string | null;
  page_count: number | null;
  chunk_count: number;
  is_active: boolean;
  warnings: string[];
  created_at: Date;
  indexed_at: Date | null;
}

function mapVersionRow(row: VersionRow): DocumentVersionDTO {
  return {
    id: row.id,
    documentId: row.document_id,
    versionNumber: row.version_number,
    originalFilename: row.original_filename,
    mimeType: row.mime_type,
    fileSizeBytes: Number(row.file_size_bytes),
    status: row.status,
    errorMessage: row.error_message,
    pageCount: row.page_count,
    chunkCount: row.chunk_count,
    isActive: row.is_active,
    warnings: Array.isArray(row.warnings) ? row.warnings : [],
    createdAt: row.created_at.toISOString(),
    indexedAt: row.indexed_at ? row.indexed_at.toISOString() : null,
  };
}

documentsRouter.get('/', async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const docsRes = await pool.query<{
      id: string;
      title: string;
      summary: string | null;
      suggested_questions: string[];
      current_version_id: string | null;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, title, summary, suggested_questions, current_version_id, created_at, updated_at
       FROM documents
       WHERE user_id = $1
       ORDER BY updated_at DESC`,
      [userId],
    );

    if (docsRes.rows.length === 0) {
      res.json({ documents: [] });
      return;
    }

    const docIds = docsRes.rows.map((d) => d.id);
    const versionsRes = await pool.query<VersionRow>(
      `SELECT id, document_id, version_number, original_filename, mime_type, file_size_bytes,
              status, error_message, page_count, chunk_count, is_active, warnings, created_at, indexed_at
       FROM document_versions
       WHERE document_id = ANY($1::uuid[]) AND user_id = $2
       ORDER BY version_number DESC`,
      [docIds, userId],
    );

    const versionsByDoc = new Map<string, DocumentVersionDTO[]>();
    for (const row of versionsRes.rows) {
      const list = versionsByDoc.get(row.document_id) ?? [];
      list.push(mapVersionRow(row));
      versionsByDoc.set(row.document_id, list);
    }

    const documents: DocumentDTO[] = [];
    for (const doc of docsRes.rows) {
      const versions = versionsByDoc.get(doc.id) ?? [];
      if (versions.length === 0) continue;
      const activeVersion = versions.find((v) => v.isActive) ?? null;
      const latestVersion = versions[0];
      documents.push({
        id: doc.id,
        title: doc.title,
        summary: doc.summary,
        suggestedQuestions: Array.isArray(doc.suggested_questions) ? doc.suggested_questions : [],
        activeVersion,
        latestVersion,
        createdAt: doc.created_at.toISOString(),
        updatedAt: doc.updated_at.toISOString(),
      });
    }

    res.json({ documents });
  } catch (err) {
    next(err);
  }
});

documentsRouter.post('/', upload.single('file'), async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const file = req.file;
    if (!file) {
      throw new AppError(400, 'VALIDATION_ERROR', 'A file is required.');
    }

    const { mimeType, sha256 } = await detectAndValidateFile(file.buffer, file.originalname);
    const rawTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const title = (rawTitle || file.originalname).slice(0, 200);

    const documentId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const versionNumber = 1;
    const storageKey = buildStorageKey(userId, documentId, versionNumber, sha256, file.originalname);

    await storage.write(storageKey, file.buffer);

    let createdDoc!: { created_at: Date; updated_at: Date };
    let createdVersion!: VersionRow;

    try {
      await withTransaction(async (client) => {
        const docInsert = await client.query<{ created_at: Date; updated_at: Date }>(
          `INSERT INTO documents (id, user_id, title)
           VALUES ($1, $2, $3)
           RETURNING created_at, updated_at`,
          [documentId, userId, title],
        );
        createdDoc = docInsert.rows[0];

        const verInsert = await client.query<VersionRow>(
          `INSERT INTO document_versions (
             id, document_id, user_id, version_number, storage_key,
             original_filename, mime_type, file_size_bytes, sha256_hash, status, is_active
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending', FALSE)
           RETURNING id, document_id, version_number, original_filename, mime_type, file_size_bytes,
                     status, error_message, page_count, chunk_count, is_active, warnings, created_at, indexed_at`,
          [
            versionId,
            documentId,
            userId,
            versionNumber,
            storageKey,
            file.originalname,
            mimeType,
            file.size,
            sha256,
          ],
        );
        createdVersion = verInsert.rows[0];
      });
    } catch (err) {
      await storage.deleteAll([storageKey]).catch(() => undefined);
      throw err;
    }

    await enqueueIngestJob({ documentId, versionId, userId });

    const versionDto = mapVersionRow(createdVersion);
    const document: DocumentDTO = {
      id: documentId,
      title,
      summary: null,
      suggestedQuestions: [],
      activeVersion: null,
      latestVersion: versionDto,
      createdAt: createdDoc.created_at.toISOString(),
      updatedAt: createdDoc.updated_at.toISOString(),
    };

    res.status(202).json({ document });
  } catch (err) {
    next(err);
  }
});

documentsRouter.post('/:id/versions', upload.single('file'), async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const documentId = req.params.id;
    const file = req.file;
    if (!file) {
      throw new AppError(400, 'VALIDATION_ERROR', 'A file is required.');
    }

    const { mimeType, sha256 } = await detectAndValidateFile(file.buffer, file.originalname);
    const versionId = crypto.randomUUID();
    let storageKey = '';

    const createdVersion = await withTransaction(async (client) => {
      const docRes = await client.query<{ id: string; current_version_id: string | null }>(
        `SELECT id, current_version_id FROM documents WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [documentId, userId],
      );
      const doc = docRes.rows[0];
      if (!doc) {
        throw new AppError(404, 'NOT_FOUND', 'Document not found.');
      }

      if (doc.current_version_id) {
        const activeRes = await client.query<{ sha256_hash: string }>(
          `SELECT sha256_hash FROM document_versions WHERE id = $1`,
          [doc.current_version_id],
        );
        if (activeRes.rows[0]?.sha256_hash === sha256) {
          throw new AppError(
            409,
            'DUPLICATE_VERSION',
            'This exact file is already the active version.',
          );
        }
      }

      const nextVerRes = await client.query<{ next_ver: number }>(
        `SELECT COALESCE(MAX(version_number), 0) + 1 AS next_ver
         FROM document_versions WHERE document_id = $1`,
        [documentId],
      );
      const versionNumber = nextVerRes.rows[0].next_ver;
      storageKey = buildStorageKey(userId, documentId, versionNumber, sha256, file.originalname);

      await storage.write(storageKey, file.buffer);

      const verInsert = await client.query<VersionRow>(
        `INSERT INTO document_versions (
           id, document_id, user_id, version_number, storage_key,
           original_filename, mime_type, file_size_bytes, sha256_hash, status, is_active
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending', FALSE)
         RETURNING id, document_id, version_number, original_filename, mime_type, file_size_bytes,
                   status, error_message, page_count, chunk_count, is_active, warnings, created_at, indexed_at`,
        [
          versionId,
          documentId,
          userId,
          versionNumber,
          storageKey,
          file.originalname,
          mimeType,
          file.size,
          sha256,
        ],
      );

      await client.query(`UPDATE documents SET updated_at = now() WHERE id = $1`, [documentId]);
      return verInsert.rows[0];
    }).catch(async (err) => {
      if (storageKey) {
        await storage.deleteAll([storageKey]).catch(() => undefined);
      }
      throw err;
    });

    await enqueueIngestJob({ documentId, versionId, userId });
    res.status(202).json({ version: mapVersionRow(createdVersion) });
  } catch (err) {
    next(err);
  }
});

documentsRouter.get('/:id/versions', async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const documentId = req.params.id;

    const ownerCheck = await pool.query(
      `SELECT id FROM documents WHERE id = $1 AND user_id = $2`,
      [documentId, userId],
    );
    if (ownerCheck.rows.length === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Document not found.');
    }

    const versionsRes = await pool.query<VersionRow>(
      `SELECT id, document_id, version_number, original_filename, mime_type, file_size_bytes,
              status, error_message, page_count, chunk_count, is_active, warnings, created_at, indexed_at
       FROM document_versions
       WHERE document_id = $1 AND user_id = $2
       ORDER BY version_number DESC`,
      [documentId, userId],
    );

    res.json({ versions: versionsRes.rows.map(mapVersionRow) });
  } catch (err) {
    next(err);
  }
});

documentsRouter.get('/:id/file', async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const documentId = req.params.id;

    const result = await pool.query<{
      storage_key: string;
      mime_type: string;
      original_filename: string;
    }>(
      `SELECT dv.storage_key, dv.mime_type, dv.original_filename
       FROM documents d
       JOIN document_versions dv ON dv.id = COALESCE(
         d.current_version_id,
         (SELECT id FROM document_versions WHERE document_id = d.id ORDER BY version_number DESC LIMIT 1)
       )
       WHERE d.id = $1 AND d.user_id = $2`,
      [documentId, userId],
    );

    const row = result.rows[0];
    if (!row || !(await storage.exists(row.storage_key))) {
      throw new AppError(404, 'NOT_FOUND', 'Document file not found.');
    }

    const safeDisplay = path.basename(row.original_filename).replace(/["\r\n]/g, '');
    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${safeDisplay}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    storage.readStream(row.storage_key).pipe(res);
  } catch (err) {
    next(err);
  }
});

documentsRouter.delete('/:id', async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const documentId = req.params.id;

    const storageKeys = await withTransaction(async (client) => {
      const docCheck = await client.query<{ id: string }>(
        `SELECT id FROM documents WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [documentId, userId],
      );
      if (docCheck.rows.length === 0) {
        throw new AppError(404, 'NOT_FOUND', 'Document not found.');
      }

      const keysRes = await client.query<{ storage_key: string }>(
        `SELECT storage_key FROM document_versions WHERE document_id = $1 AND user_id = $2`,
        [documentId, userId],
      );

      await client.query(`DELETE FROM documents WHERE id = $1 AND user_id = $2`, [
        documentId,
        userId,
      ]);

      return keysRes.rows.map((r) => r.storage_key);
    });

    await cancelDocumentJobs(documentId);
    await storage.deleteAll(storageKeys);

    res.status(204).send();
  } catch (err) {
    next(err);
  }
});
