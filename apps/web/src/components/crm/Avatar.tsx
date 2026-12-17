import type { JSX, ReactNode } from 'react';
import { AVATAR_PRESETS } from '../../lib/avatars';

export interface AvatarValue { kind: 'preset' | 'upload' | null; value: string | null }

const eyes = (y = 29, gap = 6, fill = '#1b1b1b', r = 1.8): ReactNode => <>
  <circle cx={32 - gap} cy={y} r={r} fill={fill} /><circle cx={32 + gap} cy={y} r={r} fill={fill} />
</>;
const smile = (y = 36): ReactNode => <path d={`M27 ${y}q5 4 10 0`} stroke="#7a2e2e" strokeWidth="1.6" fill="none" strokeLinecap="round" />;
const glasses: ReactNode = <g fill="none" stroke="#222" strokeWidth="1.4"><circle cx="26" cy="29" r="4.5" /><circle cx="38" cy="29" r="4.5" /><path d="M30.5 29h3" /></g>;
function Person({ skin, top, hairBack, hairFront, extra }: { skin: string; top: string; hairBack?: ReactNode; hairFront?: ReactNode; extra?: ReactNode }): JSX.Element {
  return <>{hairBack}<path d="M8 64c2-14 12-18 24-18s22 4 24 18z" fill={top} /><rect x="28" y="38" width="8" height="9" fill={skin} />
    <ellipse cx="32" cy="29" rx="12" ry="13.5" fill={skin} />{hairFront}{eyes()}{smile()}{extra}</>;
}

