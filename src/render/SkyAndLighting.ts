import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { EnvPreset } from './presets';

/**
 * Preetham sky + sun/hemisphere lights + fog + PMREM environment generated
 * from the sky itself (so clearcoat car paint reflects the actual horizon).
 */
export class SkyAndLighting {
  readonly sun: THREE.DirectionalLight;
  readonly sunDir = new THREE.Vector3(0, 1, 0);
  private sky: Sky;
  private hemi: THREE.HemisphereLight;
  private stars: THREE.Points | null = null;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;

  constructor(
    private scene: THREE.Scene,
    private renderer: THREE.WebGLRenderer
  ) {
    this.sky = new Sky();
    this.sky.scale.setScalar(2000);
    scene.add(this.sky);

    this.sun = new THREE.DirectionalLight(0xffffff, 4);
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.hemi = new THREE.HemisphereLight(0xbcd8ff, 0x8a8377, 0.7);
    scene.add(this.hemi);

    this.pmrem = new THREE.PMREMGenerator(renderer);
  }

  apply(preset: EnvPreset): void {
    const u = this.sky.material.uniforms;
    u.turbidity.value = preset.turbidity;
    u.rayleigh.value = preset.rayleigh;
    u.mieCoefficient.value = preset.mieCoefficient;
    u.mieDirectionalG.value = preset.mieDirectionalG;

    const phi = THREE.MathUtils.degToRad(90 - preset.sunElevation);
    const theta = THREE.MathUtils.degToRad(preset.sunAzimuth);
    this.sunDir.setFromSphericalCoords(1, phi, theta);
    u.sunPosition.value.copy(this.sunDir);

    this.sun.color.setHex(preset.sunColor);
    this.sun.intensity = preset.sunIntensity;
    this.sun.position.copy(this.sunDir).multiplyScalar(180);

    this.hemi.color.setHex(preset.hemiSky);
    this.hemi.groundColor.setHex(preset.hemiGround);
    this.hemi.intensity = preset.hemiIntensity;

    this.scene.fog = new THREE.Fog(preset.fogColor, preset.fogNear, preset.fogFar);
    this.scene.environmentIntensity = preset.envIntensity;
    // postprocessing's ToneMappingEffect reads the renderer's exposure uniform.
    this.renderer.toneMappingExposure = preset.exposure;

    this.rebuildEnvironment();
    this.setStars(preset.stars);
  }

  /** Render the sky alone into a PMREM env map. Called once per preset change. */
  private rebuildEnvironment(): void {
    const skyScene = new THREE.Scene();
    const skyClone = new Sky();
    skyClone.scale.setScalar(2000);
    const cu = skyClone.material.uniforms;
    const su = this.sky.material.uniforms;
    cu.turbidity.value = su.turbidity.value;
    cu.rayleigh.value = su.rayleigh.value;
    cu.mieCoefficient.value = su.mieCoefficient.value;
    cu.mieDirectionalG.value = su.mieDirectionalG.value;
    cu.sunPosition.value.copy(su.sunPosition.value);
    skyScene.add(skyClone);

    const old = this.envRT;
    this.envRT = this.pmrem.fromScene(skyScene, 0.04);
    this.scene.environment = this.envRT.texture;
    old?.dispose();
    skyClone.material.dispose();
    skyClone.geometry.dispose();
  }

  private setStars(on: boolean): void {
    if (on && !this.stars) {
      const n = 1400;
      const pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const v = new THREE.Vector3().randomDirection();
        v.y = Math.abs(v.y) * 0.9 + 0.08; // upper hemisphere
        v.normalize().multiplyScalar(1500);
        pos.set([v.x, v.y, v.z], i * 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const m = new THREE.PointsMaterial({
        color: 0xcfd8ff, size: 2.2, sizeAttenuation: false,
        transparent: true, opacity: 0.85, fog: false, depthWrite: false
      });
      this.stars = new THREE.Points(g, m);
      this.stars.frustumCulled = false;
      this.scene.add(this.stars);
    } else if (this.stars) {
      this.stars.visible = on;
    }
  }

  dispose(): void {
    this.envRT?.dispose();
    this.pmrem.dispose();
    this.sky.material.dispose();
    this.sky.geometry.dispose();
    if (this.stars) {
      this.stars.geometry.dispose();
      (this.stars.material as THREE.Material).dispose();
    }
  }
}
