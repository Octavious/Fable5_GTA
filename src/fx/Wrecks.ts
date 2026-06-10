import * as THREE from 'three';
import type { Knockable } from '../world/Props';
import { hideInstance } from '../world/Props';

interface Falling {
  mesh: THREE.Mesh;
  vx: number; vz: number;
  angVel: number;
  axis: THREE.Vector3;
  rot: number;
  timer: number;
  active: boolean;
}

const POOL = 14;

/**
 * Knock-down visuals: when a prop is mowed down its instanced slot vanishes
 * and a pooled stand-in box topples over, then fades out.
 */
export class Wrecks {
  private pool: Falling[] = [];
  private scorchTex: THREE.Texture;
  private scorches: THREE.Mesh[] = [];
  private scorchCursor = 0;

  constructor(private scene: THREE.Scene) {
    for (let i = 0; i < POOL; i++) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.22, 1, 0.22),
        new THREE.MeshStandardMaterial({ color: 0x2c2f33, roughness: 0.6, metalness: 0.5 })
      );
      mesh.visible = false;
      mesh.castShadow = true;
      scene.add(mesh);
      this.pool.push({
        mesh, vx: 0, vz: 0, angVel: 0, axis: new THREE.Vector3(1, 0, 0), rot: 0, timer: 0, active: false
      });
    }

    // scorch decals under exploded cars
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
    g.addColorStop(0, 'rgba(8,8,8,0.85)');
    g.addColorStop(0.7, 'rgba(12,12,12,0.5)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    this.scorchTex = new THREE.CanvasTexture(c);
    this.scorchTex.colorSpace = THREE.SRGBColorSpace;
    const geo = new THREE.PlaneGeometry(7, 7).rotateX(-Math.PI / 2);
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        map: this.scorchTex, transparent: true, depthWrite: false, opacity: 0.9
      }));
      m.position.y = -10;
      m.renderOrder = 1;
      scene.add(m);
      this.scorches.push(m);
    }
  }

  knockProp(k: Knockable, vx: number, vz: number): void {
    if (!k.alive) return;
    k.alive = false;
    for (const ref of k.refs) hideInstance(ref.mesh, ref.index);

    const f = this.pool.find(p => !p.active) ?? this.pool[0];
    f.active = true;
    f.mesh.visible = true;
    f.mesh.scale.set(1, k.height, 1);
    (f.mesh.material as THREE.MeshStandardMaterial).color.setHex(k.color);
    (f.mesh.material as THREE.MeshStandardMaterial).opacity = 1;
    (f.mesh.material as THREE.MeshStandardMaterial).transparent = false;
    f.mesh.position.set(k.x, k.height / 2, k.z);
    f.mesh.quaternion.identity();
    const sp = Math.hypot(vx, vz) || 1;
    f.vx = vx * 0.55; f.vz = vz * 0.55;
    // topple axis perpendicular to the hit direction
    f.axis.set(vz / sp, 0, -vx / sp).normalize();
    f.angVel = 3.2;
    f.rot = 0;
    f.timer = 4;
  }

  scorch(x: number, z: number): void {
    const m = this.scorches[this.scorchCursor];
    this.scorchCursor = (this.scorchCursor + 1) % this.scorches.length;
    m.position.set(x, 0.05, z);
    m.rotation.y = Math.random() * Math.PI;
  }

  update(dt: number): void {
    for (const f of this.pool) {
      if (!f.active) continue;
      f.timer -= dt;
      if (f.timer <= 0) {
        f.active = false;
        f.mesh.visible = false;
        continue;
      }
      // slide + topple to ~90°
      f.mesh.position.x += f.vx * dt;
      f.mesh.position.z += f.vz * dt;
      f.vx *= 1 - Math.min(1, 3 * dt);
      f.vz *= 1 - Math.min(1, 3 * dt);
      if (f.rot < Math.PI / 2) {
        const d = Math.min(f.angVel * dt, Math.PI / 2 - f.rot);
        f.rot += d;
        f.mesh.rotateOnWorldAxis(f.axis, d);
        const h = f.mesh.scale.y;
        f.mesh.position.y = Math.cos(f.rot) * h / 2 + Math.sin(f.rot) * 0.15;
      }
      if (f.timer < 1) {
        const mat = f.mesh.material as THREE.MeshStandardMaterial;
        mat.transparent = true;
        mat.opacity = f.timer;
      }
    }
  }

  dispose(): void {
    for (const f of this.pool) {
      this.scene.remove(f.mesh);
      f.mesh.geometry.dispose();
      (f.mesh.material as THREE.Material).dispose();
    }
    for (const m of this.scorches) {
      this.scene.remove(m);
      (m.material as THREE.Material).dispose();
    }
    this.scorches[0]?.geometry.dispose();
    this.scorchTex.dispose();
  }
}
