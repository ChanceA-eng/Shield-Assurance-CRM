'use client';

import { useEffect, useRef, useState } from 'react';
import { workspaceFetch } from '../../lib/workspace-fetch';
import { emailImageCrop } from '../../lib/email-image-crop';

export default function EmailImageUpload({ onUploaded, endpoint = '/api/sales-templates/banner', onBusy, label = 'Upload image' }: {
  onUploaded: (url: string) => void; endpoint?: string; onBusy?: (busy: boolean) => void; label?: string;
}): JSX.Element {
  const [source, setSource] = useState('');
  const [zoom, setZoom] = useState(1);
  const [x, setX] = useState(50), [y, setY] = useState(50);
  const [ratio, setRatio] = useState('original');
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const image = useRef<HTMLImageElement>(null);
  const cropRatio = ratio === 'original' ? (dimensions ? dimensions.width / dimensions.height : 1) : Number(ratio);
  const crop = dimensions ? emailImageCrop(dimensions.width, dimensions.height, cropRatio, zoom, x, y) : null;
  useEffect(() => () => { if (source) URL.revokeObjectURL(source); }, [source]);
  return <div className="space-y-2">
    <label className="block text-xs font-semibold">{label}
      <input type="file" accept="image/jpeg,image/png" disabled={busy} className="crm-input mt-1" onChange={(event) => {
        const file = event.target.files?.[0]; event.target.value = '';
        if (!file) return;
        if (!['image/jpeg', 'image/png'].includes(file.type) || !file.size || file.size > 4 * 1024 * 1024) {
          setError('Choose a JPEG or PNG up to 4 MB.'); return;
        }
        setSource(URL.createObjectURL(file)); setDimensions(null); setRatio('original'); setZoom(1); setX(50); setY(50); setError('');
      }} />
    </label>
    <p className="text-xs text-cui-muted">Images are public to email recipients. Do not upload customer documents.</p>
    {source ? <div className="space-y-2 rounded border border-cui-border p-3" aria-label="Crop image">
      <div className="relative mx-auto max-h-64 max-w-full overflow-hidden bg-white"
        style={{ aspectRatio: String(cropRatio), width: `min(100%, ${Math.round(256 * cropRatio)}px)` }}>
        <img ref={image} alt="Crop preview" src={source} className="absolute max-w-none"
          onLoad={(event) => setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
          onError={() => setError('This image could not be decoded.')}
          style={crop && dimensions ? { width: `${dimensions.width / crop.width * 100}%`, height: `${dimensions.height / crop.height * 100}%`,
            left: `${-crop.left / crop.width * 100}%`, top: `${-crop.top / crop.height * 100}%` } : { visibility: 'hidden' }} />
      </div>
      <label className="block text-xs">Shape<select className="crm-input" value={ratio} disabled={busy} onChange={(event) => setRatio(event.target.value)}>
        <option value="original">Original</option><option value="3">Banner 3:1</option><option value="1.7777777777777777">Wide 16:9</option><option value="1">Square</option><option value="0.75">Portrait 3:4</option>
      </select></label>
      <p className="text-xs text-cui-muted">Transparent areas are saved on white.</p>
      {([
        ['Zoom', zoom, 1, 4, 0.05, setZoom], ['Horizontal position', x, 0, 100, 1, setX], ['Vertical position', y, 0, 100, 1, setY],
      ] as const).map(([label, value, min, max, step, setter]) => <label key={label} className="block text-xs">{label}
        <input aria-label={label} className="block w-full" type="range" min={min} max={max} step={step} disabled={busy} value={value}
          onChange={(event) => setter(Number(event.target.value))} />
      </label>)}
      <button type="button" className="crm-button" disabled={busy} onClick={() => { setZoom(1); setX(50); setY(50); }}>Reset crop</button>
      <div className="flex gap-2">
        <button type="button" className="crm-button" disabled={busy} onClick={() => setSource('')}>Cancel crop</button>
        <button type="button" className="crm-button crm-button-primary" disabled={busy} onClick={async () => {
          const element = image.current;
          if (!element?.naturalWidth || !crop) { setError('Wait for a valid image to load.'); return; }
          setBusy(true); onBusy?.(true); setError('');
          try {
            const canvas = document.createElement('canvas');
            const outputScale = Math.min(1, 1200 / Math.max(crop.width, crop.height));
            canvas.width = Math.max(1, Math.round(crop.width * outputScale)); canvas.height = Math.max(1, Math.round(crop.height * outputScale));
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Your browser cannot crop this image.');
            context.fillStyle = '#ffffff'; context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(element, crop.left, crop.top, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
            const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) =>
              value ? resolve(value) : reject(new Error('The image could not be cropped.')), 'image/jpeg', 0.9));
            const form = new FormData(); form.set('file', blob, 'email-image.jpg');
            const result = await workspaceFetch<{ image_url: string }>(endpoint, { method: 'POST', body: form });
            onUploaded(result.image_url); setSource('');
          } catch (failure) { setError(failure instanceof Error ? failure.message : 'Image upload failed.'); }
          finally { setBusy(false); onBusy?.(false); }
        }}>{busy ? 'Uploading...' : 'Use cropped image'}</button>
      </div>
    </div> : null}
    {error ? <p role="alert" className="text-xs text-cui-danger">{error}</p> : null}
  </div>;
}
