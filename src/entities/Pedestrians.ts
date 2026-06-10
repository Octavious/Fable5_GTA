import * as THREE from 'three';
import { Grid, DIR_DC, DIR_DR, TILE_SIZE } from '../world/MapFormat';
import { ROAD_HALF_WIDTH } from '../world/RoadMesh';
import { mulberry32, pick, randRange, wrapAngle, clamp } from '../core/math';
import type { CarPhysics } from './CarPhysics';

type PedState = 'walk' | 'flee' | 'down' | 'gone';

interface Ped {
  x: number; z: number;
  heading: number;
  speed: number;
  state: PedState;
  phase: number;        // walk cycle
  timer: number;        // state timer
  fleeX: number; fleeZ: number;
  fallRot: number;
  bodyHue: THREE.Color;
}

const SKIN = [0xd9a886, 0xb37a55, 0x8a5a3a, 0xeac3a2, 0x6b4226];
const SHIRT = [0xc24545, 0x4576c2, 0x59a04e, 0xd8c84a, 0x9659b5, 0xd87f33, 0xe8e4dc, 0x35393f];
const PANTS = [0x2e3950, 0x3a3a3a, 0x6b5a45, 0x474f44, 0x2a2326];

const WALK_SPEED = 1.35;
const FLEE_SPEED = 4.2;

/**
 * Instanced crowd: 4 meshes (torso+head, legs L/R share one with arms? no -
 * head+torso, arm pair, leg L, leg R) animated by writing matrices per frame.
 * Non-gory: hits flop the ped flat; they fade and respawn elsewhere.
 */
export class Pedestrians {
  private peds: Ped[] = [];
  private torso: THREE.InstancedMesh;
  private head: THREE.InstancedMesh;
  private legL: THREE.InstancedMesh;
  private legR: THREE.InstancedMesh;
  private arms: THREE.InstancedMesh;
  private meshes: THREE.InstancedMesh[];
  private rng = mulberry32(4242);
  private dummy = new THREE.Object3D();
  /** score callback set by Game */
  onPedDown: ((x: number, z: number) => void) | null = null;

  constructor(private grid: Grid, private scene: THREE.Scene, private count: number) {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
    const torsoGeo = new THREE.BoxGeometry(0.42, 0.62, 0.24);
    const headGeo = new THREE.SphereGeometry(0.135, 8, 7);
    const legGeo = new THREE.BoxGeometry(0.15, 0.78, 0.17);
    legGeo.translate(0, -0.39, 0); // pivot at hip
    const armsGeo = new THREE.BoxGeometry(0.62, 0.5, 0.16);

    const mk = (geo: THREE.BufferGeometry) => {
      const m = new THREE.InstancedMesh(geo, mat, count);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.castShadow = true;
      m.frustumCulled = false;
      scene.add(m);
      return m;
    };
    this.torso = mk(torsoGeo);
    this.head = mk(headGeo);
    this.legL = mk(legGeo);
    this.legR = mk(legGeo.clone());
    this.arms = mk(armsGeo);
    this.meshes = [this.torso, this.head, this.legL, this.legR, this.arms];

    for (let i = 0; i < count; i++) {
      this.peds.push(this.makePed());
      this.head.setColorAt(i, new THREE.Color(pick(this.rng, SKIN)));
      this.torso.setColorAt(i, this.peds[i].bodyHue);
      this.arms.setColorAt(i, this.peds[i].bodyHue);
      const pants = new THREE.Color(pick(this.rng, PANTS));
      this.legL.setColorAt(i, pants);
      this.legR.setColorAt(i, pants);
    }
    for (const m of this.meshes) m.instanceColor!.needsUpdate = true;
  }

  /** Random sidewalk point beside a road cell. */
  private sidewalkPoint(): { x: number; z: number; heading: number } {
    const cells = this.grid.map.roadCells;
    const cell = pick(this.rng, cells);
    const { x, z } = this.grid.center(cell.c, cell.r);
    const band = ROAD_HALF_WIDTH + (TILE_SIZE / 2 - ROAD_HALF_WIDTH) / 2;
    const side = this.rng() < 0.5 ? 1 : -1;
    const along = randRange(this.rng, -10, 10);
    const mask = this.grid.roadMask(cell.c, cell.r);
    const ns = (mask & 5) !== 0 && (mask & 10) === 0;
    if (ns) return { x: x + side * band, z: z + along, heading: this.rng() < 0.5 ? 0 : Math.PI };
    return { x: x + along, z: z + side * band, heading: this.rng() < 0.5 ? Math.PI / 2 : -Math.PI / 2 };
  }

