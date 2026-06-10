import * as THREE from 'three';
import { GameRenderer } from '../render/Renderer';
import { PostPipeline } from '../render/PostPipeline';
import { SkyAndLighting } from '../render/SkyAndLighting';
import { ShadowRig } from '../render/ShadowRig';
import { CameraRig } from '../render/CameraRig';
import { PRESETS } from '../render/presets';
import { buildCity, City } from '../world/CityBuilder';
import type { MapData } from '../world/MapFormat';
import { StaticIndex, circleVsAABB } from '../entities/Collisions';
import type { CarPhysics } from '../entities/CarPhysics';
import { PlayerController } from '../entities/PlayerController';
import { TrafficAI } from '../entities/TrafficAI';
import { Pedestrians } from '../entities/Pedestrians';
import { Particles } from '../fx/Particles';
import { Tracers } from '../fx/Tracers';
import { Wrecks } from '../fx/Wrecks';
import { Damage } from '../combat/Damage';
import { Missiles } from '../combat/Missiles';
import { Weapons } from '../combat/Weapons';
import { AudioEngine } from '../audio/AudioEngine';
import { Input } from './Input';
import { Settings } from './Settings';
import { HUD } from '../ui/HUD';
import { saturate } from './math';

const SIM_DT = 1 / 60;

export interface GameCallbacks {
  onPauseChange(paused: boolean): void;
  onQuit(): void;
}

export class Game {
  private gr: GameRenderer;
  private scene = new THREE.Scene();
  private post: PostPipeline;
  private sky: SkyAndLighting;
  private shadowRig: ShadowRig;
  private camRig: CameraRig;
  private city: City;
  private statics: StaticIndex;
  private player: PlayerController;
  private traffic: TrafficAI;
  private peds: Pedestrians;
  private particles: Particles;
  private tracers: Tracers;
  private wrecks: Wrecks;
  private damage: Damage;
  private missiles: Missiles;
  private weapons: Weapons;
  private hud: HUD;

  private running = false;
  private paused = false;
  private accumulator = 0;
  private lastTime = 0;
  private densityTimer = 0;
  private rafId = 0;
  private disposed = false;
  // auto quality suggestion
  private frameSamples = 0;
  private frameAccum = 0;
  private suggested = false;

