import { describe, expect, it } from 'vitest';
import {
  DEFAULT_VIEWPORT_CONFIG,
  DEFAULT_VIEWPORT_PRESET_ID,
  VIEWPORT_PRESETS,
  VIEWPORT_SCALE_STEPS,
  getViewportPresetOrCustom
} from '../../src/shared/viewportPresets';

describe('shared viewport presets', () => {
  it('keeps all desktop and mobile presets in one ordered source of truth', () => {
    expect(VIEWPORT_PRESETS).toEqual([
      { id: '1080p', label: '1080p', width: 1920, height: 1080, category: 'desktop' },
      { id: '2k', label: '2K', width: 2560, height: 1440, category: 'desktop' },
      { id: '2_5k', label: '2.5K', width: 2560, height: 1600, category: 'desktop' },
      { id: '3k', label: '3K', width: 3072, height: 1728, category: 'desktop' },
      { id: '4k', label: '4K', width: 3840, height: 2160, category: 'desktop' },
      { id: 'iphone_se', label: 'iPhone SE', width: 375, height: 667, category: 'mobile' },
      { id: 'iphone_15', label: 'iPhone 15', width: 393, height: 852, category: 'mobile' },
      { id: 'pixel_8', label: 'Pixel 8', width: 412, height: 915, category: 'mobile' },
      { id: 'galaxy_s24', label: 'Galaxy S24', width: 360, height: 780, category: 'mobile' }
    ]);
    expect(DEFAULT_VIEWPORT_PRESET_ID).toBe('1080p');
    expect(DEFAULT_VIEWPORT_CONFIG).toEqual({
      presetId: '1080p',
      width: 1920,
      height: 1080,
      scale: 1,
      rotated: false,
      fitToWindow: true
    });
    expect(VIEWPORT_SCALE_STEPS).toEqual([1, 1.25, 0.8, 0.5]);
  });

  it('returns a custom preset projection when the active viewport is not a built-in preset', () => {
    expect(
      getViewportPresetOrCustom({
        presetId: 'custom',
        width: 1366,
        height: 768,
        scale: 0.8,
        rotated: false,
        fitToWindow: false
      })
    ).toEqual({
      id: 'custom',
      label: 'Custom',
      width: 1366,
      height: 768,
      category: 'custom'
    });
  });
});
