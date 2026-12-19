import React, { type ReactNode } from 'react';
import EmailMessageBody from './EmailMessageBody';
import EmailDesignPreview from './EmailDesignPreview';
import { parseEmailDocument, parseEmailRows } from '@crm/shared';

export default function ConversationMessage({ outbound, channel, subject, body, bodyContent, header, children, scheduled = false, plainText = false, messageId, metadata, wide = false }: {
  outbound: boolean; channel: string | null; subject?: string | null; body?: string | null;
  bodyContent?: ReactNode;
  header?: ReactNode; children?: ReactNode; scheduled?: boolean; plainText?: boolean;
  messageId?: string;
  metadata?: Record<string, unknown> | null;
  wide?: boolean;
}): JSX.Element {
  const snapshot = metadata?.email_formatting;
  let signature: ReactNode = null;
  if (outbound && channel === 'email' && snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)) {
    const saved = snapshot as Record<string, unknown>;
    if (saved.signatureRows) {
      try {
        const rows = parseEmailRows(saved.signatureRows, { allowMissingBody: true });
        const document = parseEmailDocument(saved.signatureDocument);
        const start = (body ?? '').search(/(?:^|\n)-- ?\n/);
        if (start < 0 || !rows) throw new Error('The saved signature does not match this message.');
        signature = <details className="mt-2"><summary className="cursor-pointer text-xs font-semibold text-cui-primary">View sent signature</summary>
          <EmailDesignPreview body={(body ?? '').slice(start).trimStart()} formatting={{ signatureRows: rows, signatureDocument: document }} />
        </details>;
      } catch (error) {
        signature = <p role="alert" className="mt-2 text-xs text-cui-danger">{error instanceof Error ? error.message : 'The saved signature could not be displayed.'}</p>;
      }
    }
  }
  return <div data-conversation-message={outbound ? 'outbound' : 'inbound'} data-history-id={messageId}
    className={`min-w-0 overflow-hidden break-words rounded border p-3 text-sm text-cui-text ${wide ? 'w-full max-w-none' : 'max-w-[min(92%,44rem)]'} ${outbound
      ? 'ml-auto border-cui-primary/30 bg-cui-primary/5' : 'border-cui-border bg-cui-light/60'} ${scheduled ? 'border-dashed' : ''}`}>
    {header ? <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-cui-muted">{header}</div> : null}
    {subject ? <p className="mb-2 font-semibold">{subject}</p> : null}
    {bodyContent ?? (channel === 'email' && !plainText ? <EmailMessageBody body={body || '--'} /> : <p className="whitespace-pre-wrap">{body || '--'}</p>)}
    {signature}
    {children}
  </div>;
}