interface Art { bg: string; art: JSX.Element }
const ARTS: Record<string, Art> = {
  'preset-1': { bg: '#1e88e5', art: <Person skin="#f1c7a0" top="#ffffff" hairFront={<path d="M19.5 27c-1-14 24-16 25 0-4-5-8-7-12.5-7s-8 2-12.5 7z" fill="#3b2a1d" />} /> },
  'preset-2': { bg: '#43a047', art: <Person skin="#d29a6c" top="#263238" hairFront={<path d="M19.5 26c0-13 25-13 25 0-5-4-20-4-25 0z" fill="#1c1c1c" />} extra={<path d="M21 33c1 12 21 12 22 0-3 5-6 6-11 6s-8-1-11-6z" fill="#1c1c1c" />} /> },
  'preset-3': { bg: '#8e24aa', art: <Person skin="#8d5a3b" top="#ffb300" hairFront={<path d="M19.5 27c-1-12 6-15 12.5-15s13.5 3 12.5 15c-3-5-7-6-12.5-6s-9 1-12.5 6z" fill="#111" />} extra={glasses} /> },
  'preset-4': { bg: '#fb8c00', art: <Person skin="#f6d3b3" top="#37474f" extra={<path d="M26 34q6 3 12 0" stroke="#6b4226" strokeWidth="2.6" fill="none" strokeLinecap="round" />} /> },
  'preset-5': { bg: '#e53935', art: <Person skin="#f1c7a0" top="#6a1b9a" hairBack={<path d="M16 30c-2-20 30-20 32 0v22H16z" fill="#7b3f1d" />} hairFront={<path d="M19.5 27c2-9 23-9 25 0-6-3-19-3-25 0z" fill="#7b3f1d" />} /> },
  'preset-6': { bg: '#00897b', art: <Person skin="#c68a60" top="#fdd835" hairBack={<circle cx="32" cy="13" r="6" fill="#1c1c1c" />} hairFront={<path d="M19.5 27c1-13 24-13 25 0-6-4-19-4-25 0z" fill="#1c1c1c" />} /> },
  'preset-7': { bg: '#3949ab', art: <Person skin="#7a4a2d" top="#ef5350" hairBack={<circle cx="32" cy="22" r="17" fill="#111" />} hairFront={<path d="M20 27c1-9 23-9 24 0-6-3-18-3-24 0z" fill="#111" />} /> },
  'preset-8': { bg: '#6d4c41', art: <Person skin="#e8b88f" top="#26a69a" hairBack={<path d="M18 30c-2-17 28-17 28 0v8H18z" fill="#c9a227" />} hairFront={<path d="M19.5 26c4-8 21-8 25 0-7-2-18-2-25 0z" fill="#c9a227" />} extra={glasses} /> },
  'preset-9': { bg: '#ffb74d', art: <><path d="M14 10l9 10H14zM50 10l-9 10h9z" fill="#8d6e63" /><circle cx="32" cy="34" r="19" fill="#a1887f" />{eyes(31, 7, '#2e7d32', 2.6)}<path d="M30 37h4l-2 2.5z" fill="#ec407a" /><path d="M32 39.5q-3 4-7 2M32 39.5q3 4 7 2M12 38h10M42 38h10" stroke="#3e2723" strokeWidth="1.2" fill="none" /></> },
  'preset-10': { bg: '#4fc3f7', art: <><path d="M13 20c-5 6-4 20 2 22l4-6zM51 20c5 6 4 20-2 22l-4-6z" fill="#6d4c41" /><circle cx="32" cy="34" r="18" fill="#d7b98e" />{eyes(30, 7)}<ellipse cx="32" cy="40" rx="8" ry="6" fill="#f5e6cc" /><ellipse cx="32" cy="37" rx="3.5" ry="2.5" fill="#222" /><path d="M32 39.5v3M28 43q4 3 8 0" stroke="#222" strokeWidth="1.3" fill="none" /></> },
  'preset-11': { bg: '#26a69a', art: <><path d="M12 8l12 14H12zM52 8L40 22h12z" fill="#e65100" /><path d="M14 30c0-12 36-12 36 0 0 14-10 22-18 22s-18-8-18-22z" fill="#ef6c00" /><path d="M20 38c6 6 18 6 24 0-2 8-8 14-12 14s-10-6-12-14z" fill="#fff" />{eyes(30, 7)}<ellipse cx="32" cy="42" rx="2.5" ry="2" fill="#222" /></> },
  'preset-12': { bg: '#a5d6a7', art: <><circle cx="16" cy="16" r="7" fill="#222" /><circle cx="48" cy="16" r="7" fill="#222" /><circle cx="32" cy="34" r="19" fill="#fafafa" /><ellipse cx="25" cy="31" rx="5" ry="6.5" fill="#222" transform="rotate(20 25 31)" /><ellipse cx="39" cy="31" rx="5" ry="6.5" fill="#222" transform="rotate(-20 39 31)" /><circle cx="25" cy="31" r="1.5" fill="#fff" /><circle cx="39" cy="31" r="1.5" fill="#fff" /><ellipse cx="32" cy="40" rx="3.5" ry="2.5" fill="#222" /></> },
  'preset-13': { bg: '#5c6bc0', art: <><path d="M14 14l8 7h20l8-7v28c0 10-8 16-18 16S14 52 14 42z" fill="#8d6e63" /><circle cx="25" cy="30" r="8" fill="#fff8e1" /><circle cx="39" cy="30" r="8" fill="#fff8e1" /><circle cx="25" cy="30" r="3.5" fill="#222" /><circle cx="39" cy="30" r="3.5" fill="#222" /><path d="M32 33l-3 5h6z" fill="#ffb300" /><path d="M22 46q10 6 20 0" stroke="#5d4037" strokeWidth="2" fill="none" /></> },
  'preset-14': { bg: '#90caf9', art: <><circle cx="15" cy="17" r="7" fill="#5d4037" /><circle cx="49" cy="17" r="7" fill="#5d4037" /><circle cx="32" cy="35" r="19" fill="#6d4c41" /><ellipse cx="32" cy="41" rx="9" ry="7" fill="#d7b98e" />{eyes(31, 7, '#111', 2)}<ellipse cx="32" cy="38" rx="3.5" ry="2.5" fill="#222" />{smile(43)}</> },
  'preset-15': { bg: '#f48fb1', art: <><ellipse cx="24" cy="14" rx="5" ry="14" fill="#eceff1" /><ellipse cx="40" cy="14" rx="5" ry="14" fill="#eceff1" /><ellipse cx="24" cy="15" rx="2.5" ry="10" fill="#f8bbd0" /><ellipse cx="40" cy="15" rx="2.5" ry="10" fill="#f8bbd0" /><circle cx="32" cy="38" r="17" fill="#eceff1" />{eyes(35, 6, '#c2185b', 2.2)}<path d="M30 41h4l-2 2.5z" fill="#f06292" /></> },
  'preset-16': { bg: '#81d4fa', art: <><ellipse cx="32" cy="38" rx="19" ry="24" fill="#263238" /><ellipse cx="32" cy="42" rx="12" ry="18" fill="#fff" /><circle cx="26" cy="27" r="2.5" fill="#fff" /><circle cx="38" cy="27" r="2.5" fill="#fff" /><circle cx="26" cy="27" r="1.2" fill="#000" /><circle cx="38" cy="27" r="1.2" fill="#000" /><path d="M28 32h8l-4 5z" fill="#ffa000" /><path d="M12 50c-4-6 0-12 4-8zM52 50c4-6 0-12-4-8z" fill="#263238" /></> },
  'preset-17': { bg: '#ffcc80', art: <><circle cx="32" cy="34" r="25" fill="#bf6f2b" />{Array.from({ length: 12 }, (_, index) => <circle key={index} cx={32 + 21 * Math.cos((index * Math.PI) / 6)} cy={34 + 21 * Math.sin((index * Math.PI) / 6)} r="6" fill="#a1531a" />)}<circle cx="32" cy="35" r="16" fill="#f0b45f" />{eyes(31, 6)}<ellipse cx="32" cy="38" rx="3.5" ry="2.5" fill="#5d3a1a" /><path d="M32 40.5v3M27 45q5 3 10 0" stroke="#5d3a1a" strokeWidth="1.4" fill="none" /></> },
  'preset-18': { bg: '#c5e1a5', art: <><circle cx="21" cy="21" r="8" fill="#43a047" /><circle cx="43" cy="21" r="8" fill="#43a047" /><ellipse cx="32" cy="38" rx="21" ry="17" fill="#66bb6a" /><circle cx="21" cy="21" r="4.5" fill="#fff" /><circle cx="43" cy="21" r="4.5" fill="#fff" /><circle cx="21" cy="21" r="2.2" fill="#111" /><circle cx="43" cy="21" r="2.2" fill="#111" /><path d="M20 40q12 9 24 0" stroke="#1b5e20" strokeWidth="2" fill="none" strokeLinecap="round" /></> },
  'preset-19': { bg: '#78909c', art: <><path d="M32 4v8" stroke="#eceff1" strokeWidth="2.5" /><circle cx="32" cy="5" r="3" fill="#ef5350" /><rect x="14" y="12" width="36" height="32" rx="8" fill="#cfd8dc" /><rect x="19" y="21" width="26" height="12" rx="6" fill="#263238" /><circle cx="26" cy="27" r="3" fill="#4dd0e1" /><circle cx="38" cy="27" r="3" fill="#4dd0e1" /><path d="M24 39h16" stroke="#546e7a" strokeWidth="2.5" strokeDasharray="3 2" /><rect x="22" y="46" width="20" height="18" rx="4" fill="#90a4ae" /></> },
  'preset-20': { bg: '#4a148c', art: <><path d="M22 10l4 8M42 10l-4 8" stroke="#76ff03" strokeWidth="2" /><circle cx="21" cy="9" r="3" fill="#76ff03" /><circle cx="43" cy="9" r="3" fill="#76ff03" /><path d="M32 16c-14 0-18 10-14 22 3 8 8 11 14 11s11-3 14-11c4-12 0-22-14-22z" fill="#76d275" /><ellipse cx="24" cy="30" rx="5" ry="7" fill="#111" transform="rotate(25 24 30)" /><ellipse cx="40" cy="30" rx="5" ry="7" fill="#111" transform="rotate(-25 40 30)" /><path d="M28 42q4 2 8 0" stroke="#1b5e20" strokeWidth="1.5" fill="none" /></> },
  'preset-21': { bg: '#283593', art: <><path d="M14 36c6-2 8-10 12-26l6-6 6 6c4 16 6 24 12 26-6 4-30 4-36 0z" fill="#5e35b1" /><path d="M14 36c10 4 26 4 36 0v4c-10 5-26 5-36 0z" fill="#4527a0" /><circle cx="32" cy="22" r="2.5" fill="#ffd54f" /><ellipse cx="32" cy="46" rx="11" ry="11" fill="#f1c7a0" />{eyes(44, 5)}<path d="M20 50c2 12 22 12 24 0-4 4-8 6-12 6s-8-2-12-6z" fill="#eceff1" /></> },
  'preset-22': { bg: '#0d1b4a', art: <><circle cx="10" cy="12" r="1.2" fill="#fff" /><circle cx="54" cy="20" r="1.2" fill="#fff" /><circle cx="50" cy="8" r="1" fill="#fff" /><circle cx="32" cy="32" r="21" fill="#eceff1" /><rect x="17" y="21" width="30" height="22" rx="11" fill="#1a237e" /><path d="M22 27q10-6 20 0" stroke="#64b5f6" strokeWidth="3" fill="none" strokeLinecap="round" /><circle cx="25" cy="38" r="1.5" fill="#fff" /><rect x="22" y="50" width="20" height="14" rx="5" fill="#cfd8dc" /></> },
  'preset-23': { bg: '#37474f', art: <><circle cx="32" cy="32" r="20" fill="#212121" /><rect x="16" y="26" width="32" height="10" rx="5" fill="#f1c7a0" />{eyes(31, 7, '#111', 2.2)}<path d="M14 24c10-4 26-4 36 0v-3c-10-5-26-5-36 0z" fill="#d32f2f" /><path d="M50 22l8 6-8 2z" fill="#d32f2f" /><rect x="22" y="50" width="20" height="14" rx="4" fill="#212121" /></> },
  'preset-24': { bg: '#ffe082', art: <><path d="M12 22l6 8-8 2zM52 22l-6 8 8 2z" fill="#2e7d32" /><path d="M24 8l3 9h-6zM40 8l3 9h-6z" fill="#fbc02d" /><path d="M32 12c-12 0-18 8-18 20 0 10 8 18 18 18s18-8 18-18c0-12-6-20-18-20z" fill="#43a047" /><ellipse cx="32" cy="42" rx="10" ry="7" fill="#a5d6a7" /><circle cx="28" cy="42" r="1.3" fill="#1b5e20" /><circle cx="36" cy="42" r="1.3" fill="#1b5e20" /><path d="M20 28q5-4 9 0M35 28q5-4 9 0" stroke="#1b5e20" strokeWidth="2" fill="none" /><circle cx="24" cy="31" r="2" fill="#ffeb3b" /><circle cx="40" cy="31" r="2" fill="#ffeb3b" /></> },
};

