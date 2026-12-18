import { describe, expect, it } from 'vitest';
import { validAvatar } from './avatars';

const jpeg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64')}`;

describe('validAvatar', () => {
  it('accepts built-in avatars and real JPEG uploads only', () => {
    expect(validAvatar('preset', 'preset-24')).toBe(true);
    expect(validAvatar('preset', 'preset-25')).toBe(true);
    expect(validAvatar('preset', 'preset-44')).toBe(true);
    expect(validAvatar('preset', 'preset-45')).toBe(true);
    expect(validAvatar('preset', 'preset-56')).toBe(true);
    expect(validAvatar('preset', 'preset-57')).toBe(true);
    expect(validAvatar('preset', 'preset-68')).toBe(true);
    expect(validAvatar('preset', 'preset-69')).toBe(true);
    expect(validAvatar('preset', 'preset-77')).toBe(true);
    expect(validAvatar('preset', 'preset-78')).toBe(false);
    expect(validAvatar('upload', jpeg)).toBe(true);
    expect(validAvatar('upload', `data:image/jpeg;base64,${Buffer.from('<svg onload=x>').toString('base64')}`)).toBe(false);
    expect(validAvatar('upload', 'data:image/svg+xml;base64,AAAA')).toBe(false);
    expect(validAvatar('upload', `${jpeg}${'A'.repeat(70000)}`)).toBe(false);
  });
});
