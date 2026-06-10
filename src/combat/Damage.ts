import type { AICar, TrafficAI } from '../entities/TrafficAI';
import type { Particles } from '../fx/Particles';
import type { Wrecks } from '../fx/Wrecks';
import type { Pedestrians } from '../entities/Pedestrians';
import type { PlayerController } from '../entities/PlayerController';

export interface ScoreEvent {
  points: number;
  label: string;
  x: number; z: number;
  combo: number;
}

export interface DamageDeps {
  traffic: TrafficAI;
  particles: Particles;
  wrecks: Wrecks;
  peds: Pedestrians;
  player: PlayerController;
  onScore(ev: ScoreEvent): void;
  onExplosion(x: number, y: number, z: number): void;  // audio + shake hook
}

const EXPLOSION_RADIUS = 9;

/** Car HP, destruction chains, and the mayhem score with combo windows. */
export class Damage {
  score = 0;
  private combo = 0;
  private comboTimer = 0;
  private chainDepth = 0;

  constructor(private deps: DamageDeps) {}

  private award(points: number, label: string, x: number, z: number): void {
    if (points > 0) {
      this.combo++;
      this.comboTimer = 4;
    }
    const mult = points > 0 ? Math.min(3, 1 + Math.floor((this.combo - 1) / 2)) : 1;
    const total = points * mult;
    this.score = Math.max(0, this.score + total);
    this.deps.onScore({ points: total, label, x, z, combo: mult });
  }

  damageAICar(car: AICar, dmg: number, ix: number, iz: number, impulse = 0): void {
    if (car.state === 'dead') return;
    car.hp -= dmg;
    this.deps.traffic.panic(car.phys.x, car.phys.z, 1); // the victim flees
    if (impulse > 0) {
      const d = Math.hypot(car.phys.x - ix, car.phys.z - iz) || 1;
      car.phys.vx += ((car.phys.x - ix) / d) * impulse;
      car.phys.vz += ((car.phys.z - iz) / d) * impulse;
    }
    const paint = car.visual.paintMat;
    const t = Math.max(0, car.hp / 70);
    paint.color.setHex(car.baseColor).multiplyScalar(0.35 + 0.65 * t);
    if (car.hp <= 0) this.explodeCar(car);
  }

  explodeCar(car: AICar): void {
    if (car.state === 'dead') return;
    car.state = 'dead';
    car.deadTimer = 0;
    car.vy = 5 + Math.random() * 3;
    car.y = 0.01;
    car.spinVel = (Math.random() - 0.5) * 5;
    const { x, z } = car.phys;

    const paint = car.visual.paintMat;
    paint.color.setHex(0x141210);
    paint.clearcoat = 0;
    paint.roughness = 0.9;
    car.visual.headlightMat.emissiveIntensity = 0;
    car.visual.taillightMat.emissiveIntensity = 0;

    this.deps.particles.explosion(x, 0.7, z, 1);
    this.deps.wrecks.scorch(x, z);
    this.deps.onExplosion(x, 0.7, z);
    this.award(100, 'CAR DESTROYED', x, z);
    this.deps.peds.alert(x, z, 30);
    this.deps.traffic.panic(x, z, 26);

    // radius damage with chain cap
    if (this.chainDepth < 3) {
      this.chainDepth++;
      for (const other of this.deps.traffic.cars) {
        if (other === car || other.state === 'dead') continue;
        const d = Math.hypot(other.phys.x - x, other.phys.z - z);
        if (d < EXPLOSION_RADIUS) {
          const dmg = 80 - (d / EXPLOSION_RADIUS) * 70;
          this.damageAICar(other, dmg, x, z, 7);
        }
      }
      const pd = Math.hypot(this.deps.player.phys.x - x, this.deps.player.phys.z - z);
      if (pd < EXPLOSION_RADIUS) {
        this.deps.player.damage(45 - (pd / EXPLOSION_RADIUS) * 35);
      }
      const downed = this.deps.peds.blast(x, z, 6);
      void downed;
      this.chainDepth--;
    }
  }

  pedDown(x: number, z: number): void {
    this.award(-50, 'PEDESTRIAN HIT', x, z);
  }

  propSmashed(x: number, z: number): void {
    this.award(5, '', x, z);
  }

  update(dt: number): void {
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 0;
    }
    // smoke/fire from damaged cars
    for (const car of this.deps.traffic.cars) {
      if (car.state === 'dead') {
        if (car.deadTimer < 5) {
          car.fxTimer -= dt;
          if (car.fxTimer <= 0) {
            car.fxTimer = 0.12;
            this.deps.particles.carSmoke(car.phys.x, car.y + 1, car.phys.z, true);
          }
        }
        continue;
      }
      if (car.hp < 60) {
        car.fxTimer -= dt;
        if (car.fxTimer <= 0) {
          car.fxTimer = car.hp < 30 ? 0.1 : 0.2;
          const fx = car.phys.fwdX, fz = car.phys.fwdZ;
          this.deps.particles.carSmoke(
            car.phys.x + fx * 1.6, 0.9, car.phys.z + fz * 1.6, car.hp < 30
          );
        }
      }
    }
  }
}

export const EXPLOSION_R = EXPLOSION_RADIUS;
