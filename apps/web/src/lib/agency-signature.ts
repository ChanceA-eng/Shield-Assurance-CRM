import { WorkspaceError } from './record-scope';

export function appendPersonalSignature(body: string, signature: unknown): string {
  if (typeof signature !== 'string' || !signature.trim()) {
    throw new WorkspaceError('Save a signature before sending.', 409);
  }
  const normalized = body.replace(/\r\n/g, '\n').trimEnd();
  return /\n-- ?\n\S/.test(normalized) || normalized.includes(signature.trim())
    ? normalized : `${normalized}\n\n-- \n${signature.trim()}`;
}
