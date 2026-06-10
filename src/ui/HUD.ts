import * as THREE from 'three';
import type { AICar } from '../entities/TrafficAI';
import type { ScoreEvent } from '../combat/Damage';
import type { Grid } from '../world/MapFormat';
import { TILE_SIZE } from '../world/MapFormat';
import { clamp } from '../core/math';

export interface HudSnapshot {
  hp: number;
  speedKmh: number;
  nitro: number;
  heat: number;
  tubes: number[];
  score: number;
  playerX: number; playerZ: number; playerHeading: number;
  cars: AICar[];
  locked: AICar | null;
  camera: THREE.PerspectiveCamera;
}

const _v = new THREE.Vector3();

export class HUD {
  private root = document.getElementById('hud')!;
  private hpBar = document.getElementById('hp-bar')!;
  private nitroBar = document.getElementById('nitro-bar')!;
  private heatBar = document.getElementById('heat-bar')!;
  private speedNum = document.getElementById('speed-num')!;
  private scoreVal = document.getElementById('score-val')!;
  private missilePips = document.getElementById('missile-pips')!;
  private comboFlair = document.getElementById('combo-flair')!;
  private toasts = document.getElementById('toasts')!;
  private popups = document.getElementById('popups')!;
  private vignette = document.getElementById('vignette-dmg')!;
  private wreckedEl = document.getElementById('wrecked')!;
  private lockEl = document.getElementById('lock-diamond')!;
  private minimap = (document.getElementById('minimap') as HTMLCanvasElement).getContext('2d')!;
  private bigmapRoot = document.getElementById('bigmap')!;
  private bigmapCanvas = document.getElementById('bigmap-canvas') as HTMLCanvasElement;
  private bigmapCtx = this.bigmapCanvas.getContext('2d')!;
  private bigMapOpen = false;

  private vignetteLevel = 0;
  private displayScore = 0;
  private uiTimer = 0;
  private comboTimer = 0;

  constructor(private mapLayer: HTMLCanvasElement, private grid: Grid) {}

  show(on: boolean): void {
    this.root.classList.toggle('hidden', !on);
  }

  get bigMapVisible(): boolean {
    return this.bigMapOpen;
  }

  toggleBigMap(on = !this.bigMapOpen): void {
    this.bigMapOpen = on;
    this.bigmapRoot.classList.toggle('hidden', !on);
  }

  showWrecked(on: boolean): void {
    this.wreckedEl.classList.toggle('hidden', !on);
  }

  toast(text: string, seconds = 3): void {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = text;
    this.toasts.appendChild(el);
    while (this.toasts.children.length > 4) this.toasts.firstChild!.remove();
    setTimeout(() => el.remove(), seconds * 1000);
  }

  vignettePulse(strength: number): void {
    this.vignetteLevel = Math.min(1, this.vignetteLevel + strength);
  }

  scoreEvent(ev: ScoreEvent, camera: THREE.PerspectiveCamera): void {
    if (!ev.label && Math.abs(ev.points) < 20) {
      // tiny prop points: no popup spam
      return;
    }
    _v.set(ev.x, 1.5, ev.z).project(camera);
    if (_v.z > 1) return;
    const el = document.createElement('div');
    el.className = 'popup ' + (ev.points >= 0 ? 'pos' : 'neg');
    el.textContent = `${ev.points >= 0 ? '+' : ''}${ev.points}${ev.label ? ' ' + ev.label : ''}`;
    el.style.left = `${(_v.x * 0.5 + 0.5) * 100}%`;
    el.style.top = `${(-_v.y * 0.5 + 0.5) * 100}%`;
    this.popups.appendChild(el);
    setTimeout(() => el.remove(), 1300);

    if (ev.combo > 1 && ev.points > 0) {
      this.comboFlair.textContent = `COMBO ×${ev.combo}`;
      this.comboFlair.classList.remove('hidden');
      this.comboFlair.classList.remove('pulse');
      void (this.comboFlair as HTMLElement).offsetWidth; // restart animation
      this.comboFlair.classList.add('pulse');
      this.comboTimer = 2.4;
    }
  }

  update(dt: number, s: HudSnapshot): void {
    // vignette decays continuously; keeps pulsing while near death
    const lowHp = s.hp < 25 && s.hp > 0;
    this.vignetteLevel = Math.max(lowHp ? 0.22 + Math.sin(performance.now() * 0.006) * 0.1 : 0, this.vignetteLevel - dt * 1.4);
    (this.vignette as HTMLElement).style.opacity = String(clamp(this.vignetteLevel, 0, 0.85));

    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.comboFlair.classList.add('hidden');
    }

    // throttle DOM text updates to ~10 Hz
    this.uiTimer -= dt;
    const updateText = this.uiTimer <= 0;
    if (updateText) this.uiTimer = 0.1;

