import { Router } from 'express';
import {
  CitationDTO,
  ConversationDTO,
  MessageDTO,
  createConversationSchema,
  sendMessageSchema,
  updateConversationSchema,
} from '@docchat/shared';
import { pool } from '../db/pool';
import { requireAuth } from '../middleware/auth';
import { AppError } from '../middleware/error';
import {
  PriorTurn,
  runGroundedRagStream,
  saveAssistantMessageWithCitations,
} from '../services/rag';

export const conversationsRouter = Router();
conversationsRouter.use(requireAuth);

interface ConversationRow {
  id: string;
  title: string;
  scoped_document_ids: string[] | null;
  created_at: Date;
  updated_at: Date;
}

function mapConversation(row: ConversationRow): ConversationDTO {
  return {
    id: row.id,
    title: row.title,
    scopedDocumentIds: row.scoped_document_ids,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

async function validateOwnedDocumentIds(
  userId: string,
  docIds: string[] | null | undefined,
): Promise<string[] | null> {
  if (!docIds || docIds.length === 0) {
    return null;
  }
  const uniqueIds = [...new Set(docIds)];
  const res = await pool.query<{ id: string }>(
    `SELECT id FROM documents WHERE user_id = $1 AND id = ANY($2::uuid[])`,
    [userId, uniqueIds],
  );
  if (res.rows.length !== uniqueIds.length) {
    throw new AppError(404, 'NOT_FOUND', 'One or more scoped documents were not found.');
  }
  return uniqueIds;
}

conversationsRouter.get('/', async (req, res, next) => {
  try {
    const result = await pool.query<ConversationRow>(
      `SELECT id, title, scoped_document_ids, created_at, updated_at
       FROM conversations
       WHERE user_id = $1
       ORDER BY updated_at DESC`,
      [req.user!.id],
    );
    res.json({ conversations: result.rows.map(mapConversation) });
  } catch (err) {
    next(err);
  }
});

conversationsRouter.post('/', async (req, res, next) => {
  try {
    const parsed = createConversationSchema.parse(req.body ?? {});
    const scopedIds = await validateOwnedDocumentIds(req.user!.id, parsed.scopedDocumentIds);
    const title = parsed.title ?? 'New Chat';

    const result = await pool.query<ConversationRow>(
      `INSERT INTO conversations (user_id, title, scoped_document_ids)
       VALUES ($1, $2, $3)
       RETURNING id, title, scoped_document_ids, created_at, updated_at`,
      [req.user!.id, title, scopedIds],
    );

    res.status(201).json({ conversation: mapConversation(result.rows[0]) });
  } catch (err) {
    next(err);
  }
});

conversationsRouter.patch('/:id', async (req, res, next) => {
  try {
    const parsed = updateConversationSchema.parse(req.body ?? {});
    const convId = req.params.id;
    const userId = req.user!.id;

    const existing = await pool.query<ConversationRow>(
      `SELECT id, title, scoped_document_ids, created_at, updated_at
       FROM conversations WHERE id = $1 AND user_id = $2`,
      [convId, userId],
    );
    if (existing.rows.length === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Conversation not found.');
    }

    const nextTitle = parsed.title ?? existing.rows[0].title;
    const nextScope =
      parsed.scopedDocumentIds !== undefined
        ? await validateOwnedDocumentIds(userId, parsed.scopedDocumentIds)
        : existing.rows[0].scoped_document_ids;

    const updated = await pool.query<ConversationRow>(
      `UPDATE conversations
       SET title = $3, scoped_document_ids = $4, updated_at = now()
       WHERE id = $1 AND user_id = $2
       RETURNING id, title, scoped_document_ids, created_at, updated_at`,
      [convId, userId, nextTitle, nextScope],
    );

    res.json({ conversation: mapConversation(updated.rows[0]) });
  } catch (err) {
    next(err);
  }
});

conversationsRouter.get('/:id/messages', async (req, res, next) => {
  try {
    const convId = req.params.id;
    const userId = req.user!.id;

    const convCheck = await pool.query(
      `SELECT id FROM conversations WHERE id = $1 AND user_id = $2`,
      [convId, userId],
    );
    if (convCheck.rows.length === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Conversation not found.');
    }

    const msgRes = await pool.query<{
      id: string;
      role: 'user' | 'assistant';
      content: string;
      status: MessageDTO['status'];
      created_at: Date;
    }>(
      `SELECT id, role, content, status, created_at
       FROM messages
       WHERE conversation_id = $1
       ORDER BY created_at ASC`,
      [convId],
    );

    const msgIds = msgRes.rows.map((m) => m.id);
    const citationsByMsg = new Map<string, CitationDTO[]>();

    if (msgIds.length > 0) {
      const citRes = await pool.query<{
        message_id: string;
        citation_index: number;
        document_id: string;
        document_title: string;
        version_number: number;
        page_start: number | null;
        page_end: number | null;
        section_path: string | null;
        chunk_type: CitationDTO['chunkType'];
        excerpt: string;
        relevance_score: number;
      }>(
        `SELECT message_id, citation_index, document_id, document_title, version_number,
                page_start, page_end, section_path, chunk_type, excerpt, relevance_score
         FROM message_citations
         WHERE message_id = ANY($1::uuid[])
         ORDER BY citation_index ASC`,
        [msgIds],
      );

      for (const row of citRes.rows) {
        const list = citationsByMsg.get(row.message_id) ?? [];
        list.push({
          citationIndex: row.citation_index,
          documentId: row.document_id,
          documentTitle: row.document_title,
          versionNumber: row.version_number,
          pageStart: row.page_start,
          pageEnd: row.page_end,
          sectionPath: row.section_path,
          chunkType: row.chunk_type,
          excerpt: row.excerpt,
          relevanceScore: Number(row.relevance_score),
        });
        citationsByMsg.set(row.message_id, list);
      }
    }

    const messages: MessageDTO[] = msgRes.rows.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      status: m.status,
      citations: citationsByMsg.get(m.id) ?? [],
      createdAt: m.created_at.toISOString(),
    }));

    res.json({ messages });
  } catch (err) {
    next(err);
  }
});