  constructor(
    canvas: HTMLCanvasElement,
    private settings: Settings,
    map: MapData,
    private input: Input,
    private audio: AudioEngine,
    private callbacks: GameCallbacks
  ) {
    const profile = settings.profile;
    this.gr = new GameRenderer(canvas, profile);
    this.post = new PostPipeline(this.gr.renderer, this.scene, this.gr.camera, profile);
    this.gr.onResize = (w, h) => this.post.resize(w, h);
    this.sky = new SkyAndLighting(this.scene, this.gr.renderer);
    this.shadowRig = new ShadowRig(this.sky.sun, profile.shadowMapSize);
    this.camRig = new CameraRig(this.gr.camera);

    this.city = buildCity(map, this.scene);
    this.statics = new StaticIndex(this.city.staticAABBs, this.city.props.treeColliders, this.city.props.knockables);

    this.hud = new HUD(this.city.minimapLayer, this.city.grid);

    this.particles = new Particles(this.scene);
    this.tracers = new Tracers(this.scene);
    this.wrecks = new Wrecks(this.scene);

    this.player = new PlayerController(this.city.grid, this.statics, {
      onImpact: (sev, x, z, nx, nz) => {
        this.particles.impactSparks(x, 0.5, z, nx, nz);
        this.audio.crash(sev);
        this.camRig.shake(Math.min(0.5, sev * 0.04));
        this.hud.vignettePulse(Math.min(0.7, sev * 0.05));
      },
      onKnockProp: (k, vx, vz) => {
        this.wrecks.knockProp(k, vx, vz);
        this.particles.impactSparks(k.x, 0.7, k.z, 0, 0);
        if (k.kind === 'hydrant') {
          this.hydrants.push({ x: k.x, z: k.z, t: 6 });
        }
        this.audio.crash(4);
        this.damage.propSmashed(k.x, k.z);
      },
      onWrecked: () => {
        this.particles.explosion(this.player.phys.x, 0.7, this.player.phys.z, 1.3);
        this.wrecks.scorch(this.player.phys.x, this.player.phys.z);
        this.audio.explosion();
        this.camRig.shake(1);
        this.hud.showWrecked(true);
      }
    }, this.scene);

    this.traffic = new TrafficAI(this.city.grid, this.city.trafficLights, this.scene, settings.trafficCount);
    this.peds = new Pedestrians(this.city.grid, this.scene, settings.pedCount);

    this.missiles = new Missiles(this.scene, this.particles, this.traffic);
    this.damage = new Damage({
      traffic: this.traffic,
      particles: this.particles,
      wrecks: this.wrecks,
      peds: this.peds,
      player: this.player,
      onScore: ev => this.hud.scoreEvent(ev, this.gr.camera),
      onExplosion: (x, y, z) => {
        const d = Math.hypot(x - this.player.phys.x, z - this.player.phys.z);
        this.audio.explosion(d);
        this.camRig.shake(saturate(1 - d / 60) * 0.8);
      }
    });
    this.missiles.onDetonate = (x, y, z) => {
      this.particles.explosion(x, y, z, 1.2);
      this.wrecks.scorch(x, z);
      this.explodeAt(x, y, z);
    };
    this.weapons = new Weapons({
      player: this.player,
      traffic: this.traffic,
      peds: this.peds,
      damage: this.damage,
      particles: this.particles,
      tracers: this.tracers,
      missiles: this.missiles,
      onShot: () => this.audio.gunshot(),
      onMissileLaunch: () => this.audio.missileLaunch()
    });

    this.peds.onPedDown = (x, z) => {
      this.audio.pedHit();
      this.damage.pedDown(x, z);
    };

    // input bindings
    input.bindKey('KeyC', () => { if (this.running && !this.paused) this.camRig.cycle(); });
    input.bindKey('KeyR', () => {
      if (this.running && !this.paused && this.player.wrecked) {
        this.player.spawn();
        this.hud.showWrecked(false);
        this.camRig.snapBehind(this.player.phys);
      }
    });
    input.bindKey('KeyM', () => {
      const m = this.audio.toggleMute();
      this.settings.muted = m;
      this.settings.save();
      this.hud.toast(m ? 'Muted' : 'Sound on');
    });
    input.bindKey('Tab', () => {
      if (this.running && !this.paused) this.hud.toggleBigMap();
    });
    input.bindKey('Escape', () => {
      if (!this.running) return;
      if (!this.paused && this.hud.bigMapVisible) { this.hud.toggleBigMap(false); return; }
      this.setPaused(!this.paused);
    });

    this.applyPreset();
    this.camRig.snapBehind(this.player.phys);

    if (import.meta.env.DEV) {
      // debug handle for the console / automated verification
      (window as unknown as Record<string, unknown>).__fable = {
        player: this.player, traffic: this.traffic, weapons: this.weapons, damage: this.damage
      };
    }

    // pre-seed traffic around player
    for (let i = 0; i < settings.trafficCount; i++) {
      this.traffic.spawnCar(this.player.phys.x, this.player.phys.z, 25, 160);
    }
    this.traffic.setHeadlights(PRESETS[this.settings.preset].headlightsOn);
  }

  private hydrants: Array<{ x: number; z: number; t: number }> = [];

  private applyPreset(): void {
    const preset = PRESETS[this.settings.preset];
    this.sky.apply(preset);
    this.city.applyPreset(preset);
    this.post.setBloomIntensity(preset.bloomIntensity);
    this.player.setHeadlights(preset.headlightsOn, this.settings.profile.headlightShadow);
    this.traffic.setHeadlights(preset.headlightsOn);
  }

