'use client';

import Link from 'next/link';
import type { Route } from 'next';
import React, { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { formatRashiDocumentStatus, formatRashiSourceType } from '../../lib/rashi-document-labels';

interface DocumentInsight {
  id: string;
  insightIndex: number;
  content: string;
  createdAt: string;
}

interface KnowledgeDocument {
  id: string;
  title: string;
  sourceType: string;
  sourceUrl: string | null;
  sourcePublishedAt: string | null;
  carrierName: string | null;
  stateContext: string | null;
  policyType: string | null;
  topic: string | null;
  topicTags: string[];
  summary: string | null;
  status: 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  insights: DocumentInsight[];
}

interface QueryCitation {
  documentId: string;
  documentTitle: string;
  sourceUrl: string | null;
  sourceType: string;
  insightIndex: number;
  score: number;
  carrierName: string | null;
  stateContext: string | null;
  policyType: string | null;
}

interface QueryResponse {
  question: string;
  label: string;
  answer: string;
  citations: QueryCitation[];
}

interface AnalyzeResponse {
  documentId: string;
  documentTitle: string;
  action: 'APPETITE' | 'ELIGIBILITY' | 'EXCLUSIONS' | 'DECISION';
  currentActionLabel?: string;
  summary: string;
  citations: Array<{
    documentId: string;
    documentTitle: string;
    sourceType: string;
    sourceUrl: string | null;
  }>;
}

type QuickActionId = 'APPETITE' | 'ELIGIBILITY' | 'EXCLUSIONS' | 'DECISION';

function formatSourceDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value));
}

const quickActions: Array<{ id: QuickActionId; label: string; prompt: string }> = [
  {
    id: 'APPETITE',
    label: 'Extract Appetite',
    prompt: 'Extract underwriting appetite guidance and target-risk conditions from this document.',
  },
  {
    id: 'ELIGIBILITY',
    label: 'Extract Eligibility',
    prompt: 'Extract eligibility criteria and underwriting requirements from this document.',
  },
  {
    id: 'EXCLUSIONS',
    label: 'Extract Exclusions',
    prompt: 'Summarize explicit exclusions, ineligible classes, and declination triggers from this document.',
  },
  {
    id: 'DECISION',
    label: 'Build Decision Summary',
    prompt: 'Provide a concise underwriting decision posture with conditions, if any, based only on this document.',
  },
];