conversationsRouter.post('/:id/messages', async (req, res, next) => {
  const userId = req.user!.id;
  const convId = req.params.id;

  let question: string;
  try {
    question = sendMessageSchema.parse(req.body).content;
  } catch (err) {
    next(err);
    return;
  }

  let conv: ConversationRow;
  let priorTurns: PriorTurn[];
  try {
    const convRes = await pool.query<ConversationRow>(
      `SELECT id, title, scoped_document_ids, created_at, updated_at
       FROM conversations WHERE id = $1 AND user_id = $2`,
      [convId, userId],
    );
    if (convRes.rows.length === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Conversation not found.');
    }
    conv = convRes.rows[0];

    const historyRes = await pool.query<{ role: 'user' | 'assistant'; content: string }>(
      `SELECT role, content
       FROM messages
       WHERE conversation_id = $1
       ORDER BY created_at DESC
       LIMIT 6`,
      [convId],
    );
    priorTurns = historyRes.rows.reverse();

    // Persist user turn immediately
    await pool.query(
      `INSERT INTO messages (conversation_id, role, content, status)
       VALUES ($1, 'user', $2, 'complete')`,
      [convId, question],
    );

    // Auto-title conversation on first message
    if (priorTurns.length === 0 && conv.title === 'New Chat') {
      const autoTitle = question.slice(0, 60) + (question.length > 60 ? '...' : '');
      await pool.query(`UPDATE conversations SET title = $2 WHERE id = $1`, [convId, autoTitle]);
    }
  } catch (err) {
    next(err);
    return;
  }

  // Begin SSE stream
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const sendSse = (event: string, data: unknown) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  const abortController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  try {
    const result = await runGroundedRagStream({
      userId,
      conversationId: convId,
      question,
      scopedDocumentIds: conv.scoped_document_ids,
      priorTurns,
      onStatus: (state) => sendSse('status', { state }),
      onToken: (text) => sendSse('token', { text }),
      signal: abortController.signal,
    });

    const messageId = await saveAssistantMessageWithCitations(convId, result);
    sendSse('citations', { citations: result.citations });
    sendSse('done', { messageId, status: result.status });
    res.end();
  } catch (err) {
    console.error('SSE RAG error:', err);
    const msg = err instanceof Error ? err.message : 'Failed to generate answer.';
    sendSse('error', { message: msg });
    res.end();
  }
});

conversationsRouter.delete('/:id', async (req, res, next) => {
  try {
    const result = await pool.query(
      `DELETE FROM conversations WHERE id = $1 AND user_id = $2 RETURNING id`,
      [req.params.id, req.user!.id],
    );
    if (result.rows.length === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Conversation not found.');
    }
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});
