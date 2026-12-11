import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

// Load root .env when running locally inside workspace
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  PARSER_URL: z.string().url().default('http://localhost:8000'),
  DATABASE_URL: z.string().min(1).default('postgresql://app:app@localhost:5432/docchat'),

  STORAGE_PROVIDER: z.enum(['local']).default('local'),
  STORAGE_DIR: z.string().min(1).default(path.resolve(process.cwd(), 'data/uploads')),

  SESSION_SECRET: z.string().min(16).default('dev-local-session-secret-change-me'),
  SESSION_TTL_DAYS: z.coerce.number().int().positive().default(7),
  MAX_UPLOAD_MB: z.coerce.number().int().positive().default(25),
  MAX_PDF_PAGES: z.coerce.number().int().positive().default(200),

  AI_PROVIDER: z.enum(['ollama', 'openai', 'gemini']).default('ollama'),
  OLLAMA_BASE_URL: z.string().url().default('http://localhost:11434'),
  AI_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().min(1).default('qwen2.5:7b-instruct'),
  EMBEDDING_MODEL: z.string().min(1).default('nomic-embed-text'),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(768),

  ABSTENTION_COSINE_FLOOR: z.coerce.number().min(0).max(1).default(0.28),
  RETRIEVAL_TOP_K: z.coerce.number().int().positive().max(20).default(8),
});

export const config = envSchema.parse(process.env);
