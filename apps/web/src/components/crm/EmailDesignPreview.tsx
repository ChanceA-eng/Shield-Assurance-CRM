'use client';

import React, { useEffect, useState } from 'react';
import { renderEmailHtml, emailDesignErrors, emailDocumentHtml, emailSignatureRowsHtml, documentFromText, ensureWebsiteLink, hasSignatureRow, type EmailDesign, type EmailDocument, type EmailFormatting, type EmailRow } from '@crm/shared';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { signatureDesignFields, signatureDesignHasFields, type SignatureFields } from '../../lib/signature-fields';

interface SignatureData { signature: string; signatureDocument?: EmailDocument; signatureRows?: EmailRow[] }

export default function EmailDesignPreview({ body, design, formatting, width, hideWidthControls = false, includeSignature = false, signatureOnly = false }: {
  body: string; design?: EmailDesign; formatting?: EmailFormatting; width?: 'desktop' | 'mobile'; hideWidthControls?: boolean;
  includeSignature?: boolean; signatureOnly?: boolean;
}): JSX.Element {
  const [mobile, setMobile] = useState(false);
  const [sender, setSender] = useState<SignatureData | null>(null);
  const [signatureError, setSignatureError] = useState('');
  const [fields, setFields] = useState<SignatureFields | null>(null);
  const [fieldsError, setFieldsError] = useState('');
  const ownSignature = hasSignatureRow(design?.rows);
  const needsFields = signatureDesignHasFields(design);
  useEffect(() => {
    if (!includeSignature || ownSignature) return;
    let active = true;
    setSender(null); setSignatureError('');
    void workspaceFetch<SignatureData>('/api/account/signature-settings').then((result) => { if (active) setSender(result); })
      .catch((failure: unknown) => { if (active) setSignatureError(failure instanceof Error ? failure.message : 'The signature could not load.'); });
    return () => { active = false; };
  }, [includeSignature, ownSignature]);
  useEffect(() => {
    if (!needsFields) return;
    let active = true;
    setFields(null); setFieldsError('');
    void workspaceFetch<{ fields: SignatureFields }>('/api/account/signature-settings?source=fields')
      .then((result) => { if (active) setFields(result.fields); })
      .catch((failure: unknown) => { if (active) setFieldsError(failure instanceof Error ? failure.message : 'Signature details could not load.'); });
    return () => { active = false; };
  }, [needsFields]);
  const signature = includeSignature && !ownSignature ? sender?.signature?.trim() : '';
  const signedBody = sender && signature && !body.endsWith(signature) && !body.includes(`-- \n${signature}`)
    ? `${body.trimEnd()}\n\n-- \n${signature}` : body;
  const previewBody = sender && signature && !sender.signatureRows ? ensureWebsiteLink(signedBody, { preserveText: true }) : signedBody;
  const previewFormatting: EmailFormatting | undefined = sender && signature
    ? { ...formatting, signatureDocument: sender.signatureDocument ?? documentFromText(sender.signature), signatureRows: sender.signatureRows } : formatting;
  const previewDesign = needsFields && fields ? signatureDesignFields(design, fields) : design;
  const errors = emailDesignErrors(previewDesign, { allowMissingBody: signatureOnly });
  const previewErrors = [...errors];
  let html = '';
  if (!previewErrors.length) {
    try { html = signatureOnly && previewDesign?.rows
      ? emailSignatureRowsHtml(previewDesign.rows, emailDocumentHtml(documentFromText(previewBody)))
      : renderEmailHtml(previewBody, previewDesign, previewFormatting); }
    catch (error) { previewErrors.push(error instanceof Error ? error.message : 'Review the email formatting.'); }
  }
  return <section aria-label="Email design preview" className="min-w-0 space-y-2">
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-sm font-semibold">Email preview</h3>
      {!hideWidthControls ? <div role="group" aria-label="Preview width" className="flex gap-2 text-xs">
        <button type="button" aria-pressed={!mobile} onClick={() => setMobile(false)} className="rounded border border-cui-border px-2 py-1">Desktop</button>
        <button type="button" aria-pressed={mobile} onClick={() => setMobile(true)} className="rounded border border-cui-border px-2 py-1">Mobile</button>
      </div> : null}
    </div>
    {includeSignature && !ownSignature && signatureError ? <p role="alert" className="text-xs text-cui-danger">{signatureError}</p> : null}
    {includeSignature && !ownSignature && sender && !signature ? <p role="status" className="text-xs text-cui-muted">No personal signature yet. Add one in Settings to see it here.</p> : null}
    {needsFields && !fields ? <p role={fieldsError ? 'alert' : 'status'} className="text-xs text-cui-muted">{fieldsError || 'Loading your signature preview...'}</p>
      : previewErrors.length ? <p className="text-xs text-cui-danger">{previewErrors.join(' ')}</p>
      : <iframe title="Email design preview" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer"
        srcDoc={html.startsWith('<!doctype html>') ? html.replace('<head>', '<head><base target="_blank">')
          : `<!doctype html><html><head><base target="_blank"></head><body>${html}</body></html>`}
        className="mx-auto h-96 max-w-full rounded border border-cui-border bg-white"
        style={{ width: (width ? width === 'mobile' : mobile) ? 360 : '100%' }} />}
  </section>;
}
