import { config } from '../config';
import { pool } from './pool';

export async function runMigrations(): Promise<void> {
  const dims = config.EMBEDDING_DIMENSIONS;
  if (!Number.isInteger(dims) || dims < 64 || dims > 4096) {
    throw new Error(`Invalid EMBEDDING_DIMENSIONS: ${dims}`);
  }

  const sql = `
    CREATE EXTENSION IF NOT EXISTS pgcrypto;
    CREATE EXTENSION IF NOT EXISTS vector;

    CREATE TABLE IF NOT EXISTS users (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email         TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        name          TEXT NOT NULL,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS sessions (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash    TEXT NOT NULL UNIQUE,
        expires_at    TIMESTAMPTZ NOT NULL,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

    CREATE TABLE IF NOT EXISTS documents (
        id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title               TEXT NOT NULL,
        current_version_id  UUID NULL,
        summary             TEXT NULL,
        suggested_questions JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_documents_user_id ON documents(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS document_versions (
        id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        document_id       UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        version_number    INT NOT NULL,
        storage_key       TEXT NOT NULL,
        original_filename TEXT NOT NULL,
        mime_type         TEXT NOT NULL,
        file_size_bytes   BIGINT NOT NULL,
        sha256_hash       TEXT NOT NULL,
        status            TEXT NOT NULL CHECK (status IN ('pending', 'processing', 'ready', 'failed')),
        error_message     TEXT NULL,
        page_count        INT NULL,
        chunk_count       INT NOT NULL DEFAULT 0,
        is_active         BOOLEAN NOT NULL DEFAULT FALSE,
        warnings          JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
        indexed_at        TIMESTAMPTZ NULL,
        UNIQUE (document_id, version_number)
    );

    CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_version_per_doc
        ON document_versions(document_id)
        WHERE is_active = TRUE;

    CREATE INDEX IF NOT EXISTS idx_doc_versions_doc_id ON document_versions(document_id, version_number DESC);

    DO $$
    BEGIN
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'fk_documents_current_version'
        ) THEN
            ALTER TABLE documents
                ADD CONSTRAINT fk_documents_current_version
                FOREIGN KEY (current_version_id) REFERENCES document_versions(id) ON DELETE SET NULL;
        END IF;
    END $$;

    CREATE TABLE IF NOT EXISTS document_chunks (
        id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        document_id      UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        version_id       UUID NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
        user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        chunk_index      INT NOT NULL,
        chunk_type       TEXT NOT NULL CHECK (chunk_type IN ('text', 'table', 'heading')),
        section_path     TEXT NULL,
        page_start       INT NULL,
        page_end         INT NULL,
        content          TEXT NOT NULL,
        contextual_text  TEXT NOT NULL,
        embedding        vector(${dims}) NOT NULL,
        search_vector    tsvector GENERATED ALWAYS AS (to_tsvector('english', contextual_text)) STORED,
        metadata         JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (version_id, chunk_index)
    );

    CREATE INDEX IF NOT EXISTS idx_chunks_user_version ON document_chunks(user_id, version_id);
    CREATE INDEX IF NOT EXISTS idx_chunks_doc_id ON document_chunks(document_id);
    CREATE INDEX IF NOT EXISTS idx_chunks_search_gin ON document_chunks USING GIN (search_vector);
    CREATE INDEX IF NOT EXISTS idx_chunks_embedding_hnsw ON document_chunks USING hnsw (embedding vector_cosine_ops);

    CREATE TABLE IF NOT EXISTS conversations (
        id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title               TEXT NOT NULL DEFAULT 'New Chat',
        scoped_document_ids UUID[] NULL,
        created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_conversations_user_id ON conversations(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS messages (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role            TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
        content         TEXT NOT NULL,
        status          TEXT NOT NULL DEFAULT 'complete' CHECK (status IN ('streaming', 'complete', 'abstained', 'error')),
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_messages_conv_id ON messages(conversation_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS message_citations (
        id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        message_id      UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        chunk_id        UUID NULL REFERENCES document_chunks(id) ON DELETE SET NULL,
        document_id     UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        citation_index  INT NOT NULL,
        document_title  TEXT NOT NULL,
        version_number  INT NOT NULL,
        page_start      INT NULL,
        page_end        INT NULL,
        section_path    TEXT NULL,
        chunk_type      TEXT NOT NULL DEFAULT 'text' CHECK (chunk_type IN ('text', 'table', 'heading')),
        excerpt         TEXT NOT NULL,
        relevance_score REAL NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_citations_message_id ON message_citations(message_id);
  `;

  await pool.query(sql);

  // Verify existing embedding vector column matches configured EMBEDDING_DIMENSIONS
  const dimCheck = await pool.query<{ typ: string }>(
    `SELECT format_type(a.atttypid, a.atttypmod) AS typ
     FROM pg_attribute a
     JOIN pg_class c ON c.oid = a.attrelid
     WHERE c.relname = 'document_chunks' AND a.attname = 'embedding' AND NOT a.attisdropped`,
  );
  const existingType = dimCheck.rows[0]?.typ;
  if (existingType && existingType !== `vector(${dims})`) {
    throw new Error(
      `Schema dimension mismatch: document_chunks.embedding is ${existingType}, but EMBEDDING_DIMENSIONS=${dims}.`,
    );
  }
}
