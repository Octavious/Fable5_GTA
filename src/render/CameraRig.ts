import * as THREE from 'three';
import type { CarPhysics } from '../entities/CarPhysics';
import { saturate, dampAngle } from '../core/math';

export type CamMode = 'chase' | 'far' | 'hood' | 'top' | 'cinematic';
const MODES: CamMode[] = ['chase', 'far', 'hood', 'top', 'cinematic'];

export class CameraRig {
  mode: CamMode = 'chase';
  private yaw = 0;
  private trauma = 0;
  private cineAngle = 0;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private baseFov = 60;

  constructor(private camera: THREE.PerspectiveCamera) {}

  cycle(): CamMode {
    this.mode = MODES[(MODES.indexOf(this.mode) + 1) % MODES.length];
    return this.mode;
  }

  shake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  snapBehind(p: CarPhysics): void {
    this.yaw = p.heading;
    this.update(0.1, p, false);
  }

  update(dt: number, p: CarPhysics, nitro: boolean): void {
    const speed01 = saturate(p.speed / 40);
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const shakeAmp = this.trauma * this.trauma;

    let targetFov = this.baseFov;

    switch (this.mode) {
      case 'chase':
      case 'far': {
        const dist = this.mode === 'chase' ? 8.2 : 14;
        const height = this.mode === 'chase' ? 3.4 : 6;
        this.yaw = dampAngle(this.yaw, p.heading, 4.2, dt);
        const bx = -Math.sin(this.yaw), bz = -Math.cos(this.yaw);
        this.pos.set(p.x + bx * dist, height, p.z + bz * dist);
        this.look.set(p.x + p.fwdX * 7, 1.1, p.z + p.fwdZ * 7);
        targetFov = this.baseFov + speed01 * 13 + (nitro ? 6 : 0);
        break;
      }
      case 'hood': {
        this.pos.set(p.x + p.fwdX * 1.1, 1.25, p.z + p.fwdZ * 1.1);
        this.look.set(p.x + p.fwdX * 30, 0.9, p.z + p.fwdZ * 30);
        targetFov = this.baseFov + speed01 * 18 + (nitro ? 8 : 0);
        break;
      }
      case 'top': {
        this.pos.set(p.x, 56, p.z + 12);
        this.look.set(p.x, 0, p.z);
        targetFov = 55;
        break;
      }
      case 'cinematic': {
        this.cineAngle += dt * 0.22;
        const r = 13 + Math.sin(this.cineAngle * 0.6) * 4;
        this.pos.set(
          p.x + Math.cos(this.cineAngle) * r,
          3.2 + Math.sin(this.cineAngle * 0.42) * 2.2,
          p.z + Math.sin(this.cineAngle) * r
        );
        this.look.set(p.x, 1, p.z);
        targetFov = 50;
        break;
      }
    }

    // smooth position except hard-locked hood cam
    if (this.mode === 'hood') {
      this.camera.position.copy(this.pos);
    } else {
      const k = 1 - Math.exp(-(this.mode === 'cinematic' ? 2.5 : 9) * dt);
      this.camera.position.lerp(this.pos, k);
      if (this.camera.position.y < 0.6) this.camera.position.y = 0.6;
    }

    if (shakeAmp > 0.001) {
      const t = performance.now() * 0.04;
      this.camera.position.x += Math.sin(t * 1.3) * shakeAmp * 0.35;
      this.camera.position.y += Math.cos(t * 1.7) * shakeAmp * 0.3;
      this.camera.position.z += Math.sin(t * 1.1 + 2) * shakeAmp * 0.35;
    }

    this.camera.lookAt(this.look);
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 5);
    this.camera.updateProjectionMatrix();
  }
}
