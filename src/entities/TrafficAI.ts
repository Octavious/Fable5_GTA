import * as THREE from 'three';
import { CarPhysics } from './CarPhysics';
import { CAR_SPECS, AI_KINDS, buildCar, CarVisual, randomCarColor } from './CarFactory';
import { Grid, DIR_DC, DIR_DR, oppositeDir, dirAxis, TILE_SIZE } from '../world/MapFormat';
import { LANE_OFFSET, ROAD_HALF_WIDTH } from '../world/RoadMesh';
import { TrafficLights } from '../world/TrafficLights';
import { clamp, wrapAngle, mulberry32, pick, saturate } from '../core/math';

export type AIState = 'drive' | 'flee' | 'dead';

export interface AICar {
  phys: CarPhysics;
  visual: CarVisual;
  radius: number;
  hp: number;
  state: AIState;
  baseColor: number;
  // navigation
  cell: { c: number; r: number };
  dir: number;                  // 0..3 travel direction
  target: { x: number; z: number };
  cruise: number;
  fleeTimer: number;
  // death animation
  deadTimer: number;
  vy: number;
  y: number;
  spinVel: number;
  // damage FX bookkeeping (used by Damage system)
  fxTimer: number;
}

let aiSeed = 1;

export class TrafficAI {
  cars: AICar[] = [];

  constructor(
    private grid: Grid,
    private lights: TrafficLights,
    private scene: THREE.Scene,
    private targetCount: number
  ) {}

  /** Waypoint for entering `cell` while travelling `dir` (right-lane offset). */
  private laneTarget(c: number, r: number, dir: number): { x: number; z: number } {
    const { x, z } = this.grid.center(c, r);
    // right of travel: dir 0(N,-z) -> right = -x?  forward=(dx,dz); right=(-dz,dx)... use (fz,-fx) consistent with CarPhysics
    const fx = DIR_DC[dir], fz = DIR_DR[dir];
    const rx = fz, rz = -fx;
    return { x: x - rx * LANE_OFFSET, z: z - rz * LANE_OFFSET };
  }

  private pickDir(c: number, r: number, fromDir: number, rng: () => number): number {
    const options: number[] = [];
    const weights: number[] = [];
    for (let d = 0; d < 4; d++) {
      if (d === oppositeDir(fromDir)) continue;
      if (this.grid.isRoad(c + DIR_DC[d], r + DIR_DR[d])) {
        options.push(d);
        weights.push(d === fromDir ? 0.55 : 0.225);
      }
    }
    if (!options.length) return oppositeDir(fromDir); // dead end: U-turn
    let total = 0;
    for (const w of weights) total += w;
    let roll = rng() * total;
    for (let i = 0; i < options.length; i++) {
      roll -= weights[i];
      if (roll <= 0) return options[i];
    }
    return options[options.length - 1];
  }

  spawnCar(playerX: number, playerZ: number, minDist = 60, maxDist = 170): boolean {
    const cells = this.grid.map.roadCells;
    const rng = mulberry32(aiSeed++ * 7919 + 13);
    for (let attempt = 0; attempt < 24; attempt++) {
      const cell = pick(rng, cells);
      const { x, z } = this.grid.center(cell.c, cell.r);
      const d = Math.hypot(x - playerX, z - playerZ);
      if (d < minDist || d > maxDist) continue;
      if (this.cars.some(c => Math.hypot(c.phys.x - x, c.phys.z - z) < 14)) continue;
      const dirs = [0, 1, 2, 3].filter(dd => this.grid.isRoad(cell.c + DIR_DC[dd], cell.r + DIR_DR[dd]));
      if (!dirs.length) continue;
      const dir = pick(rng, dirs);

      const kind = pick(rng, AI_KINDS);
      const spec = CAR_SPECS[kind];
      const color = randomCarColor(aiSeed * 31, spec);
      const visual = buildCar(spec, color);
      this.scene.add(visual.group);
      const phys = new CarPhysics(spec);
      const start = this.laneTarget(cell.c, cell.r, dir);
      phys.place(start.x, start.z, Math.atan2(DIR_DC[dir], DIR_DR[dir]));

      const nc = cell.c + DIR_DC[dir], nr = cell.r + DIR_DR[dir];
      this.cars.push({
        phys, visual, radius: 1.45, hp: 70, state: 'drive', baseColor: color,
        cell: { c: nc, r: nr }, dir,
        target: this.laneTarget(nc, nr, dir),
        cruise: 8.5 + rng() * 4 + (kind === 'sports' ? 4 : 0),
        fleeTimer: 0, deadTimer: 0, vy: 0, y: 0, spinVel: 0, fxTimer: 0
      });
      return true;
    }
    return false;
  }

