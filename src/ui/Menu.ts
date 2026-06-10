import { MapData, parseMapFile, isRoadChar } from '../world/MapFormat';
import type { Settings, Quality, PresetName } from '../core/Settings';
import { MapGuide } from './MapGuide';
import { OsmPanel } from './OsmPanel';

interface BuiltinEntry {
  file: string;
  map: MapData;
}

export class Menu {
  private root = document.getElementById('menu')!;
  private cardsEl = document.getElementById('map-cards')!;
  private guide = new MapGuide();
  onPlay: ((map: MapData) => void) | null = null;

  constructor(private settings: Settings) {
    // settings selects
    const q = document.getElementById('opt-quality') as HTMLSelectElement;
    const p = document.getElementById('opt-preset') as HTMLSelectElement;
    const t = document.getElementById('opt-traffic') as HTMLSelectElement;
    const d = document.getElementById('opt-peds') as HTMLSelectElement;
    q.value = settings.quality;
    p.value = settings.preset;
    t.value = String(settings.trafficCount);
    d.value = String(settings.pedCount);
    q.addEventListener('change', () => { settings.quality = q.value as Quality; settings.save(); });
    p.addEventListener('change', () => { settings.preset = p.value as PresetName; settings.save(); });
    t.addEventListener('change', () => { settings.trafficCount = Number(t.value); settings.save(); });
    d.addEventListener('change', () => { settings.pedCount = Number(d.value); settings.save(); });

    // custom map loading
    const fileInput = document.getElementById('map-file') as HTMLInputElement;
    document.getElementById('btn-load-map')!.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      fileInput.value = '';
      const reader = new FileReader();
      reader.onload = () => {
        const res = parseMapFile(String(reader.result));
        if (res.ok && res.map) {
          this.play(res.map);
        } else {
          this.showError(res.errors.map(e => e.message).slice(0, 4).join('\n'));
        }
      };
      reader.readAsText(file);
    });

    document.getElementById('btn-map-guide')!.addEventListener('click', () => this.guide.show(true));

    new OsmPanel(
      (canvas, map) => this.drawThumb(canvas, map),
      map => this.play(map)
    );
  }

  async loadBuiltins(): Promise<void> {
    const files = ['downtown.json', 'suburbs.json', 'industrial.json'];
    const entries: BuiltinEntry[] = [];
    for (const file of files) {
      try {
        const res = await fetch(`maps/${file}`);
        const text = await res.text();
        const parsed = parseMapFile(text);
        if (parsed.ok && parsed.map) entries.push({ file, map: parsed.map });
        else console.warn(`Built-in map ${file} failed validation`, parsed.errors);
      } catch (e) {
        console.warn(`Could not load maps/${file}`, e);
      }
    }
    this.cardsEl.innerHTML = '';
    for (const entry of entries) {
      this.cardsEl.appendChild(this.makeCard(entry.map));
    }
    if (!entries.length) {
      this.cardsEl.innerHTML = '<p class="hint">Built-in maps failed to load — use a custom map file instead.</p>';
    }
  }

  private makeCard(map: MapData): HTMLElement {
    const card = document.createElement('button');
    card.className = 'map-card';
    const canvas = document.createElement('canvas');
    canvas.width = 180; canvas.height = 120;
    this.drawThumb(canvas, map);
    const title = document.createElement('div');
    title.className = 'map-card-title';
    title.textContent = map.name;
    const sub = document.createElement('div');
    sub.className = 'map-card-sub';
    sub.textContent = `${map.cols}×${map.rows} tiles · ${map.roadCells.length} streets`;
    card.append(canvas, title, sub);
    card.addEventListener('click', () => this.play(map));
    return card;
  }

  private drawThumb(canvas: HTMLCanvasElement, map: MapData): void {
    const ctx = canvas.getContext('2d')!;
    const s = Math.min(canvas.width / map.cols, canvas.height / map.rows);
    const ox = (canvas.width - map.cols * s) / 2;
    const oy = (canvas.height - map.rows * s) / 2;
    ctx.fillStyle = '#0d0f13';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let r = 0; r < map.rows; r++) {
      for (let c = 0; c < map.cols; c++) {
        const ch = map.grid[r][c];
        if (isRoadChar(ch)) ctx.fillStyle = '#67707d';
        else if (ch === '~') ctx.fillStyle = '#1d3a52';
        else if (ch === 'B') ctx.fillStyle = '#3d4250';
        else if (ch === 'b') ctx.fillStyle = '#343843';
        else if (ch === 'P' || ch === '.') ctx.fillStyle = '#2a3a22';
        else ctx.fillStyle = '#23262c';
        ctx.fillRect(ox + c * s, oy + r * s, Math.ceil(s), Math.ceil(s));
      }
    }
  }

  private play(map: MapData): void {
    if (map.preset) {
      this.settings.preset = map.preset;
      (document.getElementById('opt-preset') as HTMLSelectElement).value = map.preset;
    }
    this.onPlay?.(map);
  }

  private showError(message: string): void {
    let el = this.root.querySelector('.menu-error') as HTMLElement;
    if (!el) {
      el = document.createElement('div');
      el.className = 'menu-error';
      this.root.querySelector('.menu-content')!.prepend(el);
    }
    el.textContent = message;
    el.classList.remove('fade');
    void el.offsetWidth;
    el.classList.add('fade');
  }

  show(on: boolean): void {
    this.root.classList.toggle('hidden', !on);
  }
}
