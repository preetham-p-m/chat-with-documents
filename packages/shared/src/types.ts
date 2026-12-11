export type VersionStatus = 'pending' | 'processing' | 'ready' | 'failed';
export type MessageStatus = 'streaming' | 'complete' | 'abstained' | 'error';
export type ChunkType = 'text' | 'table' | 'heading';

export interface UserDTO {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

export interface DocumentVersionDTO {
  id: string;
  documentId: string;
  versionNumber: number;
  originalFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  status: VersionStatus;
  errorMessage: string | null;
  pageCount: number | null;
  chunkCount: number;
  isActive: boolean;
  warnings: string[];
  createdAt: string;
  indexedAt: string | null;
}

export interface DocumentDTO {
  id: string;
  title: string;
  summary: string | null;
  suggestedQuestions: string[];
  activeVersion: DocumentVersionDTO | null;
  latestVersion: DocumentVersionDTO;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationDTO {
  id: string;
  title: string;
  scopedDocumentIds: string[] | null;
  createdAt: string;
  updatedAt: string;
}

export interface CitationDTO {
  citationIndex: number;
  documentId: string;
  documentTitle: string;
  versionNumber: number;
  pageStart: number | null;
  pageEnd: number | null;
  sectionPath: string | null;
  chunkType: ChunkType;
  excerpt: string;
  relevanceScore: number;
}

export interface MessageDTO {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  status: MessageStatus;
  citations: CitationDTO[];
  createdAt: string;
}

export interface ParsedBlock {
  type: ChunkType;
  pageNumber: number;
  content: string;
}

export interface ParserExtractResponse {
  pageCount: number;
  warnings: string[];
  blocks: ParsedBlock[];
}

export interface ApiErrorBody {
  error: {
    code:
      | 'NOT_FOUND'
      | 'UNAUTHORIZED'
      | 'VALIDATION_ERROR'
      | 'DUPLICATE_VERSION'
      | 'CONFLICT'
      | 'FILE_TOO_LARGE'
      | 'UNSUPPORTED_MEDIA_TYPE'
      | 'RATE_LIMITED'
      | 'INTERNAL_ERROR';
    message: string;
  };
}
