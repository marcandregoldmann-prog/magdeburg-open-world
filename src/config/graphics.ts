export type QualityPresetId = 'sharp2k' | 'balanced' | 'performance';

export interface QualityPreset {
  id: QualityPresetId;
  label: string;
  description: string;
  maxWidth: number;
  maxHeight: number;
  shadowMapSize: number;
  chunkRadius: number;
  multisampling: number;
  bloom: boolean;
  maxAnisotropy: number;
  propDensity: number;
}

export const QUALITY_PRESETS: Record<QualityPresetId, QualityPreset> = {
  sharp2k: {
    id: 'sharp2k',
    label: 'Sharp 2K',
    description: '~1440p Zielauflösung, volle Schatten & Bloom',
    maxWidth: 2560,
    maxHeight: 1440,
    shadowMapSize: 2048,
    chunkRadius: 3,
    multisampling: 4,
    bloom: true,
    maxAnisotropy: 8,
    propDensity: 1.0,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    description: '~1080p–1200p Mobile-60-FPS-Fokus',
    maxWidth: 1920,
    maxHeight: 1200,
    shadowMapSize: 1536,
    chunkRadius: 3,
    multisampling: 4,
    bloom: true,
    maxAnisotropy: 4,
    propDensity: 0.75,
  },
  performance: {
    id: 'performance',
    label: 'Performance',
    description: '720p–800p Energiespar-Modus',
    maxWidth: 1280,
    maxHeight: 800,
    shadowMapSize: 1024,
    chunkRadius: 2,
    multisampling: 0,
    bloom: false,
    maxAnisotropy: 2,
    propDensity: 0.45,
  },
};

/**
 * Picks a sensible default preset without exceeding ~2K mobile render budget.
 */
export function getDefaultQualityPresetId(): QualityPresetId {
  if (typeof window === 'undefined') return 'balanced';
  const isTouch = window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  return isTouch ? 'balanced' : 'sharp2k';
}

/**
 * Dynamically caps devicePixelRatio so the WebGL backbuffer stays crisp
 * without ever bloating to expensive 4K resolution on high-DPR mobile screens.
 */
export function computeCappedPixelRatio(
  preset: QualityPreset,
  viewportWidth: number,
  viewportHeight: number
): number {
  const safeW = Math.max(1, viewportWidth);
  const safeH = Math.max(1, viewportHeight);
  const nativeDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

  const maxScaleW = preset.maxWidth / safeW;
  const maxScaleH = preset.maxHeight / safeH;
  const maxAreaScale = Math.sqrt((preset.maxWidth * preset.maxHeight) / (safeW * safeH));
  const targetMaxDpr = Math.min(maxScaleW, maxScaleH, maxAreaScale);

  return Math.max(0.75, Math.min(nativeDpr, targetMaxDpr, 2.5));
}
