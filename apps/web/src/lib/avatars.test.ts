import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Avatar, { AVATAR_LABELS } from '../components/crm/Avatar';
import { AVATAR_GROUPS, AVATAR_PRESETS, validAvatar } from './avatars';

const jpeg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64')}`;

describe('validAvatar', () => {
  it('makes every preset discoverable exactly once and renders the new short-hair options', () => {
    const displayed = AVATAR_GROUPS.flatMap((group) => group.ids);
    expect(new Set(displayed).size).toBe(displayed.length);
    expect([...displayed].sort()).toEqual([...AVATAR_PRESETS].sort());
    const rendered = AVATAR_PRESETS.slice(77).map((value) => {
      expect(AVATAR_LABELS[value]).toBeTruthy();
      return renderToStaticMarkup(createElement(Avatar, { avatar: { kind: 'preset', value } }));
    });
    expect(new Set(rendered).size).toBe(14);
    expect(rendered.every((art) => art.includes('<svg'))).toBe(true);
  });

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
    expect(validAvatar('preset', 'preset-78')).toBe(true);
    expect(validAvatar('preset', 'preset-91')).toBe(true);
    expect(validAvatar('preset', 'preset-92')).toBe(false);
    expect(validAvatar('upload', jpeg)).toBe(true);
    expect(validAvatar('upload', `data:image/jpeg;base64,${Buffer.from('<svg onload=x>').toString('base64')}`)).toBe(false);
    expect(validAvatar('upload', 'data:image/svg+xml;base64,AAAA')).toBe(false);
    expect(validAvatar('upload', `${jpeg}${'A'.repeat(70000)}`)).toBe(false);
  });
});