export const AVATAR_LABELS: Record<string, string> = {
  'preset-1': 'Man', 'preset-2': 'Bearded man', 'preset-3': 'Man with glasses', 'preset-4': 'Man with mustache',
  'preset-5': 'Woman with long hair', 'preset-6': 'Woman with bun', 'preset-7': 'Woman with curls', 'preset-8': 'Blonde woman with glasses',
  'preset-9': 'Cat', 'preset-10': 'Dog', 'preset-11': 'Fox', 'preset-12': 'Panda', 'preset-13': 'Owl', 'preset-14': 'Bear',
  'preset-15': 'Rabbit', 'preset-16': 'Penguin', 'preset-17': 'Lion', 'preset-18': 'Frog',
  'preset-19': 'Robot', 'preset-20': 'Alien', 'preset-21': 'Wizard', 'preset-22': 'Astronaut', 'preset-23': 'Ninja', 'preset-24': 'Dragon',
};

function Preset({ id }: { id: string }): JSX.Element {
  const entry = ARTS[AVATAR_PRESETS.includes(id) ? id : 'preset-1'];
  return <svg viewBox="0 0 64 64" className="h-full w-full" aria-hidden="true"><rect width="64" height="64" fill={entry.bg} />{entry.art}</svg>;
}

export default function Avatar({ avatar, size = 32, label }: { avatar: AvatarValue | null; size?: number; label?: string }): JSX.Element {
  return <span className="inline-block shrink-0 overflow-hidden rounded-full bg-cui-light" style={{ width: size, height: size }} role={label ? 'img' : undefined} aria-label={label}>
    {avatar?.kind === 'preset' && avatar.value ? <Preset id={avatar.value} />
      : avatar?.kind === 'upload' && avatar.value ? <img src={avatar.value} alt="" className="h-full w-full object-cover" /> : null}
  </span>;
}
