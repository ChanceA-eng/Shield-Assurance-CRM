import React, { type JSX, type ReactNode } from 'react';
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

function Anime({ skin, hair, outfit, eye, style, accessory }: { skin: string; hair: string; outfit: string; eye: string; style: 'long' | 'short' | 'twin' | 'spiky' | 'pixie' | 'crop'; accessory?: ReactNode }): JSX.Element {
  return <>
    {style === 'twin' ? <><ellipse cx="15" cy="35" rx="7" ry="19" fill={hair} /><ellipse cx="49" cy="35" rx="7" ry="19" fill={hair} /></> : null}
    <path d={style === 'long' ? 'M15 31Q13 7 32 8T49 31L52 55H12Z'
      : style === 'pixie' || style === 'crop' ? 'M18 29Q17 12 32 12T46 29L44 34H20Z'
        : 'M16 31Q14 8 32 8T48 31L45 42H19Z'} fill={hair} />
    <path d="M8 64Q11 47 27 46H37Q53 47 56 64Z" fill={outfit} />
    <path d="M25 47L32 55L39 47L36 45H28Z" fill="#fff" />
    <path d="M27 39H37V48L32 51L27 48Z" fill={skin} />
    <path d="M19 26Q19 15 32 15T45 26V32Q44 43 32 46Q20 43 19 32Z" fill={skin} />
    <path d={style === 'spiky' ? 'M17 27L14 17L22 19L22 10L29 15L35 7L38 15L48 13L45 27L39 21L32 26L30 19L23 27Z'
      : style === 'pixie' ? 'M18 27Q17 12 32 12Q45 12 46 27L42 25L39 20Q33 24 27 23L23 27Z'
        : style === 'crop' ? 'M19 26Q19 13 32 13T45 26Q40 22 35 23Q29 20 24 24Z'
          : 'M18 27Q16 10 32 10T46 27L43 25L40 19Q36 24 31 25L32 19Q26 26 18 27Z'} fill={hair} />
    {[25, 39].map((x) => <g key={x}><ellipse cx={x} cy="32" rx="3.3" ry="4.3" fill="#fff" /><ellipse cx={x} cy="32.5" rx="2.1" ry="3.3" fill={eye} /><circle cx={x - 0.6} cy="31" r="0.9" fill="#fff" /><path d={`M${x - 3.5} 29q3.5-2 7 0`} stroke="#30222d" strokeWidth="1.1" fill="none" /></g>)}
    <path d="M29.5 40Q32 42 34.5 40" fill="none" stroke="#a95758" strokeWidth="1" strokeLinecap="round" />
    <ellipse cx="21" cy="37" rx="2" ry="1" fill="#ed9b9b" opacity=".55" /><ellipse cx="43" cy="37" rx="2" ry="1" fill="#ed9b9b" opacity=".55" />
    {accessory}
  </>;
}

