export const AVATAR_PRESETS = Array.from({ length: 91 }, (_, index) => `preset-${index + 1}`);
export const AVATAR_GROUPS = [
  { label: 'People', ids: [1,2,3,4,5,6,7,8,57,58,59,60,61,62,69,71,78,79,80,81,82,83,84] },
  { label: 'Animals', ids: [9,10,11,12,13,14,15,16,17,18,25,26,27,28,29,30,31,32,33,34,35,36,73,74,75,76,77] },
  { label: 'Anime', ids: [37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,63,64,65,66,67,68,70,72,85,86,87,88,89,90,91] },
  { label: 'Fictional', ids: [19,20,21,22,23,24] },
].map(({ label, ids }) => ({ label, ids: ids.map((id) => `preset-${id}`) }));
export const MAX_AVATAR_CHARS = 70000;
const PREFIX = 'data:image/jpeg;base64,';

export function validAvatar(kind: unknown, value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (kind === 'preset') return AVATAR_PRESETS.includes(value);
  if (kind !== 'upload' || value.length > MAX_AVATAR_CHARS || !value.startsWith(PREFIX)) return false;
  const data = value.slice(PREFIX.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return false;
  const bytes = Buffer.from(data, 'base64');
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}
