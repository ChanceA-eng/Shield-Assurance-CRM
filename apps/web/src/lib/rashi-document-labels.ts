const sourceTypeLabels: Record<string, string> = {
  PDF: 'PDF',
  ARTICLE: 'Article',
  LINK: 'Web link',
  VIDEO_TRANSCRIPT: 'Video transcript',
  VIDEO: 'Video',
  NOTE: 'Note',
  MANUAL: 'Manual',
};

const documentStatusLabels: Record<string, string> = {
  PENDING: 'Queued',
  PROCESSING: 'Processing',
  READY: 'Ready',
  FAILED: 'Failed',
};

function formatUnknownValue(value: string, fallback: string): string {
  const words = value.trim().toLowerCase().split('_').filter(Boolean);
  return words.length
    ? words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
    : fallback;
}

export function formatRashiSourceType(sourceType: string): string {
  const normalized = sourceType.trim().toUpperCase();
  return sourceTypeLabels[normalized] ?? formatUnknownValue(sourceType, 'Unknown source');
}

export function formatRashiDocumentStatus(status: string): string {
  return documentStatusLabels[status] ?? formatUnknownValue(status, 'Unknown status');
}