function AnimeMan({ skin, hair, outfit, eye, style, beard, detail }: {
  skin: string; hair: string; outfit: string; eye: string;
  style: 'swept' | 'curly' | 'short' | 'wavy' | 'fade' | 'buzz'; beard?: 'short' | 'long'; detail?: ReactNode;
}): JSX.Element {
  return <>
    <path d={style === 'fade' || style === 'buzz' ? 'M18 28Q18 12 32 12T46 28L44 32H20Z' : 'M14 30Q13 9 32 9T50 30L47 42H17Z'} fill={hair} />
    <path d="M5 64Q9 48 26 45H38Q55 48 59 64Z" fill={outfit} />
    <path d="M26 39H38V47L32 51L26 47Z" fill={skin} />
    <path d="M18 26Q19 15 32 15T46 26L45 34Q43 43 32 47Q21 43 19 34Z" fill={skin} />
    {beard ? <path d={beard === 'long' ? 'M20 35Q20 42 25 43Q32 47 39 43Q44 41 44 35Q45 50 32 56Q19 50 20 35Z' : 'M20 35Q20 43 32 46Q44 43 44 35Q44 47 32 49Q20 47 20 35Z'} fill={hair} /> : null}
    <path d={style === 'buzz' ? 'M19 26Q19 14 32 14T45 26Q39 22 32 22T19 26Z'
      : style === 'fade' ? 'M19 26Q17 17 22 15Q24 11 28 13Q32 10 36 13Q41 11 43 16Q47 18 45 26Q39 21 32 22Q25 21 19 26Z'
      : style === 'swept' ? 'M16 26Q15 9 32 10Q44 8 48 24L43 22L39 17Q35 23 29 24L31 17Q25 23 16 26Z'
      : style === 'curly' ? 'M17 25Q13 21 17 18Q15 13 21 13Q23 8 28 11Q32 7 36 11Q41 8 44 13Q50 14 47 19Q51 23 46 26Q42 22 38 20Q33 24 28 21Q23 24 17 25Z'
      : style === 'wavy' ? 'M16 27Q14 10 31 9Q48 8 48 27Q44 24 43 20Q39 24 35 21Q32 26 27 22Q22 26 16 27Z'
      : 'M17 26Q15 10 32 10T47 26L43 22Q38 21 35 18Q28 24 17 26Z'} fill={hair} />
    {[25, 39].map((x) => <g key={x}>
      <path d={`M${x - 3.5} 28q3.5-2 7 0`} stroke={hair} strokeWidth="1.8" fill="none" strokeLinecap="round" />
      <path d={`M${x - 3.5} 32q3.5-3 7 0q-3.5 4-7 0Z`} fill="#fff" />
      <ellipse cx={x} cy="32" rx="1.8" ry="2.5" fill={eye} /><circle cx={x - 0.5} cy="31" r="0.7" fill="#fff" />
    </g>)}
    <path d="M29.5 40Q32 41.5 34.5 40" fill="none" stroke="#985b50" strokeWidth="1" strokeLinecap="round" />
    {detail}
  </>;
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
  'preset-25': { bg: '#f9d9a8', art: <><path d="M15 29Q10 19 15 9L25 20M49 29Q54 19 49 9L39 20" fill="#cd834d" stroke="#a66039" strokeWidth="2" /><path d="M14 34Q14 17 32 18T50 34Q51 50 32 53Q13 50 14 34Z" fill="#e9a76e" /><path d="M24 21L32 31L40 21Q39 35 46 41Q43 51 32 53Q21 51 18 41Q25 35 24 21Z" fill="#fff3e1" />{eyes(34, 8, '#412d25', 2.2)}<ellipse cx="32" cy="40" rx="3" ry="2" fill="#56352c" /><path d="M29 43q3 3 6 0" fill="none" stroke="#8c5045" strokeWidth="1.5" /><ellipse cx="20" cy="39" rx="2.5" ry="1.5" fill="#f3a5a0" /><ellipse cx="44" cy="39" rx="2.5" ry="1.5" fill="#f3a5a0" /></> },
  'preset-26': { bg: '#ffe1e7', art: <><path d="M16 28L13 14Q13 9 19 13L25 21M48 28L51 14Q51 9 45 13L39 21" fill="#f5a5b3" /><circle cx="32" cy="34" r="19" fill="#ffc2ce" />{eyes(31, 8, '#57383b', 2.2)}<ellipse cx="32" cy="40" rx="8" ry="6" fill="#ee9cac" /><circle cx="29" cy="40" r="1.2" fill="#b65c70" /><circle cx="35" cy="40" r="1.2" fill="#b65c70" /><circle cx="19" cy="38" r="2.5" fill="#f49bac" /><circle cx="45" cy="38" r="2.5" fill="#f49bac" /></> },
  'preset-27': { bg: '#d8efe8', art: <><circle cx="15" cy="25" r="9" fill="#a5aeb0" /><circle cx="49" cy="25" r="9" fill="#a5aeb0" /><circle cx="15" cy="25" r="5" fill="#f1c6c7" /><circle cx="49" cy="25" r="5" fill="#f1c6c7" /><circle cx="32" cy="34" r="18" fill="#bfc9c9" />{eyes(32, 7, '#35434a', 2.1)}<ellipse cx="32" cy="39" rx="4" ry="6" fill="#52616a" /><path d="M28 46q4 3 8 0" stroke="#6f7776" strokeWidth="1.5" fill="none" /></> },
  'preset-28': { bg: '#ffebc5', art: <><circle cx="17" cy="22" r="7" fill="#d9915a" /><circle cx="47" cy="22" r="7" fill="#d9915a" /><circle cx="32" cy="34" r="19" fill="#edb77e" /><ellipse cx="20" cy="39" rx="7" ry="6" fill="#ffe5c9" /><ellipse cx="44" cy="39" rx="7" ry="6" fill="#ffe5c9" />{eyes(31, 7, '#533a35', 2.4)}<path d="M29 38h6l-3 3z" fill="#cc7b81" /><path d="M27 43q5 4 10 0" fill="none" stroke="#98605c" strokeWidth="1.5" /></> },
  'preset-29': { bg: '#ccecf2', art: <><circle cx="17" cy="22" r="6" fill="#795244" /><circle cx="47" cy="22" r="6" fill="#795244" /><circle cx="32" cy="34" r="19" fill="#9b6b55" /><ellipse cx="32" cy="40" rx="13" ry="9" fill="#ead1ad" />{eyes(31, 7, '#342d29', 2.2)}<ellipse cx="32" cy="38" rx="3" ry="2" fill="#4a3730" /><path d="M26 42q6 5 12 0M18 40l7 1M39 41l7-1" stroke="#765c50" strokeWidth="1.3" fill="none" /></> },
  'preset-30': { bg: '#e4e6d6', art: <><path d="M14 29L15 13L25 20M50 29L49 13L39 20" fill="#a94738" stroke="#eee1c5" strokeWidth="3" /><circle cx="32" cy="34" r="19" fill="#c86549" /><path d="M16 33q8 2 11-7l5 8 5-8q3 9 11 7-1 18-16 20-15-2-16-20z" fill="#f6e8d1" /><path d="M18 28q4-5 9 0M37 28q5-5 9 0" stroke="#8c4438" strokeWidth="3" fill="none" />{eyes(32, 7, '#3c3431', 2.1)}<path d="M29 40h6l-3 3z" fill="#533b38" /></> },
  'preset-31': { bg: '#dcebcf', art: <><circle cx="32" cy="34" r="19" fill="#b49b7c" /><path d="M16 31q8-10 14 1-3 10-10 9-6-1-4-10M48 31q-8-10-14 1 3 10 10 9 6-1 4-10" fill="#78695e" />{eyes(33, 7, '#332e2b', 1.8)}<ellipse cx="32" cy="40" rx="3.5" ry="2.5" fill="#55483d" /><path d="M27 44q5 3 10 0" stroke="#6b5549" strokeWidth="1.4" fill="none" /></> },
  'preset-32': { bg: '#e6d9f4', art: <><g fill="#fffaf1"><circle cx="19" cy="22" r="8" /><circle cx="29" cy="18" r="8" /><circle cx="39" cy="18" r="8" /><circle cx="47" cy="24" r="8" /><circle cx="18" cy="36" r="8" /><circle cx="46" cy="36" r="8" /><circle cx="32" cy="40" r="15" /></g><ellipse cx="32" cy="34" rx="13" ry="14" fill="#d8c6b5" />{eyes(32, 5, '#483f42', 1.8)}<path d="M29 39q3 3 6 0" fill="none" stroke="#806a67" strokeWidth="1.3" /><circle cx="21" cy="38" r="2" fill="#edaeb1" /><circle cx="43" cy="38" r="2" fill="#edaeb1" /></> },
  'preset-33': { bg: '#cfecf5', art: <><path d="M25 18q-4-9 3-10l4 7q4-8 9-5l-3 9" fill="#ffe27a" /><circle cx="32" cy="35" r="19" fill="#ffe27a" />{eyes(31, 7, '#544437', 2.1)}<path d="M26 37q6-3 12 0l-6 6z" fill="#f29e4c" /><circle cx="19" cy="38" r="2.5" fill="#f6b2a1" /><circle cx="45" cy="38" r="2.5" fill="#f6b2a1" /></> },
  'preset-34': { bg: '#d7e8f7', art: <><path d="M17 26L14 13Q18 10 24 20M47 26L50 13Q46 10 40 20" fill="#e4bdac" /><circle cx="32" cy="34" r="19" fill="#faf6ea" /><path d="M18 26q6-10 12-7l-4 10-8 4zM43 40q8-4 5-12l-6 2z" fill="#574b49" />{eyes(32, 7, '#403b38', 2)}<ellipse cx="32" cy="41" rx="9" ry="6" fill="#eebfc0" /><circle cx="29" cy="41" r="1.2" fill="#bd8587" /><circle cx="35" cy="41" r="1.2" fill="#bd8587" /></> },
  'preset-35': { bg: '#d7e8fa', art: <><path d="M16 28L7 20M15 34L5 33M16 40L7 46M48 28L57 20M49 34L59 33M48 40L57 46" stroke="#f08caa" strokeWidth="4" strokeLinecap="round" /><ellipse cx="32" cy="35" rx="19" ry="16" fill="#f7b7cc" />{eyes(33, 7, '#513a4a', 2.3)}<path d="M28 40q4 4 8 0" stroke="#9e596e" strokeWidth="1.4" fill="none" /><circle cx="21" cy="39" r="2.5" fill="#f294b0" /><circle cx="43" cy="39" r="2.5" fill="#f294b0" /></> },
  'preset-36': { bg: '#d8eddb', art: <><circle cx="18" cy="21" r="5" fill="#926c52" /><circle cx="46" cy="21" r="5" fill="#926c52" /><path d="M13 34Q13 19 32 19T51 34V42Q49 52 32 52T13 42Z" fill="#b88c69" /><path d="M15 39q17-7 34 0v5q-3 8-17 8t-17-8z" fill="#d0aa83" />{eyes(32, 8, '#44352e', 2)}<ellipse cx="32" cy="40" rx="4" ry="2.5" fill="#644c3e" /><path d="M28 44q4 3 8 0" fill="none" stroke="#745646" strokeWidth="1.3" /><circle cx="48" cy="12" r="5" fill="#f8a7b3" /><circle cx="48" cy="12" r="2" fill="#f7df75" /></> },
  'preset-37': { bg: '#fce1ee', art: <Anime skin="#f5cbb4" hair="#d97ea3" outfit="#8a6ab6" eye="#8d5b9c" style="twin" accessory={<><circle cx="17" cy="17" r="3" fill="#f7e19f" /><circle cx="47" cy="17" r="3" fill="#f7e19f" /></>} /> },
  'preset-38': { bg: '#d7eafa', art: <Anime skin="#e7b28d" hair="#344b74" outfit="#e3a65c" eye="#478da6" style="spiky" accessory={<path d="M20 20Q32 17 44 20" stroke="#e9bd73" strokeWidth="2" fill="none" />} /> },
  'preset-39': { bg: '#e9e1fa', art: <Anime skin="#f6d5bd" hair="#8570bd" outfit="#555d98" eye="#6f70bc" style="long" accessory={<path d="M42 14l1.5 3 3.5.5-2.5 2.5.5 3.5-3-1.6-3 1.6.5-3.5-2.5-2.5 3.5-.5z" fill="#f8df83" />} /> },
  'preset-40': { bg: '#d9f1e7', art: <Anime skin="#b97956" hair="#38334f" outfit="#5c9384" eye="#7aaa87" style="short" accessory={<><circle cx="17" cy="29" r="2.7" fill="#dfb96e" /><circle cx="47" cy="29" r="2.7" fill="#dfb96e" /></>} /> },
  'preset-41': { bg: '#ffe8d2', art: <Anime skin="#f4c3a5" hair="#e7975f" outfit="#b75867" eye="#a67351" style="pixie" accessory={<path d="M38 18l6 2" fill="none" stroke="#f7e0a4" strokeWidth="2" strokeLinecap="round" />} /> },
  'preset-42': { bg: '#dce6fa', art: <Anime skin="#c9906a" hair="#718dbb" outfit="#344b70" eye="#6488bc" style="long" accessory={<path d="M19 20q13-5 26 0" stroke="#e7e9f8" strokeWidth="2.5" fill="none" />} /> },
  'preset-43': { bg: '#f9dce1', art: <Anime skin="#f3c6a9" hair="#523b4c" outfit="#ad6b82" eye="#aa7869" style="twin" accessory={<><path d="M14 18l4-3 3 3-3 3zM43 18l3-3 4 3-4 3z" fill="#ec98af" /><circle cx="18" cy="18" r="1.3" fill="#fff0b0" /><circle cx="46" cy="18" r="1.3" fill="#fff0b0" /></>} /> },
  'preset-44': { bg: '#e4f1ed', art: <Anime skin="#ecc29f" hair="#5b857c" outfit="#806798" eye="#729c82" style="spiky" accessory={<path d="M41 14l3-3 3 3-3 3z" fill="#f3d16f" />} /> },
  'preset-45': { bg: '#f6e5bb', art: <AnimeMan skin="#dba77d" hair="#503a2e" outfit="#8b7161" eye="#70523d" style="curly" detail={<><path d="M24 46L38 64" stroke="#d7ba88" strokeWidth="3" /><path d="M19 54q-2-5 2-7" fill="none" stroke="#d7ba88" strokeWidth="1.5" /></>} /> },
  'preset-46': { bg: '#dcecf4', art: <AnimeMan skin="#bd805e" hair="#302b32" outfit="#eee0c5" eye="#554039" style="wavy" detail={<><path d="M14 51L22 48L30 64H21Z" fill="#b95d57" /><path d="M42 48L50 51L43 64H34Z" fill="#648a9e" /><path d="M18 52L24 64M45 51L39 64" stroke="#d9b866" strokeWidth="2" /></>} /> },
  'preset-47': { bg: '#e9dfc9', art: <AnimeMan skin="#c48b68" hair="#e7e1d5" outfit="#897a6c" eye="#6f665d" style="wavy" beard="long" detail={<path d="M53 62V25Q53 18 48 18Q44 18 44 23" fill="none" stroke="#866447" strokeWidth="3" strokeLinecap="round" />} /> },
  'preset-48': { bg: '#d2e7ed', art: <AnimeMan skin="#b97b58" hair="#493932" outfit="#d2bd9e" eye="#60483b" style="wavy" beard="short" detail={<><path d="M19 19Q32 12 45 19" fill="none" stroke="#ece0c7" strokeWidth="4" /><path d="M12 52l9 12M16 49l10 15M10 58h14M13 53h9" fill="none" stroke="#a78b6e" strokeWidth="1" /></>} /> },
  'preset-49': { bg: '#dce8f8', art: <AnimeMan skin="#e9b898" hair="#3b414f" outfit="#546f91" eye="#54849d" style="swept" detail={<path d="M27 48l5 8 5-8" fill="#f7f3e7" />} /> },
  'preset-50': { bg: '#e0eddf', art: <AnimeMan skin="#9e684c" hair="#282a2c" outfit="#d4ae62" eye="#614e3e" style="curly" detail={<path d="M17 56Q32 51 47 56" stroke="#f8e9ba" strokeWidth="2" fill="none" />} /> },
  'preset-51': { bg: '#f4e3d3', art: <AnimeMan skin="#d59773" hair="#583b32" outfit="#628476" eye="#5e7461" style="wavy" beard="short" detail={<path d="M16 19Q32 12 48 19" stroke="#ccb082" strokeWidth="3" fill="none" />} /> },
  'preset-52': { bg: '#e5e0f3', art: <AnimeMan skin="#f0c3a2" hair="#76628e" outfit="#605a82" eye="#8578a6" style="swept" detail={<><circle cx="25" cy="32" r="5" fill="none" stroke="#526072" strokeWidth="1.3" /><circle cx="39" cy="32" r="5" fill="none" stroke="#526072" strokeWidth="1.3" /><path d="M30 32h4" stroke="#526072" strokeWidth="1.3" /></>} /> },
  'preset-53': { bg: '#d7eae9', art: <AnimeMan skin="#d7a47d" hair="#283f49" outfit="#3b777c" eye="#527b84" style="short" detail={<><path d="M16 26Q16 9 32 9T48 26" stroke="#d8ae68" strokeWidth="2.5" fill="none" /><rect x="14" y="23" width="4" height="8" rx="2" fill="#d8ae68" /><rect x="46" y="23" width="4" height="8" rx="2" fill="#d8ae68" /></>} /> },
  'preset-54': { bg: '#f8e5dd', art: <AnimeMan skin="#edc0a3" hair="#aa714c" outfit="#9b6262" eye="#8a715d" style="wavy" detail={<path d="M18 20Q19 12 32 12T46 20" fill="none" stroke="#efc68a" strokeWidth="2" />} /> },
  'preset-55': { bg: '#e1e7f2', art: <AnimeMan skin="#80533f" hair="#242530" outfit="#4c5c82" eye="#685049" style="short" beard="short" detail={<path d="M25 47l7 7 7-7" fill="#e8e7ed" />} /> },
  'preset-56': { bg: '#eef0d7', art: <AnimeMan skin="#e6b694" hair="#576d5d" outfit="#7d8f6c" eye="#729179" style="swept" detail={<><path d="M21 56l5-3 3 3-3 3z" fill="#ead49a" /><path d="M37 53h9" stroke="#ead49a" strokeWidth="2" /></>} /> },
  'preset-57': { bg: '#d8eaf2', art: <Person skin="#744431" top="#d38b4e" hairBack={<><circle cx="22" cy="19" r="8" fill="#241b1b" /><circle cx="32" cy="15" r="9" fill="#241b1b" /><circle cx="42" cy="19" r="8" fill="#241b1b" /></>} hairFront={<path d="M19 27Q17 16 32 16T45 27Q40 22 36 23Q32 20 28 23Q23 21 19 27Z" fill="#241b1b" />} /> },
  'preset-58': { bg: '#f5e1d7', art: <Person skin="#c18862" top="#486b88" hairBack={<path d="M16 28Q15 10 32 10T48 28L50 49H14Z" fill="#282320" />} hairFront={<path d="M19 26Q19 13 32 13T45 26Q36 21 29 22L24 25Z" fill="#282320" />} extra={<path d="M17 25Q15 39 20 46M47 25Q49 39 44 46" fill="none" stroke="#282320" strokeWidth="3" />} /> },
  'preset-59': { bg: '#e5e3f3', art: <Person skin="#a46d4e" top="#f1e7d4" hairBack={<path d="M12 52Q14 12 32 11Q50 12 52 52Z" fill="#5f678c" />} extra={<path d="M16 45Q19 54 32 55Q45 54 48 45L51 64H13Z" fill="#5f678c" />} /> },
  'preset-60': { bg: '#d9eee6', art: <Person skin="#e0b492" top="#5c8e79" hairFront={<path d="M19 27Q18 14 32 14T45 27Q39 20 34 21Q27 25 19 27Z" fill="#302b28" />} extra={glasses} /> },
  'preset-61': { bg: '#f2e4bb', art: <Person skin="#8d5b3e" top="#6b7190" hairBack={<path d="M15 27Q15 10 32 10T49 27V49H15Z" fill="#322321" />} hairFront={<path d="M19 26Q19 14 32 14T45 26L40 22L36 24L32 21L28 24L24 22Z" fill="#322321" />} extra={<path d="M19 27v18M23 27v20M41 27v20M45 27v18" stroke="#4d342c" strokeWidth="2" />} /> },
  'preset-62': { bg: '#f4dce1', art: <Person skin="#e8c19f" top="#ab6775" hairBack={<path d="M16 29Q15 10 32 10T48 29V45H16Z" fill="#46332b" />} hairFront={<path d="M19 27Q18 14 32 14T45 27Q37 23 32 21Q25 25 19 27Z" fill="#46332b" />} extra={<><circle cx="19" cy="35" r="1.5" fill="#e4b85c" /><circle cx="45" cy="35" r="1.5" fill="#e4b85c" /></>} /> },
  'preset-63': { bg: '#e0eaf8', art: <AnimeMan skin="#714832" hair="#211d23" outfit="#567c97" eye="#523a34" style="curly" /> },
  'preset-64': { bg: '#f5e1dd', art: <Anime skin="#ad7959" hair="#302627" outfit="#a86980" eye="#74513c" style="long" accessory={<path d="M20 17q12-6 24 0" fill="none" stroke="#e4bd7e" strokeWidth="2" />} /> },
  'preset-65': { bg: '#dcefe4', art: <AnimeMan skin="#d7a47f" hair="#24252b" outfit="#567e6b" eye="#5d5448" style="short" /> },
  'preset-66': { bg: '#ece2f4', art: <Anime skin="#e4bc9e" hair="#2f2934" outfit="#76688d" eye="#665174" style="short" accessory={<path d="M40 17l3-3 3 3-3 3z" fill="#f3d37d" />} /> },
  'preset-67': { bg: '#f7e9d8', art: <AnimeMan skin="#a46c4c" hair="#312724" outfit="#a57355" eye="#70513e" style="wavy" beard="short" /> },
  'preset-68': { bg: '#dbeaf2', art: <Anime skin="#754d3b" hair="#252127" outfit="#59878b" eye="#5b4840" style="twin" accessory={<><circle cx="17" cy="17" r="2.5" fill="#f1c880" /><circle cx="47" cy="17" r="2.5" fill="#f1c880" /></>} /> },
  'preset-69': { bg: '#e5d7c3', art: <Person skin="#553629" top="#345e73" hairFront={<path d="M19 27Q16 15 23 14Q27 10 32 13Q38 9 42 14Q48 16 45 27Q37 22 32 24Q25 21 19 27Z" fill="#211915" />} extra={<path d="M21 36Q21 45 32 47Q43 45 43 36Q40 42 32 42Q24 42 21 36Z" fill="#211915" />} /> },
  'preset-70': { bg: '#d7e8e4', art: <AnimeMan skin="#59392d" hair="#1d1919" outfit="#426e5c" eye="#563d32" style="curly" beard="short" /> },
  'preset-71': { bg: '#f5e1e9', art: <Person skin="#603d2e" top="#a15370" hairBack={<><circle cx="20" cy="19" r="9" fill="#211a1b" /><circle cx="44" cy="19" r="9" fill="#211a1b" /></>} hairFront={<path d="M19 27Q16 14 32 14T45 27Q38 22 32 24Q25 21 19 27Z" fill="#211a1b" />} extra={<><circle cx="19" cy="36" r="2" fill="#e2bb67" /><circle cx="45" cy="36" r="2" fill="#e2bb67" /></>} /> },
  'preset-72': { bg: '#f3e3ce', art: <Anime skin="#674333" hair="#211b1b" outfit="#b67854" eye="#684735" style="long" accessory={<path d="M17 19Q32 11 47 19" fill="none" stroke="#dfbd77" strokeWidth="2" />} /> },
  'preset-73': { bg: '#f6dfd0', art: <><path d="M14 24L15 9L25 19M50 24L49 9L39 19" fill="#d59768" /><ellipse cx="32" cy="34" rx="19" ry="18" fill="#efbc87" /><path d="M27 18l5 8 5-8" stroke="#c98152" strokeWidth="2" fill="none" />{eyes(32, 7, '#456b4b', 2.4)}<path d="M29 38h6l-3 3z" fill="#c77776" /><path d="M32 41q-4 4-8 1M32 41q4 4 8 1M11 38h10M43 38h10" stroke="#805849" fill="none" /></> },
  'preset-74': { bg: '#e2e8f6', art: <><ellipse cx="24" cy="15" rx="5" ry="14" fill="#bba9a4" /><ellipse cx="40" cy="15" rx="5" ry="14" fill="#bba9a4" /><ellipse cx="24" cy="15" rx="2" ry="10" fill="#eac4ca" /><ellipse cx="40" cy="15" rx="2" ry="10" fill="#eac4ca" /><circle cx="32" cy="38" r="17" fill="#d9c9c1" />{eyes(35, 6, '#443638', 2.1)}<path d="M29 41h6l-3 3z" fill="#d48b96" /><path d="M32 44q-3 3-6 0M32 44q3 3 6 0" fill="none" stroke="#876963" /></> },
  'preset-75': { bg: '#dcecdf', art: <><path d="M11 24L13 7L26 20M53 24L51 7L38 20" fill="#c67441" /><path d="M14 29Q15 18 32 18T50 29Q49 46 32 53Q15 46 14 29Z" fill="#e69a5e" /><path d="M17 36Q24 39 32 34Q40 39 47 36Q44 48 32 52Q20 48 17 36Z" fill="#fff2df" />{eyes(31, 7, '#3c332c', 2)}<ellipse cx="32" cy="40" rx="3" ry="2" fill="#47342f" /></> },
  'preset-76': { bg: '#e8e4d7', art: <><path d="M14 24L16 8L24 19M50 24L48 8L40 19" fill="#bd946d" /><path d="M16 9l-2-6M48 9l2-6" stroke="#493c32" strokeWidth="2" /><path d="M14 30Q15 18 32 18T50 30L48 43Q43 52 32 53Q21 52 16 43Z" fill="#d8b589" /><path d="M18 37Q24 41 32 36Q40 41 46 37Q44 48 32 51Q20 48 18 37Z" fill="#f7ead5" />{eyes(31, 7, '#796b42', 2)}<path d="M29 39h6l-3 3z" fill="#805d50" /><path d="M16 39l-6-2M48 39l6-2" stroke="#876c59" fill="none" /></> },
  'preset-77': { bg: '#dce7f1', art: <><path d="M16 20Q7 19 10 39Q13 45 19 38M48 20Q57 19 54 39Q51 45 45 38" fill="#87624c" /><ellipse cx="32" cy="34" rx="18" ry="19" fill="#cba47c" /><ellipse cx="32" cy="40" rx="9" ry="7" fill="#f5e5ce" />{eyes(31, 7, '#362c27', 2)}<ellipse cx="32" cy="38" rx="3.5" ry="2.5" fill="#49352d" /><path d="M32 40v3q-3 3-6 0M32 43q3 3 6 0" stroke="#725344" fill="none" /></> },
  'preset-78': { bg: '#d9e8ef', art: <Person skin="#57372b" top="#426c82" hairFront={<path d="M19 26Q18 15 32 15T45 26Q38 22 32 23Q25 21 19 26Z" fill="#211918" />} /> },
  'preset-79': { bg: '#f0e2d3', art: <Person skin="#936044" top="#70805b" hairFront={<path d="M19 27Q17 17 22 15Q25 11 29 13Q33 10 37 13Q42 11 44 17Q47 21 45 27Q38 22 32 23Q25 21 19 27Z" fill="#27201e" />} extra={glasses} /> },
  'preset-80': { bg: '#f4dce6', art: <Person skin="#633f31" top="#a35d7b" hairFront={<path d="M19 26Q18 15 32 14T45 27Q40 22 34 22Q28 24 23 23Z" fill="#241b1b" />} extra={<><circle cx="19" cy="35" r="1.5" fill="#e8c66d" /><circle cx="45" cy="35" r="1.5" fill="#e8c66d" /></>} /> },
  'preset-81': { bg: '#e3e7f6', art: <Person skin="#d5a581" top="#626b99" hairFront={<path d="M19 27Q17 15 32 14T45 27L41 24L38 19Q32 24 24 23Z" fill="#3c2b28" />} /> },
  'preset-82': { bg: '#e0eddf', art: <Person skin="#b9825d" top="#477761" hairFront={<path d="M19 27Q17 15 32 14T45 27Q41 22 35 20Q28 25 19 27Z" fill="#262627" />} extra={<path d="M23 39Q32 45 41 39Q39 47 32 47Q25 47 23 39Z" fill="#262627" />} /> },
  'preset-83': { bg: '#f7e8ce', art: <Person skin="#dfad88" top="#b17952" hairFront={<path d="M19 27Q18 14 32 14T45 27Q39 21 33 21Q26 25 19 27Z" fill="#744f37" />} extra={glasses} /> },
  'preset-84': { bg: '#e6dff0', art: <Person skin="#80513c" top="#775e91" hairFront={<path d="M19 27Q17 16 23 14Q27 11 32 14Q37 11 41 14Q47 17 45 27Q38 23 32 24Q25 22 19 27Z" fill="#211a1b" />} /> },
  'preset-85': { bg: '#e0edf3', art: <AnimeMan skin="#5e3b2e" hair="#201a19" outfit="#406986" eye="#63483b" style="fade" /> },
  'preset-86': { bg: '#e8e4f2', art: <AnimeMan skin="#a56c4e" hair="#292323" outfit="#695e83" eye="#60463c" style="buzz" beard="short" /> },
  'preset-87': { bg: '#f6dfdf', art: <Anime skin="#704836" hair="#282021" outfit="#a36075" eye="#674b3e" style="crop" accessory={<><circle cx="19" cy="35" r="1.5" fill="#e8c775" /><circle cx="45" cy="35" r="1.5" fill="#e8c775" /></>} /> },
  'preset-88': { bg: '#e0eee9', art: <Anime skin="#d3a27e" hair="#302b2d" outfit="#518274" eye="#557662" style="pixie" /> },
  'preset-89': { bg: '#f5ead6', art: <AnimeMan skin="#d5a181" hair="#584132" outfit="#a47c55" eye="#705c45" style="buzz" detail={<path d="M25 47l7 7 7-7" fill="#f5eddf" />} /> },
  'preset-90': { bg: '#e7e2f5', art: <Anime skin="#a36d50" hair="#352d38" outfit="#746494" eye="#755d74" style="pixie" accessory={<path d="M38 19l5 2" stroke="#eacb7f" strokeWidth="2" strokeLinecap="round" />} /> },
  'preset-91': { bg: '#e5eee0', art: <AnimeMan skin="#80523d" hair="#241e1c" outfit="#5e8068" eye="#674d40" style="fade" detail={<><circle cx="25" cy="32" r="5" fill="none" stroke="#526072" strokeWidth="1.3" /><circle cx="39" cy="32" r="5" fill="none" stroke="#526072" strokeWidth="1.3" /><path d="M30 32h4" stroke="#526072" strokeWidth="1.3" /></>} /> },
};