  /** Called when shot/explosion happens near cars. */
  panic(x: number, z: number, radius: number): void {
    for (const car of this.cars) {
      if (car.state === 'dead') continue;
      if (Math.hypot(car.phys.x - x, car.phys.z - z) < radius) {
        car.state = 'flee';
        car.fleeTimer = 8;
      }
    }
  }

  step(dt: number, playerX: number, playerZ: number, playerPhys: CarPhysics): void {
    const rng = Math.random;

    for (const car of this.cars) {
      if (car.state === 'dead') {
        // ballistic tumble, then rest as wreck
        car.deadTimer += dt;
        car.vy -= 22 * dt;
        car.y = Math.max(0, car.y + car.vy * dt);
        if (car.y === 0) car.spinVel *= 0.8;
        car.phys.x += car.phys.vx * dt;
        car.phys.z += car.phys.vz * dt;
        car.phys.vx *= 1 - Math.min(1, 2.5 * dt);
        car.phys.vz *= 1 - Math.min(1, 2.5 * dt);
        car.phys.heading += car.spinVel * dt;
        const g = car.visual.group;
        g.position.set(car.phys.x, car.y + (car.deadTimer > 7 ? -(car.deadTimer - 7) * 0.35 : 0), car.phys.z);
        g.rotation.y = car.phys.heading;
        continue;
      }

      const p = car.phys;

      // --- waypoint advance ---
      const toT = Math.hypot(car.target.x - p.x, car.target.z - p.z);
      if (toT < 3.4) {
        const nd = this.pickDir(car.cell.c, car.cell.r, car.dir, rng);
        car.dir = nd;
        car.cell = { c: car.cell.c + DIR_DC[nd], r: car.cell.r + DIR_DR[nd] };
        car.target = this.laneTarget(car.cell.c, car.cell.r, nd);
      }

      // --- steering (pure pursuit) ---
      const desired = Math.atan2(car.target.x - p.x, car.target.z - p.z);
      const err = wrapAngle(desired - p.heading);
      const steer = clamp(err * 2.2, -1, 1);

      // --- speed decision ---
      let targetSpeed = car.state === 'flee' ? car.cruise * 1.9 : car.cruise;
      const nextIsIx = this.lights.indexAt(car.cell.c, car.cell.r);
      if (nextIsIx >= 0) {
        targetSpeed = Math.min(targetSpeed, 7);
        if (car.state !== 'flee') {
          const st = this.lights.stateFor(nextIsIx, dirAxis(car.dir));
          if (st !== 'green') {
            const ixc = this.grid.center(car.cell.c, car.cell.r);
            const distToIx = Math.hypot(ixc.x - p.x, ixc.z - p.z);
            const stopAt = ROAD_HALF_WIDTH + 4.5;
            if (distToIx > stopAt - 1.5) {
              // can we stop comfortably? (yellow close to the line -> run it)
              const brakingDist = (p.vF * p.vF) / (2 * 16) + 2;
              if (st === 'red' || distToIx - stopAt > brakingDist * 0.4) {
                if (distToIx < stopAt + brakingDist) {
                  targetSpeed = distToIx < stopAt + 1.5 ? 0 : Math.min(targetSpeed, (distToIx - stopAt) * 0.8);
                }
              }
            }
          }
        }
      }

      // --- lead vehicle check ---
      const probe = 4.5 + p.vF * 0.9;
      const px = p.x + p.fwdX * probe, pz = p.z + p.fwdZ * probe;
      let leadSpeed = Infinity;
      for (const other of this.cars) {
        if (other === car || other.deadTimer > 7) continue;
        const d = Math.hypot(other.phys.x - px, other.phys.z - pz);
        if (d < 4.2) leadSpeed = Math.min(leadSpeed, Math.max(0, other.phys.vF));
      }
      {
        const d = Math.hypot(playerPhys.x - px, playerPhys.z - pz);
        if (d < 4.2) leadSpeed = Math.min(leadSpeed, Math.max(0, playerPhys.vF * (playerPhys.fwdX * p.fwdX + playerPhys.fwdZ * p.fwdZ)));
      }
      if (leadSpeed !== Infinity) {
        // also hard-stop if something is REALLY close ahead
        const nearX = p.x + p.fwdX * 3.2, nearZ = p.z + p.fwdZ * 3.2;
        let emergency = false;
        for (const other of this.cars) {
          if (other === car || other.deadTimer > 7) continue;
          if (Math.hypot(other.phys.x - nearX, other.phys.z - nearZ) < 3.0) { emergency = true; break; }
        }
        if (!emergency && Math.hypot(playerPhys.x - nearX, playerPhys.z - nearZ) < 3.0) emergency = true;
        targetSpeed = emergency ? 0 : Math.min(targetSpeed, leadSpeed);
      }

      // --- inputs ---
      const throttle = p.vF < targetSpeed - 0.4 ? 1 : 0;
      const brake = p.vF > targetSpeed + 0.6 ? saturate((p.vF - targetSpeed) / 4) : 0;
      p.offroad = false;
      p.step({ throttle, brake, steer, handbrake: false, nitro: false }, dt);

      if (car.state === 'flee') {
        car.fleeTimer -= dt;
        if (car.fleeTimer <= 0) car.state = 'drive';
      }

      // --- visuals ---
      const g = car.visual.group;
      g.position.set(p.x, 0, p.z);
      g.rotation.set(0, p.heading, 0);
      const spin = (p.vF / car.visual.wheelRadius) * dt;
      car.visual.wheels.forEach((w, i) => {
        w.rotation.x += spin;
        if (i < 2) w.rotation.y = p.steerVisual * 0.9;
      });
    }
  }

