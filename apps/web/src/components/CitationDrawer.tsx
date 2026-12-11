'use client';

import { CitationDTO } from '@docchat/shared';
import { ExternalLink, FileText, Table2, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';

interface Props {
  citation: CitationDTO | null;
  onClose: () => void;
}

export function CitationDrawer({ citation, onClose }: Props) {
  if (!citation) return null;

  const pageLabel =
    citation.pageStart && citation.pageEnd && citation.pageEnd !== citation.pageStart
      ? `Pages ${citation.pageStart}–${citation.pageEnd}`
      : `Page ${citation.pageStart ?? 1}`;

  const fileUrl = `/api/documents/${citation.documentId}/file#page=${citation.pageStart ?? 1}`;

  return (
    <aside className="flex h-full w-96 shrink-0 flex-col border-l border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-indigo-600 text-xs font-semibold text-white">
            {citation.citationIndex}
          </span>
          <h2 className="text-sm font-semibold text-slate-900">Source Evidence</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          aria-label="Close evidence drawer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div className="font-semibold text-slate-900">{citation.documentTitle}</div>
            <span className="shrink-0 rounded-full bg-slate-200 px-2 py-0.5 font-medium text-slate-700">
              v{citation.versionNumber}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-slate-600">
            <span className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 ring-1 ring-slate-200">
              {citation.chunkType === 'table' ? (
                <Table2 className="h-3 w-3 text-indigo-600" />
              ) : (
                <FileText className="h-3 w-3 text-slate-500" />
              )}
              {citation.chunkType === 'table' ? 'Table' : 'Excerpt'}
            </span>
            <span>{pageLabel}</span>
            {citation.sectionPath && (
              <span className="truncate text-slate-500">• {citation.sectionPath}</span>
            )}
          </div>
        </div>

        <div>
          <div className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-500">
            Matched Content
          </div>
          <div className="markdown-body overflow-x-auto rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-800">
            <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>
              {citation.excerpt}
            </ReactMarkdown>
          </div>
        </div>
      </div>

      <div className="border-t border-slate-200 p-4">
        <a
          href={fileUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          Open Active Document ({pageLabel})
        </a>
      </div>
    </aside>
  );
}
