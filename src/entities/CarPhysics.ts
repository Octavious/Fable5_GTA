import { clamp, saturate } from '../core/math';
import type { CarSpec } from './CarFactory';

export interface CarInput {
  throttle: number;   // 0..1
  brake: number;      // 0..1
  steer: number;      // +1 turns toward +heading (screen-left in chase cam), -1 opposite
  handbrake: boolean;
  nitro: boolean;
}

/**
 * Arcade model: velocity decomposed into forward/lateral components; engine
 * and drag act on forward speed, grip kills lateral speed (handbrake lowers
 * grip => drift), steering rate scales with speed and falls off near vmax.
 * +z is "north-negative" world; heading 0 faces -z? No: heading is the angle
 * around Y with forward = (sin h, 0, cos h) * -1 ... we keep it simple:
 * forward = (sin(h), 0, cos(h)) with h = 0 facing +z.
 */
export class CarPhysics {
  x = 0; z = 0;
  heading = 0;          // radians, 0 = +z
  vx = 0; vz = 0;       // m/s planar velocity
  steerVisual = 0;      // smoothed wheel angle for visuals
  nitroMeter = 1;       // 0..1
  nitroActive = false;
  vF = 0; vL = 0;       // cached decomposition (for telemetry/audio)
  offroad = false;

  constructor(public spec: CarSpec) {}

  get speed(): number { return Math.hypot(this.vx, this.vz); }
  get fwdX(): number { return Math.sin(this.heading); }
  get fwdZ(): number { return Math.cos(this.heading); }

  place(x: number, z: number, heading: number): void {
    this.x = x; this.z = z; this.heading = heading;
    this.vx = this.vz = this.vF = this.vL = 0;
  }

  step(input: CarInput, dt: number): void {
    const s = this.spec;
    const fx = this.fwdX, fz = this.fwdZ;
    const rx = fz, rz = -fx;             // right vector

    let vF = this.vx * fx + this.vz * fz;
    let vL = this.vx * rx + this.vz * rz;

    // --- nitro ---
    this.nitroActive = input.nitro && this.nitroMeter > 0.02 && input.throttle > 0;
    if (this.nitroActive) this.nitroMeter = Math.max(0, this.nitroMeter - dt / 3.2);
    else this.nitroMeter = Math.min(1, this.nitroMeter + dt / 9);
    const accelMul = this.nitroActive ? 1.8 : 1;
    const vMax = s.maxSpeed * (this.nitroActive ? 1.25 : 1);

    // --- longitudinal ---
    if (input.throttle > 0 && vF < vMax) {
      const headroom = saturate(1 - vF / vMax);
      vF += input.throttle * s.accel * accelMul * (0.45 + 0.55 * headroom) * dt;
    }
    if (input.brake > 0) {
      if (vF > 0.5) vF -= input.brake * 22 * dt;                  // braking
      else vF = Math.max(vF - input.brake * 7 * dt, -s.maxSpeed * 0.35); // reverse
    }
    if (input.handbrake && vF > 0) vF = Math.max(0, vF - 9 * dt);
    // drag + rolling resistance (off-road much draggier)
    const drag = (this.offroad ? 0.028 : 0.0065) * vF * Math.abs(vF) + (this.offroad ? 2.2 : 0.7) * Math.sign(vF);
    if (Math.abs(drag * dt) < Math.abs(vF)) vF -= drag * dt; else vF = 0;

    // --- lateral grip ---
    const speedFrac = saturate(Math.abs(vF) / s.maxSpeed);
    let grip = s.grip * (1 - 0.25 * speedFrac);
    if (input.handbrake) grip *= 0.16;
    if (this.offroad) grip *= 0.55;
    vL -= vL * Math.min(1, grip * dt * 4.5);

    // --- steering ---
    const steerMax = 0.55; // rad at the wheels
    this.steerVisual += (input.steer * steerMax - this.steerVisual) * Math.min(1, dt * 10);
    const wheelbase = s.len * 0.62;
    const falloff = 1 - 0.55 * speedFrac;
    this.heading += this.steerVisual * (vF / wheelbase) * falloff * dt;
    // handbrake yaw kick for satisfying drift entries
    if (input.handbrake && Math.abs(vF) > 6) {
      this.heading += this.steerVisual * 0.9 * dt * Math.sign(vF);
    }

    // --- recompose ---
    const nfx = Math.sin(this.heading), nfz = Math.cos(this.heading);
    const nrx = nfz, nrz = -nfx;
    this.vx = nfx * vF + nrx * vL;
    this.vz = nfz * vF + nrz * vL;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.vF = vF; this.vL = vL;
  }

  /** Push out of an obstacle and respond. Returns impact severity (m/s into surface). */
  resolveContact(nx: number, nz: number, depth: number, restitution = 0.35): number {
    this.x += nx * depth;
    this.z += nz * depth;
    const vn = this.vx * nx + this.vz * nz;
    if (vn < 0) {
      this.vx -= nx * vn * (1 + restitution);
      this.vz -= nz * vn * (1 + restitution);
      return -vn;
    }
    return 0;
  }

  /** Drift intensity 0..1 for skid FX/audio. */
  get drifting(): number {
    return saturate((Math.abs(this.vL) - 2.5) / 6) * saturate(this.speed / 6);
  }
}

export function speedKmh(p: CarPhysics): number {
  return Math.abs(p.vF) * 3.6;
}

export { clamp };
