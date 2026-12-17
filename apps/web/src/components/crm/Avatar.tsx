import type { JSX } from 'react';
import { AVATAR_PRESETS } from '../../lib/avatars';

const BACKGROUNDS = ['#1e88e5', '#43a047', '#e53935', '#8e24aa', '#fb8c00', '#00897b', '#3949ab', '#6d4c41'];
const SKINS = ['#f5d0b0', '#e0ac82', '#b9794f', '#7a4a2d'];
const SHAPES = ['round', 'bob', 'cap'] as const;

export interface AvatarValue { kind: 'preset' | 'upload' | null; value: string | null }

function Preset({ id }: { id: string }): JSX.Element {
  const index = Math.max(0, AVATAR_PRESETS.indexOf(id));
  const bg = BACKGROUNDS[index % BACKGROUNDS.length];
  const skin = SKINS[Math.floor(index / BACKGROUNDS.length) % SKINS.length];
  const shape = SHAPES[index % SHAPES.length];
  const hair = ['#2b1d14', '#6b4226', '#1c1c1c'][index % 3];
  return <svg viewBox="0 0 64 64" className="h-full w-full" aria-hidden="true">
    <rect width="64" height="64" fill={bg} />
    <path d="M10 64c2-16 12-22 22-22s20 6 22 22z" fill="#ffffff" opacity="0.9" />
    <circle cx="32" cy="28" r="12" fill={skin} />
    {shape === 'bob' ? <path d="M19 30c-2-16 24-20 26 0-3-8-9-10-13-10s-10 2-13 10z" fill={hair} /> : null}
    {shape === 'round' ? <path d="M20 26c2-12 22-12 24 0-5-5-19-5-24 0z" fill={hair} /> : null}
    {shape === 'cap' ? <path d="M19 26c1-14 25-14 26 0z" fill={hair} /> : null}
  </svg>;
}

export default function Avatar({ avatar, size = 32, label }: { avatar: AvatarValue | null; size?: number; label?: string }): JSX.Element {
  return <span className="inline-block shrink-0 overflow-hidden rounded-full bg-cui-light" style={{ width: size, height: size }} role={label ? 'img' : undefined} aria-label={label}>
    {avatar?.kind === 'preset' && avatar.value ? <Preset id={avatar.value} />
      : avatar?.kind === 'upload' && avatar.value ? <img src={avatar.value} alt="" className="h-full w-full object-cover" /> : null}
  </span>;
}
