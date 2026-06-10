import * as THREE from 'three';

/**
 * Stateless GPU particles: the vertex shader integrates position from
 * (spawnTime, velocity, gravity); the CPU only writes ring-buffer slices at
 * spawn time. One THREE.Points per pool.
 */

interface PoolOpts {
  capacity: number;
  colorA: THREE.Color;       // birth color
  colorB: THREE.Color;       // death color
  gravity: number;
  drag: number;              // 0..1 fake drag exponent
  additive: boolean;
  sizeStart: number;
  sizeEnd: number;
  opacity: number;
}

const VERT = /* glsl */`
  uniform float uTime;
  uniform float uSizeStart;
  uniform float uSizeEnd;
  attribute vec3 velocity;
  attribute float spawnTime;
  attribute float life;
  attribute float seed;
  varying float vT;
  varying float vSeed;
  uniform float uGravity;
  uniform float uDrag;
  void main() {
    float age = uTime - spawnTime;
    float t = life > 0.0 ? age / life : 2.0;
    vT = t;
    vSeed = seed;
    if (t < 0.0 || t > 1.0) {
      gl_Position = vec4(0.0, 0.0, -10.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }
    float slow = pow(1.0 - uDrag, age * 3.0);
    vec3 p = position + velocity * age * slow;
    p.y += 0.5 * uGravity * age * age;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float size = mix(uSizeStart, uSizeEnd, t) * (0.85 + 0.3 * seed);
    gl_PointSize = size * (380.0 / max(1.0, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAG = /* glsl */`
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uOpacity;
  varying float vT;
  varying float vSeed;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float soft = smoothstep(0.5, 0.12, d);
    vec3 col = mix(uColorA, uColorB, smoothstep(0.0, 1.0, vT));
    float fade = (1.0 - smoothstep(0.55, 1.0, vT)) * smoothstep(0.0, 0.06, vT);
    gl_FragColor = vec4(col, soft * fade * uOpacity);
  }
