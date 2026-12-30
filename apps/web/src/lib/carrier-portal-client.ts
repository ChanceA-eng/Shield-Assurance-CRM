'use client';

import { useEffect, useState } from 'react';
import { workspaceFetch } from './workspace-fetch';
import type { CarrierPortalResponse } from './carrier-portals';

const FRESH_FOR_MS = 60_000;
let cached: { request: Promise<CarrierPortalResponse>; at: number } | null = null;

export function invalidateCarrierPortals(): void {
  cached = null;
}

export function loadCarrierPortals(): Promise<CarrierPortalResponse> {
  if (cached && Date.now() - cached.at < FRESH_FOR_MS) return cached.request;
  const request = workspaceFetch<CarrierPortalResponse>('/api/carrier-portals');
  const entry = { request, at: Date.now() };
  cached = entry;
  request.catch(() => { if (cached === entry) cached = null; });
  return request;
}

export function useCarrierPortals(): CarrierPortalResponse | null {
  const [data, setData] = useState<CarrierPortalResponse | null>(null);
  useEffect(() => {
    let active = true;
    loadCarrierPortals().then((result) => { if (active) setData(result); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  return data;
}
