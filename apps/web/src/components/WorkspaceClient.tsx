'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  CitationDTO,
  ConversationDTO,
  DocumentDTO,
  MessageDTO,
  MessageStatus,
  UserDTO,
} from '@docchat/shared';
import { AlertCircle, ArrowUp, FileSearch, Loader2, ShieldCheck } from 'lucide-react';
import { CitationDrawer } from './CitationDrawer';
import { DocumentBriefModal } from './DocumentBriefModal';
import { DocumentSidebar } from './DocumentSidebar';
import { MarkdownWithCitations } from './MarkdownWithCitations';

interface Props {
  user: UserDTO;
}

export function WorkspaceClient({ user }: Props) {
  const router = useRouter();
  const [documents, setDocuments] = useState<DocumentDTO[]>([]);
  const [conversations, setConversations] = useState<ConversationDTO[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageDTO[]>([]);
  const [input, setInput] = useState('');
  const [uploading, setUploading] = useState(false);
  const [streamingStatus, setStreamingStatus] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [selectedCitation, setSelectedCitation] = useState<CitationDTO | null>(null);
  const [briefDoc, setBriefDoc] = useState<DocumentDTO | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const activeConversation = conversations.find((c) => c.id === activeConvId) ?? null;
  const scopedDocumentIds = activeConversation?.scopedDocumentIds ?? null;

  const fetchDocuments = useCallback(async () => {
    const res = await fetch('/api/documents');
    if (res.status === 401) {
      router.push('/login');
      return;
    }
    if (res.ok) {
      const data = (await res.json()) as { documents: DocumentDTO[] };
      setDocuments(data.documents);
    }
  }, [router]);

  const fetchConversations = useCallback(async () => {
    const res = await fetch('/api/conversations');
    if (res.ok) {
      const data = (await res.json()) as { conversations: ConversationDTO[] };
      setConversations(data.conversations);
      setActiveConvId((prev) => {
        if (prev && data.conversations.some((c) => c.id === prev)) return prev;
        return data.conversations[0]?.id ?? null;
      });
    }
  }, []);

  const fetchMessages = useCallback(async (convId: string) => {
    const res = await fetch(`/api/conversations/${convId}/messages`);
    if (res.ok) {
      const data = (await res.json()) as { messages: MessageDTO[] };
      setMessages(data.messages);
    }
  }, []);

  useEffect(() => {
    void fetchDocuments();
    void fetchConversations();
  }, [fetchDocuments, fetchConversations]);

  useEffect(() => {
    if (activeConvId) {
      void fetchMessages(activeConvId);
    } else {
      setMessages([]);
    }
  }, [activeConvId, fetchMessages]);

  // Poll documents while any version is pending or processing
  useEffect(() => {
    const hasInFlight = documents.some(
      (d) => d.latestVersion.status === 'pending' || d.latestVersion.status === 'processing',
    );
    if (!hasInFlight) return;
    const timer = setInterval(() => {
      void fetchDocuments();
    }, 2000);
    return () => clearInterval(timer);
  }, [documents, fetchDocuments]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingStatus]);

  async function ensureConversation(initialScope?: string[] | null): Promise<string> {
    if (activeConvId) return activeConvId;
    const res = await fetch('/api/conversations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scopedDocumentIds: initialScope ?? null }),
    });
    const data = (await res.json()) as { conversation: ConversationDTO };
    setConversations((prev) => [data.conversation, ...prev]);
    setActiveConvId(data.conversation.id);
    return data.conversation.id;
  }

  async function handleUploadFile(file: File) {
    setBannerError(null);
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/documents', { method: 'POST', body: form });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setBannerError(err?.error?.message || 'Upload failed.');
        return;
      }
      await fetchDocuments();
    } finally {
      setUploading(false);
    }
  }

  async function handleUploadVersion(docId: string, file: File) {
    setBannerError(null);
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`/api/documents/${docId}/versions`, { method: 'POST', body: form });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setBannerError(err?.error?.message || 'Version upload failed.');
        return;
      }
      await fetchDocuments();
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteDocument(docId: string) {
    setBannerError(null);
    const res = await fetch(`/api/documents/${docId}`, { method: 'DELETE' });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setBannerError(err?.error?.message || 'Delete failed.');
      return;
    }
    if (selectedCitation?.documentId === docId) {
      setSelectedCitation(null);
    }
    await Promise.all([
      fetchDocuments(),
      fetchConversations(),
      activeConvId ? fetchMessages(activeConvId) : Promise.resolve(),
    ]);
  }

  async function updateScope(nextScope: string[] | null) {
    const convId = await ensureConversation(nextScope);
    const res = await fetch(`/api/conversations/${convId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scopedDocumentIds: nextScope }),
    });
    if (res.ok) {
      const data = (await res.json()) as { conversation: ConversationDTO };
      setConversations((prev) => prev.map((c) => (c.id === convId ? data.conversation : c)));
    }
  }

  async function handleToggleScopeDoc(docId: string) {
    const current = scopedDocumentIds ?? [];
    const exists = current.includes(docId);
    const next = exists ? current.filter((id) => id !== docId) : [...current, docId];
    await updateScope(next.length > 0 ? next : null);
  }

  async function handleCreateConversation() {
    const res = await fetch('/api/conversations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scopedDocumentIds: null }),
    });
    if (res.ok) {
      const data = (await res.json()) as { conversation: ConversationDTO };
      setConversations((prev) => [data.conversation, ...prev]);
      setActiveConvId(data.conversation.id);
      setSelectedCitation(null);
    }
  }

  async function handleDeleteConversation(convId: string) {
    const res = await fetch(`/api/conversations/${convId}`, { method: 'DELETE' });
    if (res.ok) {
      setConversations((prev) => {
        const remaining = prev.filter((c) => c.id !== convId);
        if (activeConvId === convId) {
          setActiveConvId(remaining[0]?.id ?? null);
        }
        return remaining;
      });
    }
  }

  async function sendQuestion(questionText: string, overrideConvId?: string) {
    const trimmed = questionText.trim();
    if (!trimmed || streamingStatus) return;

    setBannerError(null);
    setInput('');
    const convId = overrideConvId ?? (await ensureConversation());

    const tempUserMsg: MessageDTO = {
      id: `tmp-u-${Date.now()}`,
      role: 'user',
      content: trimmed,
      status: 'complete',
      citations: [],
      createdAt: new Date().toISOString(),
    };
    const tempAssistantId = `tmp-a-${Date.now()}`;
    const tempAssistantMsg: MessageDTO = {
      id: tempAssistantId,
      role: 'assistant',
      content: '',
      status: 'streaming',
      citations: [],
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, tempUserMsg, tempAssistantMsg]);
    setStreamingStatus('Retrieving sources...');

    try {
      const res = await fetch(`/api/conversations/${convId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: trimmed }),
      });

      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error?.message || 'Failed to send message.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });

        const frames = sseBuffer.split('\n\n');
        sseBuffer = frames.pop() ?? '';

        for (const frame of frames) {
          const lines = frame.split('\n');
          let eventName = 'message';
          let dataLine = '';
          for (const line of lines) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            if (line.startsWith('data:')) dataLine += line.slice(5).trim();
          }
          if (!dataLine) continue;
          const payload = JSON.parse(dataLine);

          if (eventName === 'status') {
            setStreamingStatus(
              payload.state === 'retrieving' ? 'Searching your documents...' : 'Writing answer...',
            );
          } else if (eventName === 'token') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId ? { ...m, content: m.content + payload.text } : m,
              ),
            );
          } else if (eventName === 'citations') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId ? { ...m, citations: payload.citations } : m,
              ),
            );
          } else if (eventName === 'done') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId
                  ? { ...m, id: payload.messageId, status: payload.status as MessageStatus }
                  : m,
              ),
            );
          } else if (eventName === 'error') {
            throw new Error(payload.message || 'Streaming error');
          }
        }
      }

      await fetchConversations();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Something went wrong.';
      setBannerError(msg);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempAssistantId
            ? { ...m, content: m.content || msg, status: 'error' }
            : m,
        ),
      );
    } finally {
      setStreamingStatus(null);
    }
  }

  async function handleAskSuggestedQuestion(question: string, docId: string) {
    await updateScope([docId]);
    await sendQuestion(question);
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  }

  function onFormSubmit(e: FormEvent) {
    e.preventDefault();
    void sendQuestion(input);
  }

  const readyDocs = documents.filter((d) => d.activeVersion !== null);
  const scopeLabel =
    scopedDocumentIds && scopedDocumentIds.length > 0
      ? `Scoped to ${scopedDocumentIds.length} selected document${scopedDocumentIds.length > 1 ? 's' : ''}`
      : `Searching across ${readyDocs.length} active document${readyDocs.length === 1 ? '' : 's'}`;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50">
      <DocumentSidebar
        userName={user.name}
        documents={documents}
        conversations={conversations}
        activeConversationId={activeConvId}
        scopedDocumentIds={scopedDocumentIds}
        uploading={uploading}
        onUploadFile={handleUploadFile}
        onUploadVersion={handleUploadVersion}
        onDeleteDocument={handleDeleteDocument}
        onInspectBrief={setBriefDoc}
        onToggleScopeDoc={handleToggleScopeDoc}
        onClearScope={() => void updateScope(null)}
        onSelectConversation={(id) => {
          setActiveConvId(id);
          setSelectedCitation(null);
        }}
        onCreateConversation={() => void handleCreateConversation()}
        onDeleteConversation={(id) => void handleDeleteConversation(id)}
        onLogout={() => void handleLogout()}
      />

      {/* Center Chat Pane */}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <span className="font-medium text-slate-800">{scopeLabel}</span>
            <span className="text-slate-400">•</span>
            <span>Answers strictly grounded in active versions</span>
          </div>
          {streamingStatus && (
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {streamingStatus}
            </div>
          )}
        </header>

        {bannerError && (
          <div className="mx-6 mt-3 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{bannerError}</span>
            </div>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              className="font-semibold hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-6 py-6">
          {messages.length === 0 ? (
            <div className="mx-auto mt-16 max-w-lg text-center">
              <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
                <FileSearch className="h-6 w-6" />
              </div>
              <h2 className="text-lg font-semibold text-slate-900">Ask your documents anything</h2>
              <p className="mt-2 text-sm text-slate-500">
                Every claim is linked to an exact page and excerpt. If your documents don&apos;t
                contain the answer, DocChat will tell you rather than guess.
              </p>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-5">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  {msg.role === 'user' ? (
                    <div className="max-w-[80%] rounded-2xl bg-indigo-600 px-4 py-2.5 text-sm text-white shadow-sm">
                      {msg.content}
                    </div>
                  ) : (
                    <div
                      className={`w-full rounded-2xl border p-4 shadow-sm ${
                        msg.status === 'abstained'
                          ? 'border-amber-200 bg-amber-50/70'
                          : msg.status === 'error'
                            ? 'border-red-200 bg-red-50'
                            : 'border-slate-200 bg-white'
                      }`}
                    >
                      {msg.status === 'abstained' && (
                        <div className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                          <AlertCircle className="h-3 w-3" />
                          Not found in your documents
                        </div>
                      )}

                      {msg.content ? (
                        <MarkdownWithCitations
                          content={msg.content}
                          citations={msg.citations}
                          onSelectCitation={setSelectedCitation}
                        />
                      ) : (
                        <div className="flex items-center gap-2 text-xs text-slate-400">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Thinking...
                        </div>
                      )}

                      {msg.citations.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2.5">
                          {msg.citations.map((cit) => (
                            <button
                              key={cit.citationIndex}
                              type="button"
                              onClick={() => setSelectedCitation(cit)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50"
                            >
                              <span className="font-semibold text-indigo-700">
                                [{cit.citationIndex}]
                              </span>
                              <span className="max-w-[160px] truncate">{cit.documentTitle}</span>
                              <span className="text-slate-400">
                                v{cit.versionNumber} • p.{cit.pageStart ?? 1}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
              <div ref={messagesEndRef} />
            </div>
          )}
        </div>

        <form onSubmit={onFormSubmit} className="border-t border-slate-200 bg-white px-6 py-4">
          <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-2xl border border-slate-300 bg-white p-2 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-100">
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendQuestion(input);
                }
              }}
              placeholder={
                readyDocs.length === 0
                  ? 'Upload and index a document to ask questions...'
                  : 'Ask a question about your documents...'
              }
              disabled={readyDocs.length === 0 || Boolean(streamingStatus)}
              className="max-h-36 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!input.trim() || readyDocs.length === 0 || Boolean(streamingStatus)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white transition hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400"
              aria-label="Send message"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          </div>
        </form>
      </main>

      <CitationDrawer citation={selectedCitation} onClose={() => setSelectedCitation(null)} />

      <DocumentBriefModal
        document={briefDoc}
        onClose={() => setBriefDoc(null)}
        onAskQuestion={(q, docId) => void handleAskSuggestedQuestion(q, docId)}
      />
    </div>
  );
}