  start(): void {
    this.running = true;
    this.hud.show(true);
    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  setPaused(p: boolean): void {
    if (this.paused === p) return;
    this.paused = p;
    if (p) this.audio.suspend(); else this.audio.resume();
    this.callbacks.onPauseChange(p);
    this.input.releaseAll();
    this.lastTime = performance.now();
  }

  quit(): void {
    this.dispose();
    this.callbacks.onQuit();
  }

  private explodeAt(x: number, y: number, z: number): void {
    void y;
    const d = Math.hypot(x - this.player.phys.x, z - this.player.phys.z);
    this.audio.explosion(d);
    this.camRig.shake(saturate(1 - d / 50));
    for (const car of this.traffic.cars) {
      if (car.state === 'dead') continue;
      const cd = Math.hypot(car.phys.x - x, car.phys.z - z);
      if (cd < 9) this.damage.damageAICar(car, 80 - (cd / 9) * 70, x, z, 8);
    }
    const pd = Math.hypot(this.player.phys.x - x, this.player.phys.z - z);
    if (pd < 9) {
      this.player.damage(40 - (pd / 9) * 30);
      this.hud.vignettePulse(0.6);
    }
    this.peds.blast(x, z, 6.5);
    this.peds.alert(x, z, 35);
    this.traffic.panic(x, z, 30);
    // knock props in radius
    const buf = { boxes: [], circles: [], knock: [] } as Parameters<StaticIndex['query']>[3];
    this.statics.query(x, z, 7, buf);
    for (const k of buf.knock) {
      const dx = k.x - x, dz = k.z - z;
      const kd = Math.hypot(dx, dz) || 1;
      this.wrecks.knockProp(k, (dx / kd) * 8, (dz / kd) * 8);
    }
  }

  private loop = (now: number): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);
    const frameDt = Math.min(0.1, (now - this.lastTime) / 1000);
    this.lastTime = now;

    if (!this.paused) {
      this.accumulator += frameDt;
      let steps = 0;
      while (this.accumulator >= SIM_DT && steps < 4) {
        this.simStep(SIM_DT);
        this.accumulator -= SIM_DT;
        steps++;
      }
      if (steps === 4) this.accumulator = 0; // tab-switch spike: drop the backlog

      // per-frame (render-rate) updates
      this.particles.update(frameDt);
      this.tracers.update(frameDt);
      this.wrecks.update(frameDt);
      this.camRig.update(frameDt, this.player.phys, this.player.phys.nitroActive);
      this.shadowRig.update(this.player.phys.x, this.player.phys.z, this.sky.sunDir);
      this.post.setSpeedFeel(saturate(this.player.phys.speed / 45) * (this.player.phys.nitroActive ? 1 : 0.45));

      const p = this.player.phys;
      this.audio.engine(saturate(Math.abs(p.vF) / p.spec.maxSpeed), this.input.actions.throttle ? 1 : 0, p.nitroActive);
      this.audio.skid(p.drifting);
      if (p.drifting > 0.25) {
        this.particles.driftDust(p.x - p.fwdX * 1.5, p.z - p.fwdZ * 1.5, p.drifting);
      }

      this.hud.update(frameDt, {
        hp: this.player.hp,
        speedKmh: Math.abs(p.vF) * 3.6,
        nitro: p.nitroMeter,
        heat: this.weapons.heat,
        tubes: this.weapons.tubeProgress,
        score: this.damage.score,
        playerX: p.x, playerZ: p.z, playerHeading: p.heading,
        cars: this.traffic.cars,
        locked: this.weapons.locked,
        camera: this.gr.camera
      });

      this.autoQualityProbe(frameDt);
    }

