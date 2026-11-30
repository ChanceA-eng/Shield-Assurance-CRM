'use client';

import Link from 'next/link';
import type { Route } from 'next';
import React, { useEffect, useMemo, useState } from 'react';
import { formatRashiSourceType } from '../../lib/rashi-document-labels';

interface KnowledgeAsset {
  id: string;
  title: string;
  type: string;
  category: string;
  url: string | null;
  sourcePublishedAt: string | null;
  indexed: boolean;
  internal: boolean;
  updatedAt: string;
}

type FilterKey = 'all' | 'carrier_appetite' | 'state_manual' | 'training_video';

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString();
}

function formatSourceDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value));
}

function typeBadgeClasses(type: string): string {
  if (type === 'video') return 'bg-cui-danger/10 text-cui-danger';
  if (type === 'pdf') return 'bg-cui-info/10 text-cui-info';
  if (type === 'manual') return 'bg-cui-warning/15 text-cui-text';
  return 'bg-cui-light text-cui-muted';
}

export default function RashiKnowledgeCenter(): JSX.Element {
  const [assets, setAssets] = useState<KnowledgeAsset[]>([]);
  const [selectedFilter, setSelectedFilter] = useState<FilterKey>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const loadAssets = async (): Promise<void> => {
      setLoading(true);
      setError(null);

      try {
        const response = await fetch('/api/assets/list', { cache: 'no-store' });
        if (!response.ok) {
          throw new Error('Assets could not be loaded. Try again.');
        }

        const payload = (await response.json()) as { assets?: KnowledgeAsset[] };
        if (active) setAssets(payload.assets ?? []);
      } catch (failure) {
        if (active) setError(failure instanceof Error ? failure.message : 'Knowledge Center assets could not be loaded.');
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadAssets();
    return () => { active = false; };
  }, [loadAttempt]);

  const filteredAssets = useMemo(() => {
    if (selectedFilter === 'all') {
      return assets;
    }

    return assets.filter((asset) => asset.category === selectedFilter);
  }, [assets, selectedFilter]);

  return (
    <div className="space-y-5">
      <section className="flex flex-wrap items-center justify-between gap-4 border-b border-cui-border pb-5">
        <div>
          <h2 className="text-2xl font-bold text-cui-text">Knowledge Center</h2>
          <p className="mt-0.5 text-sm text-cui-muted">Browse underwriting references and training materials.</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link href={'/rashi/carrier-appetite' as Route} className="crm-button">Carrier Appetite</Link>
          <Link href={'/rashi/knowledge' as Route} className="crm-button-primary">Knowledge Manager</Link>
        </div>
      </section>

      <section className="space-y-6">
        <div className="crm-tabs max-w-full" role="group" aria-label="Knowledge asset type">
            <button
              type="button"
              aria-pressed={selectedFilter === 'all'}
              onClick={() => setSelectedFilter('all')}
              className="crm-tab"
            >
              All Assets
            </button>
            <button
              type="button"
              aria-pressed={selectedFilter === 'carrier_appetite'}
              onClick={() => setSelectedFilter('carrier_appetite')}
              className="crm-tab"
            >
              Carrier Appetites
            </button>
            <button
              type="button"
              aria-pressed={selectedFilter === 'state_manual'}
              onClick={() => setSelectedFilter('state_manual')}
              className="crm-tab"
            >
              State Manuals
            </button>
            <button
              type="button"
              aria-pressed={selectedFilter === 'training_video'}
              onClick={() => setSelectedFilter('training_video')}
              className="crm-tab"
            >
              Training Videos
            </button>
        </div>

        {error ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cui-danger/30 bg-cui-danger/5 px-4 py-3 text-sm text-cui-danger">
          <span>{error}</span>
          <button type="button" className="font-semibold underline" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Retry assets</button>
        </div> : null}

        {loading ? <div aria-busy="true" className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          <span role="status" className="sr-only">Loading assets</span>
          {[0, 1, 2].map((row) => <div key={row} aria-hidden="true" className="h-36 animate-pulse rounded-xl border border-cui-border bg-cui-panel" />)}
        </div> : null}

        {!loading && !error ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredAssets.map((asset) => (
              <div
                key={asset.id}
                className="flex flex-col justify-between rounded-xl border border-cui-border bg-cui-panel p-4 shadow-card transition-shadow hover:shadow-panel"
              >
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className={`rounded px-2 py-0.5 text-[10px] font-semibold ${typeBadgeClasses(asset.type)}`}>
                      {formatRashiSourceType(asset.type)}
                    </span>
                    <span className={`text-[10px] font-medium ${asset.indexed ? 'text-cui-success' : 'text-cui-muted'}`}>
                      {asset.indexed ? 'Ready' : 'Not ready'}
                    </span>
                  </div>
                  <h3 className="truncate text-sm font-semibold text-cui-text">{asset.title}</h3>
                  <p className="mt-0.5 text-xs text-cui-muted">
                    {asset.sourcePublishedAt ? `Reported publication date ${formatSourceDate(asset.sourcePublishedAt)}` : 'Source publication date not recorded'}
                  </p>
                  <p className="mt-0.5 text-xs text-cui-muted">Updated {formatDate(asset.updatedAt)}</p>
                </div>

                <Link
                  href={`/rashi/document/${asset.id}` as Route}
                  className="mt-4 inline-block text-left text-xs font-medium text-cui-primary-strong hover:underline"
                >
                  View Document
                </Link>
              </div>
            ))}
          </div>
        ) : null}

        {!loading && !error && filteredAssets.length === 0 ? (
          <div className="rounded-xl border border-dashed border-cui-border bg-cui-panel p-4 text-sm text-cui-muted">
            No assets found for this filter yet.
          </div>
        ) : null}
      </section>
    </div>
  );
}
