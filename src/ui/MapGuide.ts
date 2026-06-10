import { TILE_DOCS, EXAMPLE_MAP_JSON, parseMapFile } from '../world/MapFormat';

/** In-app map format docs + live paste validator (shares the real validator). */
export class MapGuide {
  private root = document.getElementById('map-guide')!;

  constructor() {
    document.getElementById('guide-example')!.textContent = EXAMPLE_MAP_JSON;

    const table = document.getElementById('guide-tiles')!;
    table.innerHTML = '<tr><th>Tile</th><th>Name</th><th>Meaning</th></tr>' + TILE_DOCS
      .map(t => `<tr><td><code>${t.char}</code></td><td>${t.name}</td><td>${t.desc}</td></tr>`)
      .join('');

    const paste = document.getElementById('guide-paste') as HTMLTextAreaElement;
    const result = document.getElementById('guide-result')!;
    paste.addEventListener('input', () => {
      const text = paste.value.trim();
      if (!text) { result.innerHTML = ''; return; }
      const res = parseMapFile(text);
      if (res.ok) {
        result.innerHTML = `<div class="ok">✓ Valid map: <b>${res.map!.name}</b> — ${res.map!.cols}×${res.map!.rows} tiles, ${res.map!.roadCells.length} road tiles.</div>`;
      } else {
        result.innerHTML = res.errors.slice(0, 6)
          .map(e => `<div class="err">✗ ${e.message}</div>`)
          .join('');
      }
    });

    document.getElementById('btn-close-guide')!.addEventListener('click', () => this.show(false));
  }

  show(on: boolean): void {
    this.root.classList.toggle('hidden', !on);
  }
}
