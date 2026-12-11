'use client';

import { useEffect, useState } from 'react';
import { DocumentDTO, DocumentVersionDTO } from '@docchat/shared';
import { AlertTriangle, Sparkles, X } from 'lucide-react';

interface Props {
  document: DocumentDTO | null;
  onClose: () => void;
  onAskQuestion: (question: string, docId: string) => void;
}

export function DocumentBriefModal({ document, onClose, onAskQuestion }: Props) {
  const [versions, setVersions] = useState<DocumentVersionDTO[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);

  useEffect(() => {
    if (!document) return;
    setLoadingVersions(true);
    fetch(`/api/documents/${document.id}/versions`)
      .then((res) => (res.ok ? res.json() : { versions: [] }))
      .then((data) => setVersions(data.versions ?? []))
      .catch(() => setVersions([]))
      .finally(() => setLoadingVersions(false));
  }, [document]);

  if (!document) return null;

  const warnings = document.latestVersion.warnings ?? [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{document.title}</h2>
            <p className="text-xs text-slate-500">
              Active version: {document.activeVersion ? `v${document.activeVersion.versionNumber}` : 'Pending'}
              {document.activeVersion?.pageCount ? ` • ${document.activeVersion.pageCount} pages` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {warnings.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              <div className="mb-1 flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-4 w-4" />
                Extraction Warnings
              </div>
              <ul className="list-disc space-y-0.5 pl-4">
                {warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
              Document Brief
            </div>
            <p className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm leading-relaxed text-slate-700">
              {document.summary || 'No automated summary available for this document.'}
            </p>
          </div>

          {document.suggestedQuestions.length > 0 && (
            <div>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Suggested Questions
              </div>
              <div className="space-y-2">
                {document.suggestedQuestions.map((q, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      onAskQuestion(q, document.id);
                      onClose();
                    }}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-left text-sm text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Version History
            </div>
            {loadingVersions ? (
              <p className="text-xs text-slate-500">Loading versions...</p>
            ) : (
              <div className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                {versions.map((v) => (
                  <div key={v.id} className="flex items-center justify-between px-3.5 py-2.5 text-xs">
                    <div>
                      <span className="font-semibold text-slate-800">v{v.versionNumber}</span>{' '}
                      <span className="text-slate-500">• {v.originalFilename}</span>
                      {v.errorMessage && (
                        <div className="mt-0.5 text-red-600">{v.errorMessage}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {v.isActive ? (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700 ring-1 ring-emerald-200">
                          Active
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">
                          {v.status === 'ready' ? 'Superseded' : v.status}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
