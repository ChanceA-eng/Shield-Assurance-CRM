import { describe, expect, it } from 'vitest';
import { emailImageCrop } from './email-image-crop';

describe('email image crop', () => {
  it('preserves the original image by default', () => {
    expect(emailImageCrop(1600, 900, 1600 / 900, 1, 50, 50)).toEqual({ left: 0, top: 0, width: 1600, height: 900 });
  });
  it('crops and positions the same source rectangle at different zoom levels', () => {
    expect(emailImageCrop(1200, 800, 1, 2, 100, 0)).toEqual({ left: 800, top: 0, width: 400, height: 400 });
    expect(emailImageCrop(1200, 800, 1, 1, 50, 50)).toEqual({ left: 200, top: 0, width: 800, height: 800 });
  });
});
