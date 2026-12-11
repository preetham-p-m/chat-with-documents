# DocChat — Grounded Chat With Your Documents

A private, version-aware, citation-grounded RAG application built from scratch with TypeScript (`Next.js` App Router + `Tailwind CSS`, `Express`), PostgreSQL (`pgvector` + `tsvector` + `pg-boss`), local blob storage (`./data/uploads`), and a layout-aware PDF/table parser (`FastAPI` + `PyMuPDF` + `pdfplumber`).

For the full engineering design, database schema, algorithms, and threat model, see [ARCHITECTURE.md](./ARCHITECTURE.md).

## How to Run Locally

### Prerequisites
- Node.js 22+
- Python 3.12+ (or 3.13 via `apps/parser/.venv`)
- PostgreSQL 16 with `pgvector` extension (`pgvector/pgvector:pg16`)
- Local [Ollama](https://ollama.com) (`ollama pull qwen2.5:7b-instruct && ollama pull nomic-embed-text`), **or** an OpenAI / Gemini API key configured in `.env`

### Option A: One-Command Docker Compose
```bash
cp .env.example .env
# Edit .env (set SESSION_SECRET and either Ollama or AI_PROVIDER=openai|gemini + AI_API_KEY)
docker compose up --build
```
Then open `http://localhost:3000`.

### Option B: Local Apps (`npm run dev`)
1. Start PostgreSQL 16 with `pgvector` on `localhost:5432` (for example: `docker compose up -d postgres`).
2. Copy and configure `.env`:
   ```bash
   cp .env.example .env
   ```
3. Install Node dependencies and Python parser dependencies:
   ```bash
   npm install
   uv venv --python 3.13 apps/parser/.venv
   uv pip install --python apps/parser/.venv/bin/python -r apps/parser/requirements.txt
   ```
4. Launch `parser` (`:8000`), `api` (`:4000`), and `web` (`:3000`) together:
   ```bash
   npm run dev
   ```
Express automatically runs idempotent database migrations (`apps/api/src/db/migrate.ts`) on boot.

## How It Works
- **Multi-Tenant Privacy:** Revocable `HttpOnly` cookie sessions (`Argon2id` password hashes). Every DB query, local storage path (`users/{userId}/docs/...`), and SQL hybrid-search CTE pre-filters by `user_id`.
- **Atomic Document Versioning:** Logical `documents` point to immutable `document_versions` with a DB-enforced partial unique index (`UNIQUE(document_id) WHERE is_active = TRUE`). Uploading a new version ingests in staging, swaps `is_active` and `current_version_id` in one transaction, and deletes old version chunks.
- **Table-Aware PDF Parsing & Chunking:** `apps/parser` extracts tables into Markdown via `pdfplumber`, deduplicates overlapping `PyMuPDF` prose bounding boxes, flags image-only/scanned pages as warnings, and keeps tables intact (repeating Markdown headers if an oversized table must split).
- **Grounded RAG & Abstention:** Hybrid search combines `pgvector` cosine similarity and `tsvector` keyword ranking via Reciprocal Rank Fusion (RRF), gates low-confidence queries with an immediate abstention, wraps retrieved context in untrusted `<sources>` XML framing, verifies cited `[C1]` markers post-generation, and displays exact excerpts/pages in an Evidence Drawer.
- **Hard Deletion:** `DELETE /api/documents/:id` atomically deletes the document, versions, chunks, embeddings, search vectors, and quoted `message_citations` via `ON DELETE CASCADE`, cancels queued ingestion jobs, and deletes the raw files on disk.

## Key Decisions & Trade-Offs
- **PostgreSQL (`pgvector` + `tsvector` + `pg-boss`) as Single Engine:** Avoids dual-write drift between a relational DB and an external vector store so version swaps and hard deletes are 100% ACID atomic.
- **Dedicated Python Parser Sidecar:** Chosen over `pdf-parse` because Node-only extractors scramble multi-column PDFs and tables; keeps the rest of the product stack strictly TypeScript.
- **Local-First Blob Storage (`./data/uploads`):** Eliminates MinIO/S3 setup overhead for local runs while preserving a `StorageAdapter` interface (`apps/api/src/services/storage.ts`).

## Intentionally Deferred & Risks
- **Deferred:** Full multi-page OCR/VLM parsing for scanned-image PDFs (MVP detects scanned pages and surfaces explicit warnings instead), PDF.js canvas bounding-box highlight overlays, and multi-user shared workspaces.
- **Primary Risks:** Complex merged-cell or image-only PDF tables can still lose structure without OCR; LLMs can occasionally miscombine facts across chunks (mitigated via `temperature: 0`, `[Cn]` citation checks, and one-click evidence inspection).

## Running Tests & Typechecks
```bash
npm run build
npm run typecheck
npm test
apps/parser/.venv/bin/pytest -v apps/parser/test_parser.py
```