    this.post.render(frameDt);
  };

  private simStep(dt: number): void {
    const p = this.player.phys;
    this.city.trafficLights.update(dt);
    this.player.step(this.input.actions, dt);
    this.traffic.step(dt, p.x, p.z, p);
    this.peds.step(dt, [p, ...this.traffic.cars.filter(c => c.state !== 'dead').map(c => c.phys)], p.x, p.z);
    this.weapons.step(dt, this.input.actions.fireMG, this.input.actions.fireMissile);
    this.missiles.step(dt);
    this.damage.update(dt);

    this.resolveCarPairs();

    // hydrant water sprays
    for (let i = this.hydrants.length - 1; i >= 0; i--) {
      const h = this.hydrants[i];
      h.t -= dt;
      if (h.t <= 0) { this.hydrants.splice(i, 1); continue; }
      this.particles.waterSpray(h.x, h.z);
    }

    // density management 1x/sec
    this.densityTimer -= dt;
    if (this.densityTimer <= 0) {
      this.densityTimer = 1;
      this.traffic.manageDensity(p.x, p.z);
      this.traffic.setHeadlights(PRESETS[this.settings.preset].headlightsOn);
    }
  }

  /** Dynamic car-vs-car collision (player + AI). */
  private resolveCarPairs(): void {
    const cars = this.traffic.cars;
    const all: Array<{ phys: CarPhysics; r: number; ai: number }> = [
      { phys: this.player.phys, r: this.player.radius, ai: -1 }
    ];
    for (let i = 0; i < cars.length; i++) {
      if (cars[i].deadTimer > 7) continue;
      all.push({ phys: cars[i].phys, r: cars[i].radius, ai: i });
    }
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i].phys, b = all[j].phys;
        const dx = b.x - a.x, dz = b.z - a.z;
        const rr = all[i].r + all[j].r + 0.4;
        const d2 = dx * dx + dz * dz;
        if (d2 >= rr * rr || d2 < 1e-6) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d, nz = dz / d;
        const depth = rr - d;
        a.x -= nx * depth / 2; a.z -= nz * depth / 2;
        b.x += nx * depth / 2; b.z += nz * depth / 2;
        const rvx = b.vx - a.vx, rvz = b.vz - a.vz;
        const vn = rvx * nx + rvz * nz;
        if (vn < 0) {
          const imp = -vn * 0.65;
          a.vx -= nx * imp; a.vz -= nz * imp;
          b.vx += nx * imp; b.vz += nz * imp;
          const sev = -vn;
          if (sev > 3.5) {
            const cx = a.x + nx * all[i].r, cz = a.z + nz * all[i].r;
            this.particles.impactSparks(cx, 0.6, cz, nx, nz);
            this.audio.crash(sev);
            if (all[i].ai === -1) {
              this.player.damage(Math.max(0, sev - 6) * 0.9);
              this.hud.vignettePulse(Math.min(0.5, sev * 0.04));
              this.camRig.shake(Math.min(0.4, sev * 0.03));
            }
            for (const idx of [all[i].ai, all[j].ai]) {
              if (idx >= 0) this.damage.damageAICar(cars[idx], Math.max(0, sev - 4) * 1.5, cx, cz, 0);
            }
          }
        }
      }
    }

    // AI cars vs static world (only near the player; they normally stay on roads)
    const buf = { boxes: [], circles: [], knock: [] } as Parameters<StaticIndex['query']>[3];
    for (const car of cars) {
      if (car.state === 'dead' && car.deadTimer > 2) continue;
      const cp = car.phys;
      if (Math.abs(cp.x - this.player.phys.x) > 90 || Math.abs(cp.z - this.player.phys.z) > 90) continue;
      this.statics.query(cp.x, cp.z, car.radius + 1.5, buf);
      for (const b of buf.boxes) {
        const c = circleVsAABB(cp.x, cp.z, car.radius, b);
        if (c.hit) cp.resolveContact(c.nx, c.nz, c.depth, 0.2);
      }
    }
  }

  private autoQualityProbe(dt: number): void {
    if (this.suggested || this.settings.quality === 'low') return;
    this.frameAccum += dt;
    this.frameSamples++;
    if (this.frameAccum >= 5) {
      const avg = this.frameAccum / this.frameSamples;
      if (avg > 0.019) {
        this.hud.toast('Struggling? Try a lower Quality in the menu (Esc → Back to menu)', 6);
      }
      this.suggested = true;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.hud.show(false);
    this.hud.showWrecked(false);
    this.hud.toggleBigMap(false);
    this.audio.skid(0);
    this.audio.engine(0, 0, false);
    this.traffic.dispose();
    this.peds.dispose();
    this.particles.dispose(this.scene);
    this.tracers.dispose(this.scene);
    this.wrecks.dispose();
    this.missiles.dispose();
    this.player.dispose(this.scene);
    this.city.dispose(this.scene);
    this.sky.dispose();
    this.post.dispose();
    this.gr.dispose();
  }
}
