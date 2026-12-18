'use client';
import { useEffect, useRef, useState } from 'react';
import { AVATAR_PRESETS } from '../../lib/avatars';
import { workspaceFetch } from '../../lib/workspace-fetch';
import Avatar, { AVATAR_LABELS, type AvatarValue } from './Avatar';

// Resizes to a 192px square JPEG so uploads stay small and are always re-encoded.
async function toJpeg(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 5_000_000) throw new Error('Upload a PNG or JPG under 5 MB.');
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = 192; canvas.height = 192;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Your browser could not process the image.');
  context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 192, 192);
  return canvas.toDataURL('image/jpeg', 0.85);
}

export default function AvatarPicker(): JSX.Element {
  const [avatar, setAvatar] = useState<AvatarValue | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { void workspaceFetch<AvatarValue>('/api/account/avatar').then(setAvatar).catch(() => setError('Profile picture could not load.')); }, []);
  const save = async (kind: 'preset' | 'upload', value: string): Promise<void> => {
    setBusy(true); setError(''); setNotice('');
    try {
      await workspaceFetch('/api/account/avatar', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, value }) });
      setAvatar({ kind, value }); setNotice('Profile picture saved.');
      window.dispatchEvent(new Event('crm:account-updated'));
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Profile picture could not be saved.'); }
    finally { setBusy(false); }
  };
  return <div className="space-y-3">
    <div className="flex items-center gap-3">
      <Avatar avatar={avatar} size={56} label="Your profile picture" />
      <div>
        <p className="text-sm font-semibold">Profile picture{avatar?.kind ? '' : ' (required)'}</p>
        <input ref={file} type="file" accept="image/png,image/jpeg" className="sr-only" aria-label="Upload a picture" onChange={(event) => {
          const picked = event.target.files?.[0]; event.target.value = '';
          if (picked) void toJpeg(picked).then((data) => save('upload', data)).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Upload failed.'));
        }} />
        <button type="button" disabled={busy} onClick={() => file.current?.click()} className="text-sm text-cui-primary underline">Upload your own</button>
      </div>
    </div>
    {[
      { label: 'People', ids: [1,2,3,4,5,6,7,8,57,58,59,60,61,62,69,71] },
      { label: 'Animals', ids: [9,10,11,12,13,14,15,16,17,18,25,26,27,28,29,30,31,32,33,34,35,36,73,74,75,76,77] },
      { label: 'Anime', ids: [37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,63,64,65,66,67,68,70,72] },
      { label: 'Fictional', ids: [19,20,21,22,23,24] },
    ].map(({ label, ids }) => <div key={label}>
      <p className="mb-1 text-xs font-semibold text-cui-muted">{label}</p>
      <div role="group" aria-label={`${label} avatars`} className="grid grid-cols-[repeat(auto-fill,40px)] gap-2">
        {ids.map((number) => AVATAR_PRESETS[number - 1]).map((id) => <button key={id} type="button" disabled={busy} aria-label={AVATAR_LABELS[id]} aria-pressed={avatar?.value === id} onClick={() => void save('preset', id)}
          className={`rounded-full p-0.5 ${avatar?.value === id ? 'ring-2 ring-cui-primary' : 'hover:ring-2 hover:ring-cui-border'}`}><Avatar avatar={{ kind: 'preset', value: id }} size={36} /></button>)}
      </div>
    </div>)}
    {error ? <p role="alert" className="text-sm text-cui-danger">{error}</p> : null}
    {notice ? <p role="status" className="text-sm text-green-800">{notice}</p> : null}
  </div>;
}
