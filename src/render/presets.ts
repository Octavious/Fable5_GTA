import type { PresetName } from '../core/Settings';

export interface EnvPreset {
  name: PresetName;
  label: string;
  /** Sun position, degrees. Elevation < 0 = night (moon light). */
  sunElevation: number;
  sunAzimuth: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  /** Preetham sky shader params */
  turbidity: number;
  rayleigh: number;
  mieCoefficient: number;
  mieDirectionalG: number;
  exposure: number;
  fogColor: number;
  fogNear: number;
  fogFar: number;
  envIntensity: number;
  /** Emissive multiplier for building windows */
  windowEmissive: number;
  lampsOn: boolean;
  headlightsOn: boolean;
  bloomIntensity: number;
  wetRoads: boolean;
  stars: boolean;
}

export const PRESETS: Record<PresetName, EnvPreset> = {
  goldenHour: {
    name: 'goldenHour', label: 'Golden Hour',
    sunElevation: 9, sunAzimuth: 205,
    sunColor: 0xffc285, sunIntensity: 4.2,
    hemiSky: 0xcfa37e, hemiGround: 0x4a3b35, hemiIntensity: 0.55,
    turbidity: 6, rayleigh: 2.6, mieCoefficient: 0.024, mieDirectionalG: 0.85,
    exposure: 1.05,
    fogColor: 0xe5a06d, fogNear: 90, fogFar: 700,
    envIntensity: 0.9,
    windowEmissive: 0.55, lampsOn: false, headlightsOn: false,
    bloomIntensity: 0.6, wetRoads: false, stars: false
  },
  noon: {
    name: 'noon', label: 'Noon',
    sunElevation: 62, sunAzimuth: 180,
    sunColor: 0xfff2e0, sunIntensity: 4.6,
    hemiSky: 0xbcd8ff, hemiGround: 0x8a8377, hemiIntensity: 0.75,
    turbidity: 3, rayleigh: 1.2, mieCoefficient: 0.006, mieDirectionalG: 0.8,
    exposure: 0.95,
    fogColor: 0xcfe0f2, fogNear: 140, fogFar: 950,
    envIntensity: 1.0,
    windowEmissive: 0.0, lampsOn: false, headlightsOn: false,
    bloomIntensity: 0.35, wetRoads: false, stars: false
  },
  dusk: {
    name: 'dusk', label: 'Dusk',
    sunElevation: 2.2, sunAzimuth: 230,
    sunColor: 0xff7a4d, sunIntensity: 2.6,
    hemiSky: 0x7a6a96, hemiGround: 0x3a3340, hemiIntensity: 0.5,
    turbidity: 8, rayleigh: 3.2, mieCoefficient: 0.035, mieDirectionalG: 0.9,
    exposure: 1.1,
    fogColor: 0xb06a8c, fogNear: 70, fogFar: 600,
    envIntensity: 0.75,
    windowEmissive: 1.6, lampsOn: true, headlightsOn: true,
    bloomIntensity: 0.8, wetRoads: true, stars: false
  },
  night: {
    name: 'night', label: 'Night',
    sunElevation: -22, sunAzimuth: 40,
    sunColor: 0x7d96d8, sunIntensity: 0.55,
    hemiSky: 0x1c2742, hemiGround: 0x11131c, hemiIntensity: 0.5,
    turbidity: 2, rayleigh: 0.3, mieCoefficient: 0.002, mieDirectionalG: 0.7,
    exposure: 1.18,
    fogColor: 0x0d1322, fogNear: 60, fogFar: 520,
    envIntensity: 0.45,
    windowEmissive: 3.0, lampsOn: true, headlightsOn: true,
    bloomIntensity: 0.95, wetRoads: true, stars: true
  }
};
