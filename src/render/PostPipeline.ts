import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass,
  BloomEffect, ChromaticAberrationEffect, VignetteEffect,
  SMAAEffect, SMAAPreset, ToneMappingEffect, ToneMappingMode
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import type { QualityProfile } from '../core/Settings';

/**
 * RenderPass -> N8AO -> EffectPass(Bloom, CA, Vignette, ACES, SMAA).
 * One merged EffectPass keeps it a single fullscreen shader.
 */
export class PostPipeline {
  private composer: EffectComposer;
  private bloom: BloomEffect;
  private ca: ChromaticAberrationEffect | null = null;
  private aoPass: N8AOPostPass | null = null;
  private baseCAOffset = 0.0006;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    profile: QualityProfile
  ) {
    this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
    this.composer.addPass(new RenderPass(scene, camera));

    const size = renderer.getSize(new THREE.Vector2());
    if (profile.aoMode !== 'Off') {
      this.aoPass = new N8AOPostPass(scene, camera, size.x, size.y);
      this.aoPass.setQualityMode(profile.aoMode);
      this.aoPass.configuration.aoRadius = 3.5;
      this.aoPass.configuration.intensity = 3.0;
      this.aoPass.configuration.distanceFalloff = 2.5;
      this.composer.addPass(this.aoPass);
    }

    this.bloom = new BloomEffect({
      mipmapBlur: true,
      intensity: 0.65,
      luminanceThreshold: 0.85,
      luminanceSmoothing: 0.2,
      radius: 0.7
    });

    const effects: object[] = [this.bloom];
    if (profile.chromaticAberration) {
      this.ca = new ChromaticAberrationEffect({
        offset: new THREE.Vector2(this.baseCAOffset, this.baseCAOffset),
        radialModulation: true,
        modulationOffset: 0.35
      });
      effects.push(this.ca);
    }
    effects.push(new VignetteEffect({ darkness: 0.45, offset: 0.3 }));
    effects.push(new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }));
    effects.push(new SMAAEffect({ preset: SMAAPreset.HIGH }));

    this.composer.addPass(new EffectPass(camera, ...(effects as ConstructorParameters<typeof EffectPass>[1][])));
  }

  setBloomIntensity(v: number): void {
    this.bloom.intensity = v;
  }

  /** speed01: 0 cruising, 1 flat-out nitro — scales chromatic aberration. */
  setSpeedFeel(speed01: number): void {
    if (this.ca) {
      const k = this.baseCAOffset * (1 + speed01 * 6);
      this.ca.offset.set(k, k);
    }
  }

  resize(w: number, h: number): void {
    this.composer.setSize(w, h);
  }

  render(dt: number): void {
    this.composer.render(dt);
  }

  dispose(): void {
    this.composer.dispose();
  }
}