`;

class Pool {
  points: THREE.Points;
  private mat: THREE.ShaderMaterial;
  private pos: THREE.BufferAttribute;
  private vel: THREE.BufferAttribute;
  private spawnT: THREE.BufferAttribute;
  private life: THREE.BufferAttribute;
  private cursor = 0;

  constructor(private opts: PoolOpts) {
    const g = new THREE.BufferGeometry();
    const n = opts.capacity;
    this.pos = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
    this.vel = new THREE.BufferAttribute(new Float32Array(n * 3), 3);
    this.spawnT = new THREE.BufferAttribute(new Float32Array(n).fill(-1e9), 1);
    this.life = new THREE.BufferAttribute(new Float32Array(n), 1);
    const seed = new Float32Array(n);
    for (let i = 0; i < n; i++) seed[i] = Math.random();
    for (const a of [this.pos, this.vel, this.spawnT, this.life]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos);
    g.setAttribute('velocity', this.vel);
    g.setAttribute('spawnTime', this.spawnT);
    g.setAttribute('life', this.life);
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));

    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uTime: { value: 0 },
        uColorA: { value: opts.colorA },
        uColorB: { value: opts.colorB },
        uGravity: { value: opts.gravity },
        uDrag: { value: opts.drag },
        uSizeStart: { value: opts.sizeStart },
        uSizeEnd: { value: opts.sizeEnd },
        uOpacity: { value: opts.opacity }
      },
      transparent: true,
      depthWrite: false,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  setTime(t: number): void {
    this.mat.uniforms.uTime.value = t;
  }

  spawn(now: number, count: number, fn: (i: number) => { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number }): void {
    for (let k = 0; k < count; k++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.opts.capacity;
      const p = fn(k);
      this.pos.setXYZ(i, p.x, p.y, p.z);
      this.vel.setXYZ(i, p.vx, p.vy, p.vz);
      this.spawnT.setX(i, now);
      this.life.setX(i, p.life);
    }
    this.pos.needsUpdate = true;
    this.vel.needsUpdate = true;
    this.spawnT.needsUpdate = true;
    this.life.needsUpdate = true;
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.mat.dispose();
  }
}

const r = (a: number) => (Math.random() - 0.5) * 2 * a;

export class Particles {
  private now = 0;
  private smoke: Pool;
  private fire: Pool;
  private sparks: Pool;
  private dust: Pool;
  private debris: Pool;
  private pools: Pool[];

  constructor(scene: THREE.Scene) {
    this.smoke = new Pool({
      capacity: 1500, colorA: new THREE.Color(0x53504c), colorB: new THREE.Color(0x191919),
      gravity: 1.6, drag: 0.25, additive: false, sizeStart: 1.6, sizeEnd: 6.5, opacity: 0.45
    });
    this.fire = new Pool({
      capacity: 900, colorA: new THREE.Color(0xfff3b0), colorB: new THREE.Color(0xe3441a),
      gravity: 2.5, drag: 0.4, additive: true, sizeStart: 2.6, sizeEnd: 0.7, opacity: 0.9
    });
    this.sparks = new Pool({
      capacity: 700, colorA: new THREE.Color(0xffe9a0), colorB: new THREE.Color(0xff7020),
      gravity: -16, drag: 0.1, additive: true, sizeStart: 0.45, sizeEnd: 0.1, opacity: 1
    });
    this.dust = new Pool({
      capacity: 800, colorA: new THREE.Color(0x9d917c), colorB: new THREE.Color(0x6c655a),
      gravity: 0.4, drag: 0.35, additive: false, sizeStart: 0.8, sizeEnd: 3.2, opacity: 0.3
    });
    this.debris = new Pool({
      capacity: 400, colorA: new THREE.Color(0x40444a), colorB: new THREE.Color(0x222428),
      gravity: -22, drag: 0.05, additive: false, sizeStart: 0.5, sizeEnd: 0.35, opacity: 1
    });
    this.pools = [this.smoke, this.fire, this.sparks, this.dust, this.debris];
    for (const p of this.pools) scene.add(p.points);
  }

  update(dt: number): void {
    this.now += dt;
    for (const p of this.pools) p.setTime(this.now);
  }

  explosion(x: number, y: number, z: number, scale = 1): void {
    this.fire.spawn(this.now, Math.round(46 * scale), () => ({
      x: x + r(1.2), y: y + 0.4 + Math.random() * 1.2, z: z + r(1.2),
      vx: r(9) * scale, vy: 4 + Math.random() * 9 * scale, vz: r(9) * scale,
      life: 0.45 + Math.random() * 0.5
    }));
    this.sparks.spawn(this.now, Math.round(36 * scale), () => ({
      x, y: y + 0.6, z,
      vx: r(16), vy: 5 + Math.random() * 13, vz: r(16),
      life: 0.5 + Math.random() * 0.6
    }));
    this.debris.spawn(this.now, Math.round(18 * scale), () => ({
      x: x + r(0.8), y: y + 0.7, z: z + r(0.8),
      vx: r(11), vy: 6 + Math.random() * 9, vz: r(11),
      life: 0.9 + Math.random() * 0.7
    }));
    this.smokeColumn(x, y, z, scale);
  }

  smokeColumn(x: number, y: number, z: number, scale = 1): void {
    this.smoke.spawn(this.now, Math.round(26 * scale), () => ({
      x: x + r(1.6), y: y + 0.6 + Math.random() * 2, z: z + r(1.6),
      vx: r(1.6), vy: 2.4 + Math.random() * 3.2, vz: r(1.6),
      life: 1.6 + Math.random() * 1.4
    }));
  }

  /** Continuous damage smoke/fire from a hurt car. */
  carSmoke(x: number, y: number, z: number, burning: boolean): void {
    this.smoke.spawn(this.now, burning ? 3 : 2, () => ({
      x: x + r(0.5), y, z: z + r(0.5),
      vx: r(0.7), vy: 1.6 + Math.random() * 1.4, vz: r(0.7),
      life: 1.2 + Math.random() * 1.1
    }));
    if (burning) {
      this.fire.spawn(this.now, 2, () => ({
        x: x + r(0.45), y: y - 0.1, z: z + r(0.45),
        vx: r(0.5), vy: 1.2 + Math.random() * 1.6, vz: r(0.5),
        life: 0.3 + Math.random() * 0.25
      }));
    }
  }

  impactSparks(x: number, y: number, z: number, nx: number, nz: number): void {
    this.sparks.spawn(this.now, 10, () => ({
      x, y, z,
      vx: nx * 4 + r(4), vy: 1 + Math.random() * 3.5, vz: nz * 4 + r(4),
      life: 0.25 + Math.random() * 0.3
    }));
  }

  bulletSparks(x: number, y: number, z: number): void {
    this.sparks.spawn(this.now, 5, () => ({
      x, y, z,
      vx: r(5), vy: 1 + Math.random() * 4, vz: r(5),
      life: 0.18 + Math.random() * 0.22
    }));
  }

  driftDust(x: number, z: number, intensity: number): void {
    this.dust.spawn(this.now, Math.ceil(2 * intensity), () => ({
      x: x + r(0.8), y: 0.25, z: z + r(0.8),
      vx: r(1.6), vy: 0.7 + Math.random(), vz: r(1.6),
      life: 0.7 + Math.random() * 0.7
    }));
  }

  waterSpray(x: number, z: number): void {
    this.sparks.spawn(this.now, 4, () => ({
      x: x + r(0.3), y: 0.5, z: z + r(0.3),
      vx: r(1.4), vy: 7 + Math.random() * 5, vz: r(1.4),
      life: 0.7 + Math.random() * 0.5
    }));
  }

  missileTrail(x: number, y: number, z: number): void {
    this.smoke.spawn(this.now, 1, () => ({
      x: x + r(0.15), y: y + r(0.15), z: z + r(0.15),
      vx: r(0.5), vy: 0.6 + Math.random() * 0.5, vz: r(0.5),
      life: 0.8 + Math.random() * 0.5
    }));
  }

  muzzleFlash(x: number, y: number, z: number, dx: number, dz: number): void {
    this.fire.spawn(this.now, 2, () => ({
      x: x + dx * 0.4, y, z: z + dz * 0.4,
      vx: dx * 7 + r(1.5), vy: r(1), vz: dz * 7 + r(1.5),
      life: 0.07 + Math.random() * 0.05
    }));
  }

  get time(): number { return this.now; }

  dispose(scene: THREE.Scene): void {
    for (const p of this.pools) {
      scene.remove(p.points);
      p.dispose();
    }
  }
}