  private makePed(): Ped {
    const p = this.sidewalkPoint();
    return {
      x: p.x, z: p.z, heading: p.heading,
      speed: WALK_SPEED * randRange(this.rng, 0.8, 1.2),
      state: 'walk', phase: this.rng() * 10, timer: randRange(this.rng, 2, 5),
      fleeX: 0, fleeZ: 0, fallRot: this.rng() < 0.5 ? 1 : -1,
      bodyHue: new THREE.Color(pick(this.rng, SHIRT))
    };
  }

  /** Scare peds within radius away from (x, z). */
  alert(x: number, z: number, radius: number): void {
    for (const ped of this.peds) {
      if (ped.state !== 'walk') continue;
      const d = Math.hypot(ped.x - x, ped.z - z);
      if (d < radius) {
        ped.state = 'flee';
        ped.timer = 5 + Math.random() * 2;
        ped.fleeX = x; ped.fleeZ = z;
      }
    }
  }

  /** Knock a ped down (car hit / explosion). Returns true if newly downed. */
  private down(ped: Ped): boolean {
    if (ped.state === 'down' || ped.state === 'gone') return false;
    ped.state = 'down';
    ped.timer = 4.5;
    return true;
  }

  step(dt: number, cars: CarPhysics[], playerX: number, playerZ: number): void {
    for (const ped of this.peds) {
      switch (ped.state) {
        case 'walk': {
          ped.timer -= dt;
          if (ped.timer <= 0) {
            ped.timer = randRange(this.rng, 2.5, 6);
            ped.heading += randRange(this.rng, -0.9, 0.9);
          }
          this.move(ped, ped.speed, dt);
          ped.phase += dt * 6 * (ped.speed / WALK_SPEED);
          break;
        }
        case 'flee': {
          const away = Math.atan2(ped.x - ped.fleeX, ped.z - ped.fleeZ);
          ped.heading += wrapAngle(away - ped.heading) * Math.min(1, dt * 6);
          this.move(ped, FLEE_SPEED, dt);
          ped.phase += dt * 13;
          ped.timer -= dt;
          if (ped.timer <= 0) ped.state = 'walk';
          break;
        }
        case 'down': {
          ped.timer -= dt;
          if (ped.timer <= 0) {
            ped.state = 'gone';
            ped.timer = randRange(this.rng, 1, 4);
          }
          break;
        }
        case 'gone': {
          ped.timer -= dt;
          if (ped.timer <= 0) {
            const np = this.makePed();
            // respawn away from the player so it isn't visible popping in
            if (Math.hypot(np.x - playerX, np.z - playerZ) > 40) Object.assign(ped, np, { bodyHue: ped.bodyHue });
            else ped.timer = 1;
          }
          break;
        }
      }

      // car contact
      if (ped.state === 'walk' || ped.state === 'flee') {
        for (const car of cars) {
          const sp = car.speed;
          if (sp < 2.5) continue;
          const dx = ped.x - car.x, dz = ped.z - car.z;
          if (dx * dx + dz * dz < 2.1 * 2.1) {
            if (this.down(ped)) this.onPedDown?.(ped.x, ped.z);
            break;
          }
        }
      }
    }
    this.writeMatrices();
  }