export default function RashiDocumentView({ documentId }: { documentId: string }): JSX.Element {
  const [document, setDocument] = useState<KnowledgeDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [querying, setQuerying] = useState(false);
  const [reingesting, setReingesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeActionResult, setActiveActionResult] = useState<QueryResponse | null>(null);
  const [activeAction, setActiveAction] = useState<QuickActionId | null>(null);
  const [attachingFile, setAttachingFile] = useState(false);

  useEffect(() => {
    let active = true;
    const loadDocument = async (): Promise<void> => {
      setLoading(true);
      setError(null);

      try {
        const response = await fetch(`/api/rashi/documents/${documentId}`, { cache: 'no-store' });
        if (!response.ok) {
          const payload = (await response.json().catch(() => ({ message: 'Document could not be loaded. Refresh the page to try again.' }))) as { message?: string };
          if (active) setError(payload.message ?? 'Document could not be loaded. Refresh the page to try again.');
          return;
        }

        const payload = (await response.json()) as KnowledgeDocument;
        if (active) setDocument(payload);
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Document could not be loaded. Refresh the page to try again.');
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadDocument();
    return () => { active = false; };
  }, [documentId, loadAttempt]);

  const runQuickAction = async (action: QuickActionId, actionPrompt: string): Promise<void> => {
    setQuerying(true);
    setActiveAction(action);
    setError(null);

    try {
      const response = await fetch('/api/rashi/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionType: action, documentId }),
        signal: AbortSignal.timeout(45000),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({ message: 'Failed to run extraction.' }))) as { message?: string };
        setError(payload.message ?? 'Failed to run extraction.');
        return;
      }

      const payload = (await response.json()) as AnalyzeResponse;

      const queryProxy: QueryResponse = {
        question: actionPrompt,
        label: payload.currentActionLabel ?? 'Analysis',
        answer: payload.summary,
        citations: payload.citations.map((citation) => ({
          documentId: citation.documentId,
          documentTitle: citation.documentTitle,
          sourceUrl: citation.sourceUrl,
          sourceType: citation.sourceType,
          insightIndex: 0,
          score: 1,
          carrierName: null,
          stateContext: null,
          policyType: null,
        })),
      };

      setActiveActionResult(queryProxy);
      await refreshDocument();
    } catch (fetchError) {
      setError(fetchError instanceof Error ? fetchError.message : 'Extraction workflow failed.');
    } finally {
      setQuerying(false);
      setActiveAction(null);
    }
  };

  const handleReingest = async (): Promise<void> => {
    setReingesting(true);
    setError(null);

    try {
      const response = await fetch(`/api/rashi/documents/${documentId}/reingest`, {
        method: 'POST',
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({ message: 'Document could not be reprocessed.' }))) as { message?: string };
        setError(payload.message ?? 'Document could not be reprocessed.');
        return;
      }

      const refreshed = await fetch(`/api/rashi/documents/${documentId}`, { cache: 'no-store' });
      if (refreshed.ok) {
        const payload = (await refreshed.json()) as KnowledgeDocument;
        setDocument(payload);
      }
    } catch (reingestError) {
      setError(reingestError instanceof Error ? reingestError.message : 'Document could not be reprocessed.');
    } finally {
      setReingesting(false);
    }
  };

  const refreshDocument = async (): Promise<void> => {
    const refreshed = await fetch(`/api/rashi/documents/${documentId}`, { cache: 'no-store' });
    if (refreshed.ok) {
      const payload = (await refreshed.json()) as KnowledgeDocument;
      setDocument(payload);
    }
  };

  const handleAttachFile = async (file: File): Promise<void> => {
    if (!file) {
      return;
    }

    setAttachingFile(true);
    setError(null);

    const formData = new FormData();
    formData.append('file', file);

    try {
      const response = await fetch(`/api/rashi/documents/${documentId}/source-file`, {
        method: 'PATCH',
        body: formData,
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({ message: 'Failed to attach source file.' }))) as { message?: string };
        setError(payload.message ?? 'Failed to attach source file.');
        return;
      }

      await refreshDocument();
    } catch (attachError) {
      setError(attachError instanceof Error ? attachError.message : 'Failed to attach source file.');
    } finally {
      setAttachingFile(false);
    }
  };

  const getEmbeddedSourceUrl = (sourceUrl: string): string => {
    const normalized = sourceUrl.trim();
    const youtubeWatch = normalized.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{6,})/);
    if (youtubeWatch?.[1]) {
      return `https://www.youtube.com/embed/${youtubeWatch[1]}`;
    }

    return normalized;
  };

  const isVideoAsset = (documentSourceType: string, sourceUrl: string | null): boolean => {
    if (documentSourceType === 'VIDEO_TRANSCRIPT') {
      return true;
    }

    if (!sourceUrl) {
      return false;
    }

    const normalized = sourceUrl.toLowerCase();
    return (
      normalized.endsWith('.mp4')
      || normalized.includes('youtube.com/watch')
      || normalized.includes('youtu.be/')
      || normalized.includes('vimeo.com/')
      || normalized.includes('/embed/')
    );
  };

  const statusBadgeClassName = (status: KnowledgeDocument['status']): string => {
    if (status === 'READY') return 'bg-green-50 text-green-700';
    if (status === 'FAILED') return 'bg-red-50 text-red-700';
    return 'bg-amber-50 text-amber-700';
  };

  if (loading) {
    return (
      <div aria-busy="true" className="space-y-5">
        <p role="status" className="sr-only">Loading document</p>
        <div aria-hidden="true" className="flex flex-wrap items-center justify-between gap-4 border-b border-cui-border pb-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="h-4 w-12 animate-pulse rounded bg-cui-light" />
            <div className="h-6 w-1/3 animate-pulse rounded bg-cui-light" />
            <div className="hidden h-8 w-40 animate-pulse rounded bg-cui-light sm:block" />
          </div>
          <div className="h-6 w-28 animate-pulse rounded-full bg-cui-light" />
        </div>
        <div aria-hidden="true" className="grid min-h-96 gap-5 lg:grid-cols-2">
          <div className="animate-pulse rounded-xl border border-cui-border bg-cui-panel" />
          <div className="space-y-4">
            <div className="h-32 animate-pulse rounded-xl border border-cui-border bg-cui-panel" />
            <div className="h-56 animate-pulse rounded-xl border border-cui-border bg-cui-panel" />
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cui-danger/30 bg-cui-danger/5 px-4 py-3 text-sm text-cui-danger">
      <span>{error}</span>
      <button type="button" className="shrink-0 font-semibold underline" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Retry document</button>
    </div>;
  }

  if (!document) {
    return <div className="text-sm text-cui-muted">Document not found.</div>;
  }

  const embeddedSourceUrl = document.sourceUrl ? getEmbeddedSourceUrl(document.sourceUrl) : null;
  const viewerUrl = document.sourceUrl ? `/api/rashi/documents/${documentId}/view` : null;
  const isVideo = isVideoAsset(document.sourceType, embeddedSourceUrl);

  return (
    <div className="mx-auto flex min-h-full w-full max-w-7xl flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-cui-border pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <Link
            href={'/rashi' as Route}
            className="text-sm font-medium text-cui-muted transition-colors hover:text-cui-text"
            title="Back to Knowledge Center"
          >
            ← Back
          </Link>
          <span className="text-cui-border">|</span>
          <h2 className="min-w-0 break-words text-xl font-bold text-cui-text">{document.title}</h2>
          <div className="text-xs text-cui-muted">
            <p>{document.sourcePublishedAt
              ? `Reported publication date ${formatSourceDate(document.sourcePublishedAt)}`
              : 'Source publication date not recorded'}</p>
            <p>Library record updated {formatSourceDate(document.updatedAt)}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded-lg bg-cui-light px-2 py-0.5 text-xs font-semibold uppercase text-cui-muted">
            {formatRashiSourceType(document.sourceType)}
          </span>
          <span className={`rounded px-2 py-0.5 text-xs font-semibold ${statusBadgeClassName(document.status)}`}>
            {formatRashiDocumentStatus(document.status)}
          </span>
        </div>
      </header>

      <section className="grid min-h-[650px] flex-1 grid-cols-1 gap-8 lg:grid-cols-2">
        <div className="flex h-full flex-col overflow-hidden rounded-xl border border-cui-border bg-cui-panel">
          <div className="flex items-center justify-between border-b border-cui-border bg-cui-panel p-3">
            <span className="text-xs font-bold uppercase tracking-wider text-cui-muted">Source file</span>
            {document.sourceUrl ? (
              <a
                href={document.sourceUrl}
                download
                target="_blank"
                rel="noreferrer"
                className="text-xs font-medium text-cui-primary-strong hover:underline"
              >
                Download source file
              </a>
            ) : null}
          </div>

          <div className="h-full min-h-[600px] flex-1 bg-cui-light">
            {embeddedSourceUrl ? (
              isVideo ? (
                <video src={embeddedSourceUrl} controls className="h-full max-h-[600px] w-full bg-black" />
              ) : (
                <iframe
                  src={`${viewerUrl ?? embeddedSourceUrl}#toolbar=1`}
                  className="h-full min-h-[600px] w-full border-none"
                  title="Asset File Viewer"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                />
              )
            ) : (
              <div className="flex h-full flex-col items-center justify-center p-6 text-center text-sm text-cui-muted">
                <p className="font-medium text-cui-text">No source file is attached.</p>
                <label className="mt-2 cursor-pointer text-xs font-semibold text-cui-primary-strong hover:underline">
                  {attachingFile ? 'Attaching file...' : 'Attach PDF source'}
                  <input
                    type="file"
                    accept=".pdf"
                    className="hidden"
                    disabled={attachingFile}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) {
                        void handleAttachFile(file);
                      }
                      event.currentTarget.value = '';
                    }}
                  />
                </label>
                {document.status === 'FAILED' ? (
                  <p className="mt-2 text-xs text-cui-danger">{document.errorMessage ?? 'Processing failed. Update the source file, then try again.'}</p>
                ) : null}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col space-y-6">
          <div className="rounded-xl border border-cui-border bg-cui-panel p-5 shadow-card">
            <h3 className="mb-4 text-xs font-bold uppercase tracking-wider text-cui-muted">Underwriting Actions</h3>
            <div className="grid grid-cols-2 gap-2">
              {quickActions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  onClick={() => void runQuickAction(action.id, action.prompt)}
                  disabled={querying || reingesting}
                  className="rounded-lg border border-cui-border bg-cui-panel p-2.5 text-left text-xs font-medium text-cui-text transition-colors hover:bg-cui-light disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {querying && activeAction === action.id ? 'Running...' : action.label}
                </button>
              ))}
            </div>
            <div className="mt-3 flex items-center justify-between text-xs text-cui-muted">
              <span>{document.insights.length} key points</span>
              <button
                type="button"
                onClick={() => void handleReingest()}
                disabled={reingesting || querying}
                className="font-semibold text-cui-primary-strong hover:underline disabled:cursor-not-allowed disabled:text-cui-muted"
              >
                {reingesting ? 'Reprocessing...' : 'Reprocess document'}
              </button>
            </div>
          </div>

          {activeActionResult ? (
            <div className="rounded-xl border border-cui-border bg-cui-panel p-5 shadow-card">
              <div className="mb-4 border-b border-cui-border pb-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-cui-muted">
                  {activeActionResult.label || 'Analysis'}
                </h3>
              </div>

              <div className="space-y-3 text-sm leading-relaxed text-cui-text">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    p: ({ children }) => <p className="my-1 whitespace-pre-wrap">{children}</p>,
                    ul: ({ children }) => <ul className="list-disc space-y-1 pl-4">{children}</ul>,
                    li: ({ children }) => <li className="my-1">{children}</li>,
                    strong: ({ children }) => <strong className="rounded-lg bg-cui-warning/10 px-1 font-bold text-cui-text">{children}</strong>,
                  }}
                >
                  {activeActionResult.answer}
                </ReactMarkdown>
              </div>

              {activeActionResult.citations.length > 0 ? (
                <div className="mt-3 space-y-2 border-t border-cui-border pt-3">
                  {activeActionResult.citations.map((citation) => (
                    <p key={`${citation.documentId}-${citation.insightIndex}`} className="text-xs font-medium text-cui-primary-strong">
                      {citation.documentTitle}
                    </p>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-1 flex-col rounded-xl border border-cui-border bg-cui-panel p-5 shadow-card">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-cui-muted">Document text</h3>
            </div>

            <div className="max-h-[380px] flex-1 space-y-3 overflow-y-auto pr-2 text-xs leading-relaxed text-cui-text">
              <div className="space-y-2 pt-1">
                {document.insights.map((insight) => (
                  <div key={insight.id} className="rounded-lg border border-cui-border bg-cui-panel p-2.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-cui-muted">Key Point {insight.insightIndex + 1}</p>
                    <p className="mt-1 leading-relaxed text-cui-text">{insight.content}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
