import type { AABB, CircleCollider, Knockable } from '../world/Props';

export interface ContactResult {
  hit: boolean;
  nx: number;  // push-out normal (unit, points away from obstacle)
  nz: number;
  depth: number;
}

const _res: ContactResult = { hit: false, nx: 0, nz: 0, depth: 0 };

export function circleVsAABB(px: number, pz: number, r: number, b: AABB): ContactResult {
  const cx = Math.max(b.minX, Math.min(px, b.maxX));
  const cz = Math.max(b.minZ, Math.min(pz, b.maxZ));
  const dx = px - cx, dz = pz - cz;
  const d2 = dx * dx + dz * dz;
  if (d2 >= r * r) { _res.hit = false; return _res; }
  if (d2 > 1e-9) {
    const d = Math.sqrt(d2);
    _res.nx = dx / d; _res.nz = dz / d; _res.depth = r - d;
  } else {
    // center inside the box: push out along the smallest penetration axis
    const left = px - b.minX, right = b.maxX - px;
    const near = pz - b.minZ, far = b.maxZ - pz;
    const m = Math.min(left, right, near, far);
    if (m === left) { _res.nx = -1; _res.nz = 0; _res.depth = left + r; }
    else if (m === right) { _res.nx = 1; _res.nz = 0; _res.depth = right + r; }
    else if (m === near) { _res.nx = 0; _res.nz = -1; _res.depth = near + r; }
    else { _res.nx = 0; _res.nz = 1; _res.depth = far + r; }
  }
  _res.hit = true;
  return _res;
}

export function circleVsCircle(px: number, pz: number, r: number, c: CircleCollider): ContactResult {
  const dx = px - c.x, dz = pz - c.z;
  const rr = r + c.r;
  const d2 = dx * dx + dz * dz;
  if (d2 >= rr * rr || d2 < 1e-9) { _res.hit = false; return _res; }
  const d = Math.sqrt(d2);
  _res.hit = true;
  _res.nx = dx / d; _res.nz = dz / d; _res.depth = rr - d;
  return _res;
}

/** Ray vs sphere (2.5D ok). Returns distance t >= 0 or -1. */
export function raySphere(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  cx: number, cy: number, cz: number, r: number
): number {
  const lx = cx - ox, ly = cy - oy, lz = cz - oz;
  const tca = lx * dx + ly * dy + lz * dz;
  if (tca < 0) return -1;
  const d2 = lx * lx + ly * ly + lz * lz - tca * tca;
  if (d2 > r * r) return -1;
  const thc = Math.sqrt(r * r - d2);
  return tca - thc;
}

/**
 * Static world index: AABBs and circles bucketed into a uniform grid for
 * O(1) neighborhood queries.
 */
export class StaticIndex {
  private cell = 12;
  private boxes = new Map<number, AABB[]>();
  private circles = new Map<number, CircleCollider[]>();
  private knock = new Map<number, Knockable[]>();

  constructor(aabbs: AABB[], circles: CircleCollider[], knockables: Knockable[]) {
    for (const b of aabbs) {
      this.forCells(b.minX, b.minZ, b.maxX, b.maxZ, k => {
        let arr = this.boxes.get(k);
        if (!arr) this.boxes.set(k, arr = []);
        arr.push(b);
      });
    }
    for (const c of circles) {
      this.forCells(c.x - c.r, c.z - c.r, c.x + c.r, c.z + c.r, k => {
        let arr = this.circles.get(k);
        if (!arr) this.circles.set(k, arr = []);
        arr.push(c);
      });
    }
    for (const c of knockables) {
      this.forCells(c.x - c.r, c.z - c.r, c.x + c.r, c.z + c.r, k => {
        let arr = this.knock.get(k);
        if (!arr) this.knock.set(k, arr = []);
        arr.push(c);
      });
    }
  }

  private key(cx: number, cz: number): number {
    return (cx + 2048) * 8192 + (cz + 2048);
  }

  private forCells(minX: number, minZ: number, maxX: number, maxZ: number, fn: (key: number) => void): void {
    const c0 = Math.floor(minX / this.cell), c1 = Math.floor(maxX / this.cell);
    const r0 = Math.floor(minZ / this.cell), r1 = Math.floor(maxZ / this.cell);
    for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) fn(this.key(c, r));
  }

  /** All static colliders near (x, z) within radius reach. */
  query(x: number, z: number, reach: number, out: { boxes: AABB[]; circles: CircleCollider[]; knock: Knockable[] }): void {
    out.boxes.length = 0; out.circles.length = 0; out.knock.length = 0;
    const c0 = Math.floor((x - reach) / this.cell), c1 = Math.floor((x + reach) / this.cell);
    const r0 = Math.floor((z - reach) / this.cell), r1 = Math.floor((z + reach) / this.cell);
    for (let c = c0; c <= c1; c++) {
      for (let r = r0; r <= r1; r++) {
        const k = this.key(c, r);
        const b = this.boxes.get(k);
        if (b) for (const x2 of b) if (!out.boxes.includes(x2)) out.boxes.push(x2);
        const ci = this.circles.get(k);
        if (ci) for (const x2 of ci) if (!out.circles.includes(x2)) out.circles.push(x2);
        const kn = this.knock.get(k);
        if (kn) for (const x2 of kn) if (x2.alive && !out.knock.includes(x2)) out.knock.push(x2);
      }
    }
  }
}
