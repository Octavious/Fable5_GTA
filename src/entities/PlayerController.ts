import * as THREE from 'three';
import { CarPhysics, CarInput } from './CarPhysics';
import { CAR_SPECS, buildCar, CarVisual } from './CarFactory';
import { StaticIndex, circleVsAABB, circleVsCircle } from './Collisions';
import type { Actions } from '../core/Input';
import type { Grid } from '../world/MapFormat';
import type { Knockable, AABB, CircleCollider } from '../world/Props';
import { saturate } from '../core/math';

export interface PlayerEvents {
  onImpact(severity: number, x: number, z: number, nx: number, nz: number): void;
  onKnockProp(k: Knockable, vx: number, vz: number): void;
  onWrecked(): void;
}

const PLAYER_RADIUS = 1.45;

export class PlayerController {
  readonly phys: CarPhysics;
  readonly visual: CarVisual;
  readonly radius = PLAYER_RADIUS;
  hp = 100;
  wrecked = false;
  headlights: THREE.SpotLight[] = [];
  private wheelSpin = 0;
  private queryBuf = { boxes: [] as AABB[], circles: [] as CircleCollider[], knock: [] as Knockable[] };

  constructor(
    private grid: Grid,
    private statics: StaticIndex,
    private events: PlayerEvents,
    scene: THREE.Scene
  ) {
    this.phys = new CarPhysics(CAR_SPECS.sports);
    this.visual = buildCar(CAR_SPECS.sports, 0xc4262e);
    scene.add(this.visual.group);

    // headlight spots (intensity toggled by preset)
    for (const sgn of [-1, 1]) {
      const sl = new THREE.SpotLight(0xfff3d0, 0, 60, 0.42, 0.45, 1.2);
      sl.position.set(sgn * 0.7, 0.8, this.phys.spec.len / 2);
      const target = new THREE.Object3D();
      target.position.set(sgn * 0.9, 0.1, 22);
      this.visual.group.add(sl, target);
      sl.target = target;
      this.headlights.push(sl);
    }
    this.spawn();
  }

  spawn(): void {
    const { spawn } = this.grid.map;
    const { x, z } = this.grid.center(spawn.c, spawn.r);
    // face along the road if possible
    let heading = 0;
    if (this.grid.isRoad(spawn.c + 1, spawn.r)) heading = Math.PI / 2;
    else if (this.grid.isRoad(spawn.c, spawn.r + 1)) heading = 0;
    else if (this.grid.isRoad(spawn.c, spawn.r - 1)) heading = Math.PI;
    else if (this.grid.isRoad(spawn.c - 1, spawn.r)) heading = -Math.PI / 2;
    this.phys.place(x, z, heading);
    this.hp = 100;
    this.wrecked = false;
    this.phys.nitroMeter = 1;
    this.visual.group.visible = true;
  }

  setHeadlights(on: boolean, castShadow: boolean): void {
    for (const sl of this.headlights) {
      sl.intensity = on ? 160 : 0;
      sl.castShadow = false; // shadowed spots cost too much with city geo; emissive+bloom carries it
    }
    void castShadow;
    this.visual.headlightMat.emissiveIntensity = on ? 6 : 0.15;
    this.visual.taillightMat.emissiveIntensity = on ? 3 : 0.25;
  }

  damage(d: number): void {
    if (this.wrecked) return;
    this.hp = Math.max(0, this.hp - d);
    if (this.hp <= 0) {
      this.wrecked = true;
      this.events.onWrecked();
    }
  }

  step(actions: Actions, dt: number): void {
    const input: CarInput = this.wrecked
      ? { throttle: 0, brake: 0.3, steer: 0, handbrake: false, nitro: false }
      : {
          throttle: actions.throttle ? 1 : 0,
          brake: actions.brake ? 1 : 0,
          // +heading rotates the forward vector (sin h, cos h) toward +x, which is
          // screen-LEFT for a chase camera — so A (left) maps to +1.
          steer: (actions.left ? 1 : 0) - (actions.right ? 1 : 0),
          handbrake: actions.handbrake,
          nitro: actions.nitro
        };

    const p = this.phys;
    const cell = this.grid.cellOf(p.x, p.z);
    const ch = this.grid.at(cell.c, cell.r);
    p.offroad = !this.grid.isRoad(cell.c, cell.r) && ch !== 'T';
    p.step(input, dt);

    // --- static collisions ---
    this.statics.query(p.x, p.z, this.radius + 3, this.queryBuf);
    for (const b of this.queryBuf.boxes) {
      const c = circleVsAABB(p.x, p.z, this.radius, b);
      if (c.hit) {
        const sev = p.resolveContact(c.nx, c.nz, c.depth);
        if (sev > 4) {
          this.events.onImpact(sev, p.x - c.nx * this.radius, p.z - c.nz * this.radius, c.nx, c.nz);
          this.damage(Math.max(0, sev - 5) * 1.4);
        }
      }
    }
    for (const t of this.queryBuf.circles) {
      const c = circleVsCircle(p.x, p.z, this.radius, t);
      if (c.hit) {
        const sev = p.resolveContact(c.nx, c.nz, c.depth, 0.25);
        if (sev > 4) {
          this.events.onImpact(sev, t.x, t.z, c.nx, c.nz);
          this.damage(Math.max(0, sev - 6));
        }
      }
    }
    for (const k of this.queryBuf.knock) {
      const c = circleVsCircle(p.x, p.z, this.radius, k);
      if (c.hit) {
        if (p.speed > 3.5) {
          this.events.onKnockProp(k, p.vx, p.vz); // mows it down
        } else {
          p.resolveContact(c.nx, c.nz, c.depth, 0.1);
        }
      }
    }

    // --- visuals ---
    const g = this.visual.group;
    g.position.set(p.x, 0, p.z);
    g.rotation.set(0, p.heading, 0);
    // body lean from lateral velocity + accel pitch
    const roll = -saturate(p.vL / 14) * 0.09;
    const pitch = saturate((p.vF - this.wheelSpin) * 0.4) * 0.03;
    g.rotation.z = roll;
    g.rotation.x = pitch;
    this.wheelSpin = p.vF;

    const spin = (p.vF / this.visual.wheelRadius) * dt;
    this.visual.wheels.forEach((w, i) => {
      w.rotation.x += spin;
      if (i < 2) w.rotation.y = this.phys.steerVisual * 0.9;
    });
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.visual.group);
    this.visual.dispose();
  }
}
