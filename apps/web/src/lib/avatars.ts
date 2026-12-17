export const AVATAR_PRESETS = Array.from({ length: 24 }, (_, index) => `preset-${index + 1}`);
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
