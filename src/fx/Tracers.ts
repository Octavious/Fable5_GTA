import * as THREE from 'three';

const MAX = 32;
const LIFE = 0.07;

/** Pooled additive streaks for MG fire — one InstancedMesh, zero allocs. */
export class Tracers {
  private mesh: THREE.InstancedMesh;
  private ages = new Float32Array(MAX).fill(10);
  private cursor = 0;
  private dummy = new THREE.Object3D();

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BoxGeometry(0.05, 0.05, 1);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffd070, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    for (let i = 0; i < MAX; i++) this.hide(i);
    scene.add(this.mesh);
  }

  private hide(i: number): void {
    this.dummy.position.set(0, -100, 0);
    this.dummy.scale.setScalar(0.001);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(i, this.dummy.matrix);
  }

  fire(from: THREE.Vector3, to: THREE.Vector3): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % MAX;
    this.ages[i] = 0;
    const d = this.dummy;
    d.position.copy(from).add(to).multiplyScalar(0.5);
    d.lookAt(to);
    d.scale.set(1, 1, from.distanceTo(to));
    d.updateMatrix();
    this.mesh.setMatrixAt(i, d.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  update(dt: number): void {
    let dirty = false;
    for (let i = 0; i < MAX; i++) {
      if (this.ages[i] > LIFE) continue;
      this.ages[i] += dt;
      if (this.ages[i] > LIFE) {
        this.hide(i);
        dirty = true;
      }
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
