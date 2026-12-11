'use client';

import { useRef, useState } from 'react';
import { ConversationDTO, DocumentDTO } from '@docchat/shared';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Info,
  Loader2,
  LogOut,
  MessageSquarePlus,
  RefreshCw,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';

interface Props {
  userName: string;
  documents: DocumentDTO[];
  conversations: ConversationDTO[];
  activeConversationId: string | null;
  scopedDocumentIds: string[] | null;
  uploading: boolean;
  onUploadFile: (file: File) => Promise<void>;
  onUploadVersion: (docId: string, file: File) => Promise<void>;
  onDeleteDocument: (docId: string) => Promise<void>;
  onInspectBrief: (doc: DocumentDTO) => void;
  onToggleScopeDoc: (docId: string) => void;
  onClearScope: () => void;
  onSelectConversation: (convId: string) => void;
  onCreateConversation: () => void;
  onDeleteConversation: (convId: string) => void;
  onLogout: () => void;
}

export function DocumentSidebar({
  userName,
  documents,
  conversations,
  activeConversationId,
  scopedDocumentIds,
  uploading,
  onUploadFile,
  onUploadVersion,
  onDeleteDocument,
  onInspectBrief,
  onToggleScopeDoc,
  onClearScope,
  onSelectConversation,
  onCreateConversation,
  onDeleteConversation,
  onLogout,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const versionInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [dragOver, setDragOver] = useState(false);
  const [confirmDeleteDoc, setConfirmDeleteDoc] = useState<DocumentDTO | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    await onUploadFile(files[0]);
  }

  async function confirmDelete() {
    if (!confirmDeleteDoc) return;
    setDeleting(true);
    try {
      await onDeleteDocument(confirmDeleteDoc.id);
      setConfirmDeleteDoc(null);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <aside className="flex h-full w-80 shrink-0 flex-col border-r border-slate-200 bg-white">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <FileText className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-slate-900">DocChat</div>
            <div className="max-w-[140px] truncate text-xs text-slate-500">{userName}</div>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          title="Sign out"
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>

      {/* Upload Dropzone */}
      <div className="border-b border-slate-200 p-3">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            void handleFiles(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-3 py-4 text-center transition ${
            dragOver
              ? 'border-indigo-500 bg-indigo-50'
              : 'border-slate-300 bg-slate-50 hover:border-indigo-400 hover:bg-slate-100'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.txt,.md,.markdown"
            className="hidden"
            onChange={(e) => {
              void handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
          {uploading ? (
            <Loader2 className="mb-1.5 h-5 w-5 animate-spin text-indigo-600" />
          ) : (
            <Upload className="mb-1.5 h-5 w-5 text-indigo-600" />
          )}
          <div className="text-xs font-medium text-slate-700">
            {uploading ? 'Uploading...' : 'Drop file or click to upload'}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">PDF, DOCX, TXT, MD (max 25MB)</div>
        </div>
      </div>

      {/* Document Library */}
      <div className="flex-1 overflow-y-auto px-3 py-3">
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Documents ({documents.length})
          </span>
          {scopedDocumentIds && scopedDocumentIds.length > 0 && (
            <button
              type="button"
              onClick={onClearScope}
              className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800"
            >
              Use all
            </button>
          )}
        </div>

        {documents.length === 0 ? (
          <p className="px-1 text-xs text-slate-400">
            Upload your first document to begin chatting.
          </p>
        ) : (
          <div className="space-y-2">
            {documents.map((doc) => {
              const latest = doc.latestVersion;
              const active = doc.activeVersion;
              const isScoped = scopedDocumentIds?.includes(doc.id) ?? false;
              const isProcessing = latest.status === 'pending' || latest.status === 'processing';
              const hasWarnings = (active?.warnings?.length ?? 0) > 0;

              return (
                <div
                  key={doc.id}
                  className={`rounded-xl border p-2.5 transition ${
                    isScoped
                      ? 'border-indigo-300 bg-indigo-50/50'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      checked={isScoped}
                      onChange={() => onToggleScopeDoc(doc.id)}
                      title="Scope chat to selected documents"
                      className="mt-1 h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <div className="truncate text-xs font-semibold text-slate-900">
                          {doc.title}
                        </div>
                        <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                          v{active?.versionNumber ?? latest.versionNumber}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                        {isProcessing ? (
                          <span className="inline-flex items-center gap-1 text-indigo-600">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            {latest.status === 'pending' ? 'Queued' : `Indexing v${latest.versionNumber}`}
                          </span>
                        ) : latest.status === 'failed' ? (
                          <span
                            className="inline-flex items-center gap-1 text-red-600"
                            title={latest.errorMessage ?? 'Indexing failed'}
                          >
                            <XCircle className="h-3 w-3" />
                            v{latest.versionNumber} failed
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <CheckCircle2 className="h-3 w-3" />
                            Ready{active?.pageCount ? ` • ${active.pageCount}p` : ''}
                          </span>
                        )}

                        {hasWarnings && (
                          <span
                            className="inline-flex items-center gap-0.5 text-amber-600"
                            title={active?.warnings.join(' ')}
                          >
                            <AlertTriangle className="h-3 w-3" />
                            Scan note
                          </span>
                        )}
                      </div>

                      <div className="mt-2 flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onInspectBrief(doc)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Info className="h-3 w-3" />
                          Brief
                        </button>

                        <input
                          ref={(el) => {
                            versionInputRefs.current[doc.id] = el;
                          }}
                          type="file"
                          accept=".pdf,.docx,.txt,.md,.markdown"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void onUploadVersion(doc.id, f);
                            e.target.value = '';
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => versionInputRefs.current[doc.id]?.click()}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          title="Upload a newer version (replaces active version)"
                        >
                          <RefreshCw className="h-3 w-3" />
                          New ver
                        </button>

                        <button
                          type="button"
                          onClick={() => setConfirmDeleteDoc(doc)}
                          className="ml-auto rounded-md p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          title="Permanently delete document"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Conversations */}
        <div className="mt-5 border-t border-slate-200 pt-3">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Chats
            </span>
            <button
              type="button"
              onClick={onCreateConversation}
              className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200"
            >
              <MessageSquarePlus className="h-3 w-3" />
              New
            </button>
          </div>
          <div className="space-y-1">
            {conversations.map((conv) => (
              <div
                key={conv.id}
                className={`group flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition ${
                  conv.id === activeConversationId
                    ? 'bg-indigo-50 font-medium text-indigo-700'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectConversation(conv.id)}
                  className="min-w-0 flex-1 truncate text-left"
                >
                  {conv.title}
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteConversation(conv.id)}
                  className="ml-1 hidden rounded p-0.5 text-slate-400 hover:text-red-600 group-hover:block"
                  aria-label="Delete chat"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Permanent Delete Modal */}
      {confirmDeleteDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Permanently delete document?</h3>
            <p className="mt-2 text-sm text-slate-600">
              Deleting <span className="font-semibold">{confirmDeleteDoc.title}</span> permanently
              removes all versions, extracted chunks, embeddings, raw files, and quoted citations.
              This cannot be undone.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeleteDoc(null)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={confirmDelete}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-60"
              >
                {deleting ? 'Deleting...' : 'Delete Forever'}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