    if (updateText) {
      this.speedNum.textContent = String(Math.round(s.speedKmh));
      (this.hpBar as HTMLElement).style.width = `${s.hp}%`;
      (this.hpBar as HTMLElement).style.background = s.hp > 50 ? 'var(--accent)' : s.hp > 25 ? '#f2a900' : '#e3441a';
      (this.nitroBar as HTMLElement).style.width = `${s.nitro * 100}%`;
      (this.heatBar as HTMLElement).style.width = `${s.heat * 100}%`;
      (this.heatBar as HTMLElement).style.background = s.heat > 0.85 ? '#e3441a' : '#7df9ff';

      this.missilePips.innerHTML = s.tubes
        .map(t => `<span class="pip ${t >= 1 ? 'ready' : ''}" style="--p:${Math.round(t * 100)}%"></span>`)
        .join('');

      // count-up score
      if (this.displayScore !== Math.round(s.score)) {
        const diff = s.score - this.displayScore;
        this.displayScore += Math.abs(diff) < 3 ? diff : Math.sign(diff) * Math.max(3, Math.abs(diff) * 0.3);
        this.displayScore = Math.round(this.displayScore);
        this.scoreVal.textContent = String(this.displayScore);
      }
    }

    // lock diamond
    if (s.locked) {
      _v.set(s.locked.phys.x, 1.2, s.locked.phys.z).project(s.camera);
      if (_v.z < 1 && Math.abs(_v.x) < 1 && Math.abs(_v.y) < 1) {
        this.lockEl.classList.remove('hidden');
        this.lockEl.style.left = `${(_v.x * 0.5 + 0.5) * 100}%`;
        this.lockEl.style.top = `${(-_v.y * 0.5 + 0.5) * 100}%`;
      } else {
        this.lockEl.classList.add('hidden');
      }
    } else {
      this.lockEl.classList.add('hidden');
    }

    this.drawMinimap(s);
    if (this.bigMapOpen) this.drawBigMap(s);
  }

  /** Fullscreen north-up city map with the player's car marked. */
  private drawBigMap(s: HudSnapshot): void {
    const size = Math.round(Math.min(window.innerWidth, window.innerHeight) * 0.82);
    if (this.bigmapCanvas.width !== size) {
      this.bigmapCanvas.width = size;
      this.bigmapCanvas.height = size;
    }
    const ctx = this.bigmapCtx;
    ctx.clearRect(0, 0, size, size);

    // fit the whole map layer, preserving aspect
    const mw = this.mapLayer.width, mh = this.mapLayer.height;
    const fit = Math.min(size / mw, size / mh);
    const ox = (size - mw * fit) / 2, oy = (size - mh * fit) / 2;
    ctx.drawImage(this.mapLayer, ox, oy, mw * fit, mh * fit);

    const ppm = (8 / TILE_SIZE) * fit; // map layer is 8 px per tile
    const toX = (wx: number) => ox + (wx + (this.grid.map.cols / 2) * TILE_SIZE) * ppm;
    const toY = (wz: number) => oy + (wz + (this.grid.map.rows / 2) * TILE_SIZE) * ppm;

    for (const car of s.cars) {
      ctx.fillStyle = car.state === 'dead' ? '#444' : car === s.locked ? '#ffd23a' : '#e04a3a';
      ctx.fillRect(toX(car.phys.x) - 2.5, toY(car.phys.z) - 2.5, 5, 5);
    }

    // player: pulsing ring + heading arrow
    const px = toX(s.playerX), py = toY(s.playerZ);
    const pulse = 11 + Math.sin(performance.now() * 0.005) * 3;
    ctx.strokeStyle = 'rgba(125,249,255,0.6)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, py, pulse, 0, Math.PI * 2);
    ctx.stroke();

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(Math.PI - s.playerHeading); // same convention as the minimap, map stays north-up
    ctx.fillStyle = '#7df9ff';
    ctx.shadowColor = 'rgba(125,249,255,0.8)';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(6.5, 8);
    ctx.lineTo(0, 4.5);
    ctx.lineTo(-6.5, 8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawMinimap(s: HudSnapshot): void {
    const ctx = this.minimap;
    const W = 220, H = 220;
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    // circular clip
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = 'rgba(10,12,16,0.88)';
    ctx.fillRect(0, 0, W, H);

    // map layer: 8 px per tile => px-per-meter
    const ppm = 8 / TILE_SIZE;
    const viewScale = 1.5; // zoom
    ctx.translate(W / 2, H / 2);
    ctx.rotate(-Math.PI + s.playerHeading); // rotate so player heading points up
    ctx.scale(viewScale, viewScale);
    const px = (s.playerX + (this.grid.map.cols / 2) * TILE_SIZE) * ppm;
    const pz = (s.playerZ + (this.grid.map.rows / 2) * TILE_SIZE) * ppm;
    ctx.drawImage(this.mapLayer, -px, -pz);

    // car blips
    for (const car of s.cars) {
      const cx = (car.phys.x + (this.grid.map.cols / 2) * TILE_SIZE) * ppm - px;
      const cz = (car.phys.z + (this.grid.map.rows / 2) * TILE_SIZE) * ppm - pz;
      ctx.fillStyle = car.state === 'dead' ? '#444' : car === s.locked ? '#ffd23a' : '#e04a3a';
      ctx.fillRect(cx - 1.6, cz - 1.6, 3.2, 3.2);
    }
    ctx.restore();

    // player wedge (always center, pointing up)
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.fillStyle = '#7df9ff';
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(4.5, 5);
    ctx.lineTo(-4.5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // ring
    ctx.strokeStyle = 'rgba(125,249,255,0.5)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2);
    ctx.stroke();
  }
}
