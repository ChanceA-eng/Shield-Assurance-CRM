import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { AVATAR_PRESETS } from '../../lib/avatars';

describe('avatar catalog', () => {
  afterAll(() => vi.unstubAllGlobals());

  it('renders distinct, named artwork for the new presets without changing existing labels', async () => {
    vi.stubGlobal('React', React);
    const { default: Avatar, AVATAR_LABELS } = await import('./Avatar');
    const art = AVATAR_PRESETS.map((value) => {
      expect(AVATAR_LABELS[value]).toBeTruthy();
      return renderToStaticMarkup(React.createElement(Avatar, { avatar: { kind: 'preset', value } }));
    });
    expect(new Set(art).size).toBe(AVATAR_PRESETS.length);
    expect(AVATAR_LABELS['preset-9']).toBe('Cat');
    expect(AVATAR_LABELS['preset-24']).toBe('Dragon');
  });
});
