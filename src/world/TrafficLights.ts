import type { PropsBuild } from './Props';
import { hideInstance } from './Props';
import * as THREE from 'three';

export type LightState = 'green' | 'yellow' | 'red';

const NS_GREEN = 8, YELLOW = 2, ALL_RED = 0.8;
const HALF = NS_GREEN + YELLOW + ALL_RED;        // 10.8
const CYCLE = HALF * 2;                          // 21.6

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();

/**
 * Per-intersection light cycle: NS-green -> NS-yellow -> all-red -> EW-green
 * -> EW-yellow -> all-red. Lens visuals are instanced glow spheres scaled
 * up/down by state (bloom does the rest).
 */
export class TrafficLights {
  private timers: number[];
  private byCell = new Map<string, number>();
  private lastStates: Array<[LightState, LightState]> = [];

  constructor(
    readonly intersections: Array<{ c: number; r: number; x: number; z: number }>,
    private lenses: PropsBuild['lenses']
  ) {
    this.timers = intersections.map((it) => ((it.c * 5 + it.r * 9) % 8) * 1.7);
    intersections.forEach((it, i) => this.byCell.set(it.c + ',' + it.r, i));
    this.lastStates = intersections.map(() => ['red', 'red']);
    this.update(0);
  }

  indexAt(c: number, r: number): number {
    return this.byCell.get(c + ',' + r) ?? -1;
  }

  /** axis: 0 = travelling N/S, 1 = travelling E/W */
  stateFor(intersection: number, axis: number): LightState {
    const t = this.timers[intersection] % CYCLE;
    const local = axis === 0 ? t : (t + CYCLE - HALF) % CYCLE;
    if (local < NS_GREEN) return 'green';
    if (local < NS_GREEN + YELLOW) return 'yellow';
    return 'red';
  }

  update(dt: number): void {
    if (!this.lenses) {
      for (let i = 0; i < this.timers.length; i++) this.timers[i] += dt;
      return;
    }
    const { red, amber, green, slots } = this.lenses;
    let changed = false;
    for (let i = 0; i < this.timers.length; i++) this.timers[i] += dt;

    for (let s = 0; s < slots.length; s++) {
      const slot = slots[s];
      const st = this.stateFor(slot.intersection, slot.axis);
      const head = Math.floor(s % 2);
      void head;
      const prev = this.lastStates[slot.intersection][slot.axis];
      // lastStates is per (intersection, axis) but two heads share the value — fine
      if (st === prev && dt !== 0) continue;
      this.lastStates[slot.intersection][slot.axis] = st;
      this.scaleLens(red, s, st === 'red' ? 1 : 0.25);
      this.scaleLens(amber, s, st === 'yellow' ? 1 : 0.25);
      this.scaleLens(green, s, st === 'green' ? 1 : 0.25);
      changed = true;
    }
    if (changed) {
      red.instanceMatrix.needsUpdate = true;
      amber.instanceMatrix.needsUpdate = true;
      green.instanceMatrix.needsUpdate = true;
    }
  }

  private scaleLens(mesh: THREE.InstancedMesh, i: number, scale: number): void {
    mesh.getMatrixAt(i, _m);
    _m.decompose(_p, _q, _s);
    if (_s.x === 0) { hideInstance(mesh, i); return; } // knocked-out lens stays dead
    _s.setScalar(scale);
    _m.compose(_p, _q, _s);
    mesh.setMatrixAt(i, _m);
  }
}