export const AVATAR_LABELS: Record<string, string> = {
  'preset-1': 'Man', 'preset-2': 'Bearded man', 'preset-3': 'Man with glasses', 'preset-4': 'Man with mustache',
  'preset-5': 'Woman with long hair', 'preset-6': 'Woman with bun', 'preset-7': 'Woman with curls', 'preset-8': 'Blonde woman with glasses',
  'preset-9': 'Cat', 'preset-10': 'Dog', 'preset-11': 'Fox', 'preset-12': 'Panda', 'preset-13': 'Owl', 'preset-14': 'Bear',
  'preset-15': 'Rabbit', 'preset-16': 'Penguin', 'preset-17': 'Lion', 'preset-18': 'Frog',
  'preset-19': 'Robot', 'preset-20': 'Alien', 'preset-21': 'Wizard', 'preset-22': 'Astronaut', 'preset-23': 'Ninja', 'preset-24': 'Dragon',
  'preset-25': 'Corgi', 'preset-26': 'Piglet', 'preset-27': 'Koala', 'preset-28': 'Hamster', 'preset-29': 'Otter', 'preset-30': 'Red panda',
  'preset-31': 'Sloth', 'preset-32': 'Lamb', 'preset-33': 'Duckling', 'preset-34': 'Calf', 'preset-35': 'Axolotl', 'preset-36': 'Capybara',
  'preset-37': 'Anime pink twin tails', 'preset-38': 'Anime blue-haired adventurer', 'preset-39': 'Anime lavender star',
  'preset-40': 'Anime short-haired traveler', 'preset-41': 'Anime pixie with hair clip', 'preset-42': 'Anime blue-haired dreamer',
  'preset-43': 'Anime ribbon twin tails', 'preset-44': 'Anime green-haired hero',
  'preset-45': 'Anime David-inspired shepherd', 'preset-46': 'Anime Joseph-inspired traveler', 'preset-47': 'Anime Moses-inspired elder',
  'preset-48': 'Anime biblical-era fisherman', 'preset-49': 'Anime student', 'preset-50': 'Anime athlete',
  'preset-51': 'Anime bearded explorer', 'preset-52': 'Anime artist with glasses', 'preset-53': 'Anime music fan',
  'preset-54': 'Anime wavy-haired friend', 'preset-55': 'Anime teacher', 'preset-56': 'Anime green-haired adventurer',
  'preset-57': 'Person with curly hair', 'preset-58': 'Person with long braids', 'preset-59': 'Person with headscarf',
  'preset-60': 'Person with short hair and glasses', 'preset-61': 'Person with braids', 'preset-62': 'Person with earrings',
  'preset-63': 'Anime curly-haired student', 'preset-64': 'Anime long-haired artist', 'preset-65': 'Anime short-haired traveler',
  'preset-66': 'Anime short-haired friend', 'preset-67': 'Anime bearded traveler', 'preset-68': 'Anime twin-tailed explorer',
  'preset-69': 'Black man with beard', 'preset-70': 'Black anime man', 'preset-71': 'Black woman with puffs', 'preset-72': 'Black anime woman',
  'preset-73': 'Orange tabby cat', 'preset-74': 'Brown rabbit', 'preset-75': 'Red fox', 'preset-76': 'Lynx', 'preset-77': 'Brown puppy',
  'preset-78': 'Person with close crop', 'preset-79': 'Person with short curls and glasses', 'preset-80': 'Woman with short crop',
  'preset-81': 'Woman with pixie cut', 'preset-82': 'Man with short hair and beard', 'preset-83': 'Person with short hair and glasses',
  'preset-84': 'Person with short natural curls', 'preset-85': 'Anime man with fade', 'preset-86': 'Anime man with buzz cut and beard',
  'preset-87': 'Anime woman with close crop', 'preset-88': 'Anime woman with pixie cut', 'preset-89': 'Anime man with buzz cut',
  'preset-90': 'Anime person with pixie cut', 'preset-91': 'Anime man with fade and glasses',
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
