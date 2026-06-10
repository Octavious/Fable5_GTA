import * as THREE from 'three';
import type { QualityProfile } from '../core/Settings';

/** Owns the WebGLRenderer + camera; the post pipeline owns tone mapping. */
export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  onResize: ((w: number, h: number) => void) | null = null;

  constructor(canvas: HTMLCanvasElement, profile: QualityProfile) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,           // SMAA happens in post
      stencil: false,
      powerPreference: 'high-performance'
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping; // composer applies ACES
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.applyProfile(profile);

    this.camera = new THREE.PerspectiveCamera(60, 1, 0.3, 1400);
    window.addEventListener('resize', this.resize);
    this.resize();
  }

  applyProfile(profile: QualityProfile): void {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, profile.pixelRatioCap));
  }

  private resize = () => {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.onResize?.(w, h);
  };

  dispose(): void {
    window.removeEventListener('resize', this.resize);
    this.renderer.dispose();
  }
}
