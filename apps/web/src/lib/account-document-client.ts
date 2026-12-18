/** Browser-side account document upload/download. Every step's failure is surfaced; nothing is recorded until bytes are stored. */
import { validateReviewedIntakeFields, type ReviewedIntakeFields, type LocalIntakeDocument } from './policy-document-intake';

export interface AccountDocumentView {
  id: string;
  client_id: string;
  file_name: string;
  file_type: string | null;
  file_size: number | null;
  status: string;
  source_kind: 'stored' | 'link' | 'legacy_placeholder';
  file_url: string | null;
  download_url: string | null;
  content_type: string | null;
  uploaded_by: string | null;
  uploaded_at: string | null;
  notes: string | null;
  intake_review?: ReviewedIntakeFields;
}

export type ClientResult<T> = ({ ok: true } & T) | { ok: false; message: string };

interface UploadTicketResponse {
  upload: { storage_path: string; signed_url: string; token: string; content_type: string; confirmation?: string };
  file: { file_name: string; content_type: string; file_size: number };
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  const payload = (await response.json().catch(() => ({}))) as { message?: string };
  return payload.message ?? `${fallback} (${response.status})`;
}

export function putToSignedUrl(url: string, file: Blob, fileName: string, contentType: string, onProgress?: (fraction: number) => void): Promise<ClientResult<object>> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('x-upsert', 'false');
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (anonKey) {
      xhr.setRequestHeader('apikey', anonKey);
      xhr.setRequestHeader('Authorization', `Bearer ${anonKey}`);
    }
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve({ ok: true });
        return;
      }
      let detail = xhr.statusText || `status ${xhr.status}`;
      try {
        const parsed = JSON.parse(xhr.responseText) as { message?: string; error?: string };
        detail = parsed.message ?? parsed.error ?? detail;
      } catch {
        // Non-JSON storage error body.
      }
      resolve({ ok: false, message: `Storage rejected the upload: ${detail}` });
    };
    xhr.onerror = () => resolve({ ok: false, message: 'The upload was interrupted. Check your connection and try again.' });
    xhr.onabort = () => resolve({ ok: false, message: 'The upload was cancelled.' });
    const form = new FormData();
    form.append('cacheControl', '3600');
    form.append('', new Blob([file], { type: contentType }), fileName);
    xhr.send(form);
  });
}

const pendingConfirmations = new WeakMap<File, { base: string; ticket: UploadTicketResponse }>();

async function uploadRecordDocument<T extends { id: string }>(
  base: string,
  file: File,
  options: { notes?: string; onProgress?: (fraction: number) => void; reviewedFields?: ReviewedIntakeFields } = {},
  lead = false,
): Promise<ClientResult<{ document: T }>> {
  try {
    const pending = pendingConfirmations.get(file);
    let ticket = pending?.base === base ? pending.ticket : undefined;
    if (!ticket) {
      const ticketResponse = await fetch(lead ? base : `${base}/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(lead ? { action: 'start' } : {}), file_name: file.name, content_type: file.type, file_size: file.size }),
      });
      if (!ticketResponse.ok) return { ok: false, message: await errorMessage(ticketResponse, 'Upload could not start') };
      ticket = (await ticketResponse.json()) as UploadTicketResponse;

      const put = await putToSignedUrl(ticket.upload.signed_url, file, ticket.file.file_name, ticket.upload.content_type, options.onProgress);
      if (!put.ok) return put;
      pendingConfirmations.set(file, { base, ticket });
    }

    const completeResponse = await fetch(lead ? base : `${base}/upload/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(lead ? { action: 'complete' } : {}),
        storage_path: ticket.upload.storage_path,
        confirmation: ticket.upload.confirmation,
        file_name: ticket.file.file_name,
        content_type: ticket.file.content_type,
        file_size: ticket.file.file_size,
        notes: options.notes,
        intake_review: options.reviewedFields,
      }),
    });
    if (!completeResponse.ok) {
      if (completeResponse.status === 409 || completeResponse.status === 403) pendingConfirmations.delete(file);
      return { ok: false, message: await errorMessage(completeResponse, 'The upload could not be confirmed') };
    }
    const document = (await completeResponse.json()) as T;
    pendingConfirmations.delete(file);
    return { ok: true, document };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? `Upload failed: ${error.message}` : 'Upload failed.' };
  }
}

export const uploadAccountDocument = (
  clientId: string, file: File, options: { notes?: string; onProgress?: (fraction: number) => void; reviewedFields?: ReviewedIntakeFields } = {},
): Promise<ClientResult<{ document: AccountDocumentView }>> =>
  uploadRecordDocument<AccountDocumentView>(`/api/clients/${encodeURIComponent(clientId)}/files`, file, options);

export interface LeadDocumentView {
  id: string; file_name: string; file_size: number; uploaded_at: string; download_url: string;
}
export const uploadLeadDocument = (leadId: string, file: File): Promise<ClientResult<{ document: LeadDocumentView }>> =>
  uploadRecordDocument<LeadDocumentView>(`/api/leads/${encodeURIComponent(leadId)}/documents`, file, {}, true);

export async function saveReviewedIntakeDocuments(
  clientId: string, documents: LocalIntakeDocument[], fields: ReviewedIntakeFields, uploaded: Map<string, string>,
): Promise<string | null> {
  const reviewedFields = validateReviewedIntakeFields(fields);
  let evidenceId: string | null = null;
  for (const document of documents) {
    const key = `${clientId}:${document.id}`;
    let id = uploaded.get(key);
    if (!id) {
      const result = await uploadAccountDocument(clientId, document.file, {
        notes: 'Reviewed policy intake source. Private; not published to Rashi.', reviewedFields,
      });
      if (!result.ok) throw new Error(result.message);
      id = result.document.id;
      uploaded.set(key, id);
    }
    const response = await fetch(`/api/clients/${encodeURIComponent(clientId)}/files`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, intake_review: reviewedFields }),
    });
    if (!response.ok) throw new Error(await errorMessage(response, 'Reviewed document details could not be saved'));
    if (!evidenceId && document.kind !== 'id_card') evidenceId = id;
  }
  return evidenceId;
}

/** Fetches the private file through the authenticated route so failures show an error instead of a broken tab. */
export async function downloadAccountDocument(document: Pick<AccountDocumentView, 'download_url' | 'file_name'>, mode: 'attachment' | 'inline' = 'attachment'): Promise<ClientResult<object>> {
  if (!document.download_url) return { ok: false, message: 'This document has no stored file to download.' };
  try {
    const response = await fetch(`${document.download_url}${mode === 'inline' ? '?disposition=inline' : ''}`, { cache: 'no-store' });
    if (!response.ok) return { ok: false, message: await errorMessage(response, 'Download failed') };
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    if (mode === 'inline') {
      const opened = window.open('about:blank', '_blank');
      if (!opened) {
        URL.revokeObjectURL(url);
        return { ok: false, message: 'The browser blocked the preview window. Allow pop-ups or download instead.' };
      }
      opened.opener = null;
      opened.location.replace(url);
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return { ok: true };
    }
    const anchor = window.document.createElement('a');
    anchor.href = url;
    anchor.download = document.file_name;
    window.document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? `Download failed: ${error.message}` : 'Download failed.' };
  }
}

export function formatBytes(size: number | null | undefined): string {
  if (typeof size !== 'number' || !Number.isFinite(size) || size <= 0) return '';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.ceil(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
