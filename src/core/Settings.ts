export type Quality = 'high' | 'medium' | 'low';
export type PresetName = 'goldenHour' | 'noon' | 'dusk' | 'night';

export interface QualityProfile {
  pixelRatioCap: number;
  shadowMapSize: number;
  aoMode: 'High' | 'Medium' | 'Off';
  chromaticAberration: boolean;
  bloom: boolean;
  headlightShadow: boolean;
}

export const QUALITY_PROFILES: Record<Quality, QualityProfile> = {
  high:   { pixelRatioCap: 2,   shadowMapSize: 4096, aoMode: 'High',   chromaticAberration: true,  bloom: true, headlightShadow: true },
  medium: { pixelRatioCap: 1.5, shadowMapSize: 2048, aoMode: 'Medium', chromaticAberration: false, bloom: true, headlightShadow: false },
  low:    { pixelRatioCap: 1,   shadowMapSize: 1024, aoMode: 'Off',    chromaticAberration: false, bloom: true, headlightShadow: false }
};

const LS_KEY = 'fablecity.settings.v1';

export class Settings {
  quality: Quality = 'medium';
  preset: PresetName = 'goldenHour';
  trafficCount = 25;
  pedCount = 80;
  muted = false;

  get profile(): QualityProfile { return QUALITY_PROFILES[this.quality]; }

  static load(): Settings {
    const s = new Settings();
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) Object.assign(s, JSON.parse(raw));
    } catch { /* corrupted storage — defaults */ }
    return s;
  }

  save(): void {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({
        quality: this.quality, preset: this.preset,
        trafficCount: this.trafficCount, pedCount: this.pedCount, muted: this.muted
      }));
    } catch { /* storage unavailable */ }
  }
}