  private move(ped: Ped, speed: number, dt: number): void {
    const nx = ped.x + Math.sin(ped.heading) * speed * dt;
    const nz = ped.z + Math.cos(ped.heading) * speed * dt;
    const cell = this.grid.cellOf(nx, nz);
    const ch = this.grid.at(cell.c, cell.r);
    // blocked by buildings/water/map edge; also avoid the roadway while walking
    let blocked = ch === 'B' || ch === 'b' || ch === '~' || ch === ' ';
    if (!blocked && ped.state === 'walk' && this.grid.isRoad(cell.c, cell.r)) {
      // stay on the sidewalk band unless crossing at an intersection
      const { x: cx, z: cz } = this.grid.center(cell.c, cell.r);
      const inRoadX = Math.abs(nx - cx) < ROAD_HALF_WIDTH;
      const inRoadZ = Math.abs(nz - cz) < ROAD_HALF_WIDTH;
      const mask = this.grid.roadMask(cell.c, cell.r);
      const ns = (mask & 5) !== 0, ew = (mask & 10) !== 0;
      if (ns && !ew && inRoadX) blocked = true;
      if (ew && !ns && inRoadZ) blocked = true;
      if (ns && ew && inRoadX && inRoadZ) blocked = true; // intersection center
    }
    if (blocked) {
      ped.heading += Math.PI * (0.5 + Math.random() * 0.5);
    } else {
      ped.x = nx; ped.z = nz;
    }
  }

  /** Explosion knockdown. */
  blast(x: number, z: number, radius: number): number {
    let downed = 0;
    for (const ped of this.peds) {
      if (Math.hypot(ped.x - x, ped.z - z) < radius) {
        if (this.down(ped)) { downed++; this.onPedDown?.(ped.x, ped.z); }
      }
    }
    return downed;
  }

  private writeMatrices(): void {
    const d = this.dummy;
    for (let i = 0; i < this.peds.length; i++) {
      const ped = this.peds[i];
      if (ped.state === 'gone') {
        d.position.set(0, -50, 0);
        d.rotation.set(0, 0, 0);
        d.scale.setScalar(0.001);
        d.updateMatrix();
        for (const m of this.meshes) m.setMatrixAt(i, d.matrix);
        continue;
      }

      const swing = Math.sin(ped.phase);
      const bob = Math.abs(Math.cos(ped.phase)) * 0.04;
      let baseY = 1.14 + bob;
      let lie = 0;
      if (ped.state === 'down') {
        const t = clamp((4.5 - ped.timer) / 0.4, 0, 1);
        lie = t * Math.PI / 2;
        baseY = 1.14 * (1 - t) + 0.18 * t;
        if (ped.timer < 1) baseY -= (1 - ped.timer) * 0.5; // sink away
      }

      d.scale.setScalar(1);
      // torso
      d.position.set(ped.x, baseY, ped.z);
      d.rotation.set(lie * ped.fallRot, ped.heading, 0);
      d.updateMatrix();
      this.torso.setMatrixAt(i, d.matrix);
      // head
      const upX = Math.sin(lie * ped.fallRot) * 0.45;
      d.position.set(
        ped.x + Math.sin(ped.heading) * upX,
        baseY + Math.cos(lie) * 0.45,
        ped.z + Math.cos(ped.heading) * upX
      );
      d.updateMatrix();
      this.head.setMatrixAt(i, d.matrix);
      // legs (swing around hip)
      const hipY = baseY - 0.31;
      for (const [mesh, sgn] of [[this.legL, 1], [this.legR, -1]] as Array<[THREE.InstancedMesh, number]>) {
        const sideX = Math.cos(ped.heading) * 0.11 * sgn;
        const sideZ = -Math.sin(ped.heading) * 0.11 * sgn;
        d.position.set(ped.x + sideX, hipY, ped.z + sideZ);
        d.rotation.set(lie > 0.4 ? lie * ped.fallRot : swing * 0.55 * sgn, ped.heading, 0);
        d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
      }
      // arms (counter-swing; raised when fleeing)
      d.position.set(ped.x, baseY + 0.12, ped.z);
      const armLift = ped.state === 'flee' ? -1.2 : swing * 0.4;
      d.rotation.set(lie > 0.4 ? lie * ped.fallRot : armLift, ped.heading, 0);
      d.updateMatrix();
      this.arms.setMatrixAt(i, d.matrix);
    }
    for (const m of this.meshes) m.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const m of this.meshes) {
      this.scene.remove(m);
      m.geometry.dispose();
      m.dispose();
    }
    (this.meshes[0].material as THREE.Material).dispose();
  }
}
