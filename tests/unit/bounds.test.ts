import { describe, expect, it } from 'vitest';
import { normalizeBounds } from '../../src/main/browser/bounds';

describe('normalizeBounds', () => {
  it('rounds bounds and prevents negative origins or empty sizes', () => {
    expect(normalizeBounds({ x: -2.4, y: 10.6, width: 0, height: 44.4 })).toEqual({
      x: 0,
      y: 11,
      width: 1,
      height: 44
    });
  });
});
