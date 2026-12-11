'use client';

import ReactMarkdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import { CitationDTO } from '@docchat/shared';

interface Props {
  content: string;
  citations: CitationDTO[];
  onSelectCitation?: (citation: CitationDTO) => void;
}

export function MarkdownWithCitations({ content, citations, onSelectCitation }: Props) {
  // Replace [C1] -> markdown link [1](#citation-1) for safe interactive citation pills
  const citationMap = new Map<number, CitationDTO>(
    citations.map((c) => [c.citationIndex, c]),
  );

  const transformed = content.replace(/\[C(\d+)\]/g, (_match, numStr: string) => {
    const idx = Number(numStr);
    if (citationMap.has(idx)) {
      return `[${idx}](#citation-${idx})`;
    }
    return `[${idx}]`;
  });

  return (
    <div className="markdown-body text-sm leading-relaxed text-slate-800">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
        components={{
          a: ({ href, children }) => {
            if (href?.startsWith('#citation-')) {
              const idx = Number(href.replace('#citation-', ''));
              const citation = citationMap.get(idx);
              if (citation && onSelectCitation) {
                return (
                  <button
                    type="button"
                    onClick={() => onSelectCitation(citation)}
                    title={`${citation.documentTitle} (v${citation.versionNumber}, p.${citation.pageStart ?? 1})`}
                    className="mx-0.5 inline-flex items-center rounded-md bg-indigo-50 px-1.5 py-0.5 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200 transition hover:bg-indigo-100"
                  >
                    [{children}]
                  </button>
                );
              }
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-indigo-600 underline hover:text-indigo-800"
              >
                {children}
              </a>
            );
          },
        }}
      >
        {transformed}
      </ReactMarkdown>
    </div>
  );
}
