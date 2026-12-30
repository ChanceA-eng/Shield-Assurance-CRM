'use client';

import { useState } from 'react';
import { ExternalLink, Eye, EyeOff } from 'lucide-react';
import { useCarrierPortals } from '../../lib/carrier-portal-client';
import { carrierCodeFor, matchCarrierPlatform, maskedCarrierCode } from '../../lib/carrier-portals';

export function CarrierCode({ code }: { code: string }): JSX.Element {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch { setShown(true); }
  };
  return <span className="inline-flex items-center gap-1 font-mono text-[11px] text-cui-muted">
    <button type="button" aria-label="Copy code" title="Copy code" className="hover:text-cui-primary-strong" onClick={() => void copy()}>
      <span aria-live="polite">{copied ? 'Copied' : shown ? code : maskedCarrierCode(code)}</span>
    </button>
    <button type="button" aria-label={shown ? 'Hide code' : 'Show code'} aria-pressed={shown}
      className="rounded p-0.5 hover:text-cui-primary-strong" onClick={() => setShown((value) => !value)}>
      {shown ? <EyeOff className="h-3 w-3" aria-hidden="true" /> : <Eye className="h-3 w-3" aria-hidden="true" />}
    </button>
  </span>;
}

export default function CarrierPortalLink({ carrier, line, state, fallback = '--' }: {
  carrier: string | null | undefined; line?: string | null; state?: string | null; fallback?: string;
}): JSX.Element {
  const data = useCarrierPortals();
  const label = carrier?.trim() || fallback;
  const platform = data ? matchCarrierPlatform(carrier, data.platforms) : null;
  if (!data || !platform) return <>{label}</>;
  const code = carrierCodeFor(platform, data.viewer_id, { line, state });
  return <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
    <a href={platform.portal_url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${platform.name} portal`}
      className="inline-flex items-center gap-1 font-semibold text-cui-primary-strong hover:underline">
      {label}<ExternalLink className="h-3 w-3" aria-hidden="true" />
    </a>
    {code ? <CarrierCode code={code} /> : null}
  </span>;
}
