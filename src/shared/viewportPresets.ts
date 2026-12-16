export const VIEWPORT_PRESETS = [
  { id: '1080p', label: '1080p', width: 1920, height: 1080, category: 'desktop' },
  { id: '2k', label: '2K', width: 2560, height: 1440, category: 'desktop' },
  { id: '2_5k', label: '2.5K', width: 2560, height: 1600, category: 'desktop' },
  { id: '3k', label: '3K', width: 3072, height: 1728, category: 'desktop' },
  { id: '4k', label: '4K', width: 3840, height: 2160, category: 'desktop' },
  { id: 'iphone_se', label: 'iPhone SE', width: 375, height: 667, category: 'mobile' },
  { id: 'iphone_15', label: 'iPhone 15', width: 393, height: 852, category: 'mobile' },
  { id: 'pixel_8', label: 'Pixel 8', width: 412, height: 915, category: 'mobile' },
  { id: 'galaxy_s24', label: 'Galaxy S24', width: 360, height: 780, category: 'mobile' }
] as const;

export type BuiltInViewportPreset = (typeof VIEWPORT_PRESETS)[number];
export type BuiltInViewportPresetId = BuiltInViewportPreset['id'];
export type ViewportPresetId = BuiltInViewportPresetId | 'custom';
export type ViewportPresetCategory = BuiltInViewportPreset['category'] | 'custom';

export interface ViewportPreset {
  id: ViewportPresetId;
  label: string;
  width: number;
  height: number;
  category: ViewportPresetCategory;
}

export interface SharedViewportConfig {
  presetId: ViewportPresetId;
  width: number;
  height: number;
  scale: number;
  rotated: boolean;
  fitToWindow: boolean;
}

export const DEFAULT_VIEWPORT_PRESET_ID: BuiltInViewportPresetId = '1080p';

export const DEFAULT_VIEWPORT_CONFIG: SharedViewportConfig = {
  presetId: DEFAULT_VIEWPORT_PRESET_ID,
  width: 1920,
  height: 1080,
  scale: 1,
  rotated: false,
  fitToWindow: true
};

export const VIEWPORT_SCALE_STEPS = [1, 1.25, 0.8, 0.5] as const;

export function getViewportPresetById(id: ViewportPresetId): BuiltInViewportPreset | null {
  return VIEWPORT_PRESETS.find((preset) => preset.id === id) ?? null;
}

export function getViewportPresetOrCustom(viewport: SharedViewportConfig): ViewportPreset {
  const preset = getViewportPresetById(viewport.presetId);
  return preset
    ? { ...preset }
    : {
        id: 'custom',
        label: 'Custom',
        width: viewport.width,
        height: viewport.height,
        category: 'custom'
      };
}
