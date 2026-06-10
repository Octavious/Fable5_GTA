import * as THREE from 'three';
import type { PlayerController } from '../entities/PlayerController';
import type { TrafficAI, AICar } from '../entities/TrafficAI';
import type { Pedestrians } from '../entities/Pedestrians';
import type { Damage } from './Damage';
import type { Particles } from '../fx/Particles';
import type { Tracers } from '../fx/Tracers';
import type { Missiles } from './Missiles';
import { raySphere } from '../entities/Collisions';
import { wrapAngle, saturate } from '../core/math';

const MG_INTERVAL = 1 / 12;
const MG_RANGE = 95;
const MG_DAMAGE = 4;
const TUBES = 2;
const RELOAD = 4;

export interface WeaponsDeps {
  player: PlayerController;
  traffic: TrafficAI;
  peds: Pedestrians;
  damage: Damage;
  particles: Particles;
  tracers: Tracers;
  missiles: Missiles;
  onShot(): void;             // audio hook
  onMissileLaunch(): void;
}

const _from = new THREE.Vector3();
const _to = new THREE.Vector3();

export class Weapons {
  heat = 0;                    // 0..1, overheats at 1
  private overheated = false;
  private mgTimer = 0;
  private muzzleSide = 1;
  private tubeTimers = [0, 0]; // 0 = ready
  locked: AICar | null = null;

  constructor(private deps: WeaponsDeps) {}

  get tubesReady(): number {
    return this.tubeTimers.filter(t => t <= 0).length;
  }
  get tubeProgress(): number[] {
    return this.tubeTimers.map(t => 1 - saturate(t / RELOAD));
  }

  step(dt: number, fireMG: boolean, fireMissile: boolean): void {
    const player = this.deps.player;
    this.mgTimer -= dt;
    for (let i = 0; i < TUBES; i++) this.tubeTimers[i] = Math.max(0, this.tubeTimers[i] - dt);

    // cooling
    this.heat = Math.max(0, this.heat - dt * 0.3);
    if (this.overheated && this.heat < 0.45) this.overheated = false;

    // --- target lock (25° cone, 120 m) ---
    this.locked = null;
    if (!player.wrecked) {
      const p = player.phys;
      let best = Infinity;
      for (const car of this.deps.traffic.cars) {
        if (car.state === 'dead') continue;
        const dx = car.phys.x - p.x, dz = car.phys.z - p.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 120 || dist < 3) continue;
        const ang = Math.abs(wrapAngle(Math.atan2(dx, dz) - p.heading));
        if (ang > 0.44) continue; // ~25°
        const cost = dist + ang * 60;
        if (cost < best) { best = cost; this.locked = car; }
      }
    }

    if (player.wrecked) return;

    if (fireMG && this.mgTimer <= 0 && !this.overheated) {
      this.mgTimer = MG_INTERVAL;
      this.fireMG();
    }
    if (fireMissile && this.tubesReady > 0 && this.deps.missiles.activeCount < TUBES) {
      const i = this.tubeTimers.findIndex(t => t <= 0);
      this.tubeTimers[i] = RELOAD;
      const p = player.phys;
      this.deps.missiles.launch(
        p.x + p.fwdX * 1.2, 1.0, p.z + p.fwdZ * 1.2, p.heading, this.locked
      );
      this.deps.onMissileLaunch();
    }
  }

  private fireMG(): void {
    const player = this.deps.player;
    const p = player.phys;
    this.heat += 0.055;
    if (this.heat >= 1) { this.heat = 1; this.overheated = true; }

    this.muzzleSide = -this.muzzleSide;
    const rx = p.fwdZ, rz = -p.fwdX;
    const mx = p.x + p.fwdX * (p.spec.len / 2 - 0.3) + rx * 0.55 * this.muzzleSide;
    const mz = p.z + p.fwdZ * (p.spec.len / 2 - 0.3) + rz * 0.55 * this.muzzleSide;
    const my = 0.95;

    // direction: aim assist bends to locked target if close to boresight
    let dirH = p.heading;
    if (this.locked) {
      const t = this.locked.phys;
      const toT = Math.atan2(t.x - mx, t.z - mz);
      if (Math.abs(wrapAngle(toT - p.heading)) < 0.12) dirH = toT;
    }
    // heat spread
    dirH += (Math.random() - 0.5) * (0.012 + this.heat * 0.05);
    const dx = Math.sin(dirH), dz = Math.cos(dirH);

    // hitscan vs car spheres
    let bestT = MG_RANGE;
    let hitCar: AICar | null = null;
    for (const car of this.deps.traffic.cars) {
      if (car.state === 'dead') continue;
      const t = raySphere(mx, my, mz, dx, 0, dz, car.phys.x, 0.8, car.phys.z, 1.7);
      if (t >= 0 && t < bestT) { bestT = t; hitCar = car; }
    }

    const hx = mx + dx * bestT, hz = mz + dz * bestT;
    _from.set(mx, my, mz);
    _to.set(hx, my + (hitCar ? 0 : 0.15), hz);
    this.deps.tracers.fire(_from, _to);
    this.deps.particles.muzzleFlash(mx, my, mz, dx, dz);
    this.deps.onShot();
    this.deps.peds.alert(p.x, p.z, 26);

    if (hitCar) {
      this.deps.particles.bulletSparks(hx, my, hz);
      this.deps.damage.damageAICar(hitCar, MG_DAMAGE, p.x, p.z, 0.4);
    }
  }
}
