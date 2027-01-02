'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Pin, Search } from 'lucide-react';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { invalidateCarrierPortals } from '../../lib/carrier-portal-client';
import {
  carrierCodeFor, carrierInitials, isWebsiteAdminPortal, splitCarrierLauncherPlatforms,
  type CarrierPlatform, type CarrierPortalResponse,
} from '../../lib/carrier-portals';
import { CarrierCode } from '../crm/CarrierPortalLink';
import { Card, CardBody, CardHeader } from '../ui/Card';
import WelcomePacketsTool from './WelcomePacketsTool';

function PortalTile({ platform, viewerId, onPin }: { platform: CarrierPlatform; viewerId: string; onPin: (platform: CarrierPlatform) => void }): JSX.Element {
  const code = carrierCodeFor(platform, viewerId);
  const content = <>
    <span className="flex h-10 w-16 items-center justify-center overflow-hidden rounded-md bg-white">
      {platform.logo_url ? <img src={platform.logo_url} alt="" className="h-9 w-14 object-contain" /> : <span className="text-sm font-black text-cui-primary">{carrierInitials(platform.name)}</span>}
    </span>
    <span className="line-clamp-2 text-sm font-semibold text-cui-text">{platform.name}</span>
    <ExternalLink className="absolute bottom-3 right-3 h-3.5 w-3.5 text-cui-muted opacity-0 transition group-hover:opacity-100" />
  </>;
  const launchClass = 'flex min-h-14 w-full flex-col items-center justify-center gap-2 focus:outline-none';
  return <div className="group relative flex min-w-0 flex-col items-center rounded-md bg-white px-2 py-3 text-center hover:bg-cui-light/60">
    <button type="button" aria-label={platform.pinned ? `Unpin ${platform.name}` : `Pin ${platform.name}`}
      title={platform.pinned ? `Pinned to dashboard` : `Pin ${platform.name} to dashboard`}
      aria-pressed={platform.pinned} onClick={() => onPin(platform)}
      className={`absolute right-1.5 top-1.5 rounded p-1.5 transition hover:bg-cui-light ${platform.pinned ? 'text-cui-primary-strong' : 'text-cui-muted opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'}`}>
      <Pin className={`h-4 w-4 ${platform.pinned ? 'fill-cui-primary/15' : ''}`} aria-hidden="true" />
    </button>
    {isWebsiteAdminPortal(platform.portal_url)
      ? <form method="post" action="/api/website-admin/sso" target="_blank" className="w-full">
        <button type="submit" className={launchClass} title="Opens signed in with your CRM account">{content}</button>
      </form>
      : <a href={platform.portal_url} target="_blank" rel="noopener noreferrer" className={launchClass}>{content}</a>}
    {code && <span className="mt-1"><CarrierCode code={code} /></span>}
  </div>;
}

export default function CarrierQuickLaunch(): JSX.Element | null {
  const [data, setData] = useState<CarrierPortalResponse | null>(null);
  const [error, setError] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    try { setData(await workspaceFetch<CarrierPortalResponse>('/api/carrier-portals')); setError(''); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Carrier portals could not be loaded.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const togglePin = async (platform: CarrierPlatform): Promise<void> => {
    try {
      await workspaceFetch('/api/carrier-portals', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pin', platform_id: platform.id, pinned: !platform.pinned }),
      });
      invalidateCarrierPortals();
      setData((current) => current ? {
        ...current, platforms: current.platforms.map((item) => item.id === platform.id ? { ...item, pinned: !item.pinned } : item),
      } : current);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Favorite could not be updated.'); }
  };

  if (!data && error) return <div className="space-y-5">
    <Card><CardBody><p role="alert" className="text-sm text-cui-danger">{error} <button className="underline" onClick={() => void load()}>Retry</button></p></CardBody></Card>
    <Card><CardHeader>Agency tools</CardHeader><CardBody>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"><WelcomePacketsTool /></div>
    </CardBody></Card>
  </div>;
  if (!data?.platforms.length) return <Card>
    <CardHeader actions={data?.manager ? <Link href="/settings?tab=carriers" className="text-xs font-semibold text-cui-primary">Manage</Link> : undefined}>Agency tools</CardHeader>
    <CardBody>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"><WelcomePacketsTool /></div>
      {data?.manager ? <p className="mt-3 text-xs text-cui-muted">Add carrier or website tools in Settings.</p> : null}
    </CardBody>
  </Card>;

  const { carrierPortals, agencyTools } = splitCarrierLauncherPlatforms(data.platforms);
  const pinned = carrierPortals.filter((platform) => platform.pinned).slice(0, 6);
  const visible = showAll ? carrierPortals.filter((platform) =>
    `${platform.name} ${platform.lines_of_business.join(' ')} ${platform.states.join(' ')}`.toLowerCase().includes(query.toLowerCase()),
  ) : pinned;
  return <div className="space-y-5">
    {carrierPortals.length > 0 && <Card>
    <CardHeader actions={<div className="flex items-center gap-3">
      {showAll && <button type="button" className="text-xs font-semibold text-cui-muted" onClick={() => { setShowAll(false); setQuery(''); }}>Pinned only</button>}
      <button type="button" className="text-xs font-semibold text-cui-primary" onClick={() => setShowAll((value) => !value)}>
        {showAll ? 'Close directory' : `All portals (${carrierPortals.length})`}
      </button>
      {data.manager && <Link href="/settings?tab=carriers" className="text-xs font-semibold text-cui-primary">Manage</Link>}
    </div>}>Carrier portals</CardHeader>
    <CardBody className="space-y-3">
      {error && <p role="alert" className="text-sm text-cui-danger">{error}</p>}
      {showAll && <label className="relative block max-w-md"><span className="sr-only">Search carrier portals</span>
        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-cui-muted" />
        <input className="crm-input pl-9" placeholder="Search portals" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>}
      {visible.length ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {visible.map((platform) => <PortalTile key={platform.id} platform={platform} viewerId={data.viewer_id} onPin={(item) => void togglePin(item)} />)}
      </div> : <p className="text-sm text-cui-muted">{showAll ? 'No portals match this search.' : 'No portals are pinned yet. Open the full directory to choose favorites.'}</p>}
    </CardBody>
    </Card>}
    <Card>
      <CardHeader actions={data.manager ? <Link href="/settings?tab=carriers"
        className="text-xs font-semibold text-cui-primary">Manage</Link> : undefined}>Agency tools</CardHeader>
      <CardBody>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {agencyTools.map((platform) => <PortalTile key={platform.id} platform={platform} viewerId={data.viewer_id}
            onPin={(item) => void togglePin(item)} />)}
          <WelcomePacketsTool />
        </div>
      </CardBody>
    </Card>
  </div>;
}
