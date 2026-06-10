import * as THREE from 'three';
import type { AICar, TrafficAI } from '../entities/TrafficAI';
import type { Particles } from '../fx/Particles';
import { wrapAngle, clamp } from '../core/math';

interface Missile {
  mesh: THREE.Mesh;
  x: number; y: number; z: number;
  heading: number;
  pitch: number;
  speed: number;
  target: AICar | null;
  life: number;
  trailTimer: number;
  active: boolean;
}

const POOL = 6;
const TURN_RATE = 2.6;     // rad/s
const MAX_SPEED = 55;

export class Missiles {
  private pool: Missile[] = [];
  onDetonate: ((x: number, y: number, z: number) => void) | null = null;

  constructor(private scene: THREE.Scene, private particles: Particles, private traffic: TrafficAI) {
    const geo = new THREE.CylinderGeometry(0.09, 0.12, 1.1, 8);
    geo.rotateX(Math.PI / 2);
    const nose = new THREE.ConeGeometry(0.12, 0.3, 8);
    nose.rotateX(Math.PI / 2);
    nose.translate(0, 0, 0.7);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xb8bcc4, roughness: 0.3, metalness: 0.8,
      emissive: 0xff7733, emissiveIntensity: 0.8
    });
    for (let i = 0; i < POOL; i++) {
      const m = new THREE.Mesh(geo, mat);
      const n = new THREE.Mesh(nose, mat);
      m.add(n);
      m.visible = false;
      scene.add(m);
      this.pool.push({
        mesh: m, x: 0, y: 0, z: 0, heading: 0, pitch: 0,
        speed: 0, target: null, life: 0, trailTimer: 0, active: false
      });
    }
  }

  get activeCount(): number {
    return this.pool.filter(m => m.active).length;
  }

  launch(x: number, y: number, z: number, heading: number, target: AICar | null): boolean {
    const m = this.pool.find(p => !p.active);
    if (!m) return false;
    m.active = true;
    m.mesh.visible = true;
    m.x = x; m.y = y; m.z = z;
    m.heading = heading;
    m.pitch = 0.06;
    m.speed = 24;
    m.target = target;
    m.life = 3.5;
    m.trailTimer = 0;
    return true;
  }

  step(dt: number): void {
    for (const m of this.pool) {
      if (!m.active) continue;
      m.life -= dt;
      m.speed = Math.min(MAX_SPEED, m.speed + 60 * dt);

      if (m.target && m.target.state === 'dead') m.target = null;
      if (m.target) {
        const t = m.target.phys;
        // lead prediction
        const dist = Math.hypot(t.x - m.x, t.z - m.z);
        const lead = clamp(dist / m.speed, 0, 0.6);
        const tx = t.x + t.vx * lead, tz = t.z + t.vz * lead;
        const desired = Math.atan2(tx - m.x, tz - m.z);
        const err = wrapAngle(desired - m.heading);
        m.heading += clamp(err, -TURN_RATE * dt, TURN_RATE * dt);
        const desiredPitch = Math.atan2(0.7 - m.y, dist);
        m.pitch += clamp(desiredPitch - m.pitch, -1.2 * dt, 1.2 * dt);
      }

      const cos = Math.cos(m.pitch);
      m.x += Math.sin(m.heading) * cos * m.speed * dt;
      m.z += Math.cos(m.heading) * cos * m.speed * dt;
      m.y += Math.sin(m.pitch) * m.speed * dt;

      m.mesh.position.set(m.x, m.y, m.z);
      m.mesh.rotation.set(-m.pitch, m.heading, 0, 'YXZ');

      m.trailTimer -= dt;
      if (m.trailTimer <= 0) {
        m.trailTimer = 0.016;
        this.particles.missileTrail(m.x - Math.sin(m.heading) * 0.7, m.y, m.z - Math.cos(m.heading) * 0.7);
      }

      // detonation checks
      let boom = m.life <= 0 || m.y <= 0.15;
      if (!boom && m.target) {
        const t = m.target.phys;
        if (Math.hypot(t.x - m.x, t.z - m.z) < 2.6 && m.y < 2.5) boom = true;
      }
      if (!boom) {
        for (const car of this.traffic.cars) {
          if (car.state === 'dead') continue;
          const dx = car.phys.x - m.x, dz = car.phys.z - m.z;
          if (dx * dx + dz * dz < 2.2 * 2.2 && m.y < 2.2) { boom = true; break; }
        }
      }
      if (boom) {
        m.active = false;
        m.mesh.visible = false;
        this.onDetonate?.(m.x, Math.max(0.4, m.y), m.z);
      }
    }
  }

  dispose(): void {
    for (const m of this.pool) {
      this.scene.remove(m.mesh);
    }
    this.pool[0]?.mesh.geometry.dispose();
    ((this.pool[0]?.mesh as THREE.Mesh)?.material as THREE.Material)?.dispose();
  }
}
