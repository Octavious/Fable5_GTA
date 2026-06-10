import * as THREE from 'three';

/**
 * Keeps the one shadow-casting directional light's ortho frustum centered on
 * the player, snapped to shadow-texel multiples so edges don't crawl.
 */
export class ShadowRig {
  private frustumSize = 95;

  constructor(private sun: THREE.DirectionalLight, mapSize: number) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(mapSize, mapSize);
    const c = sun.shadow.camera;
    c.left = -this.frustumSize; c.right = this.frustumSize;
    c.top = this.frustumSize; c.bottom = -this.frustumSize;
    c.near = 10; c.far = 420;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
  }

  update(focusX: number, focusZ: number, sunDir: THREE.Vector3): void {
    // Snap the focus point to texel-sized world steps (valid because the sun
    // direction is fixed per preset, so light-space axes are constant).
    const texel = (this.frustumSize * 2) / this.sun.shadow.mapSize.x;
    const sx = Math.round(focusX / texel) * texel;
    const sz = Math.round(focusZ / texel) * texel;
    this.sun.target.position.set(sx, 0, sz);
    this.sun.position.set(sx + sunDir.x * 180, sunDir.y * 180, sz + sunDir.z * 180);
    this.sun.target.updateMatrixWorld();
  }
}
