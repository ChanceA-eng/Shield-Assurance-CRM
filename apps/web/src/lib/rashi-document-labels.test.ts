import { describe, expect, it } from 'vitest';
import { formatRashiDocumentStatus, formatRashiSourceType } from './rashi-document-labels';

describe('Rashi document labels', () => {
  it('uses plain-language source names for known document types', () => {
    expect(formatRashiSourceType('PDF')).toBe('PDF');
    expect(formatRashiSourceType('pdf')).toBe('PDF');
    expect(formatRashiSourceType('VIDEO_TRANSCRIPT')).toBe('Video transcript');
    expect(formatRashiSourceType('video')).toBe('Video');
    expect(formatRashiSourceType('LINK')).toBe('Web link');
  });

  it('formats known statuses and safely humanizes unexpected values', () => {
    expect(formatRashiDocumentStatus('PENDING')).toBe('Queued');
    expect(formatRashiDocumentStatus('PROCESSING')).toBe('Processing');
    expect(formatRashiDocumentStatus('READY')).toBe('Ready');
    expect(formatRashiDocumentStatus('FAILED')).toBe('Failed');
    expect(formatRashiDocumentStatus('IN_REVIEW')).toBe('In Review');
  });

  it('uses explicit labels for empty values', () => {
    expect(formatRashiSourceType('')).toBe('Unknown source');
    expect(formatRashiDocumentStatus('')).toBe('Unknown status');
  });
});