  /** Spawn/despawn ring management; call ~1x per second. */
  manageDensity(playerX: number, playerZ: number): void {
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const car = this.cars[i];
      const d = Math.hypot(car.phys.x - playerX, car.phys.z - playerZ);
      const expired = car.state === 'dead' && car.deadTimer > 9;
      if (d > 230 || expired) this.removeCar(i);
    }
    const alive = this.cars.filter(c => c.state !== 'dead').length;
    const cap = Math.min(this.targetCount, Math.floor(this.grid.map.roadCells.length / 2.5));
    if (alive < cap) {
      const want = Math.min(3, cap - alive);
      for (let i = 0; i < want; i++) this.spawnCar(playerX, playerZ);
    }
  }

  removeCar(i: number): void {
    const car = this.cars[i];
    this.scene.remove(car.visual.group);
    car.visual.dispose();
    this.cars.splice(i, 1);
  }

  setHeadlights(on: boolean): void {
    for (const car of this.cars) {
      car.visual.headlightMat.emissiveIntensity = on ? 5 : 0.15;
      car.visual.taillightMat.emissiveIntensity = on ? 2.5 : 0.25;
    }
  }

  dispose(): void {
    for (let i = this.cars.length - 1; i >= 0; i--) this.removeCar(i);
  }
}
