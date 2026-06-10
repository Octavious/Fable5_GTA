import { importFromOsm, OsmImportResult } from '../world/OsmImport';
import type { MapData } from '../world/MapFormat';

/** Menu panel: import a real neighborhood from OpenStreetMap. */
export class OsmPanel {
  private queryEl = document.getElementById('osm-query') as HTMLInputElement;
  private sizeEl = document.getElementById('osm-size') as HTMLSelectElement;
  private importBtn = document.getElementById('btn-osm-import') as HTMLButtonElement;
  private statusEl = document.getElementById('osm-status')!;
  private resultEl = document.getElementById('osm-result')!;
  private thumbEl = document.getElementById('osm-thumb') as HTMLCanvasElement;
  private result: OsmImportResult | null = null;
  private busy = false;

  constructor(
    private drawThumb: (canvas: HTMLCanvasElement, map: MapData) => void,
    private onPlay: (map: MapData) => void
  ) {
    this.importBtn.addEventListener('click', () => this.import());
    this.queryEl.addEventListener('keydown', e => {
      if (e.key === 'Enter') this.import();
      e.stopPropagation(); // don't trigger game key bindings while typing
    });

    document.getElementById('btn-osm-play')!.addEventListener('click', () => {
      if (this.result) this.onPlay(this.result.map);
    });
    document.getElementById('btn-osm-save')!.addEventListener('click', () => {
      if (!this.result) return;
      const blob = new Blob([this.result.json], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = this.result.map.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.json';
      a.click();
      URL.revokeObjectURL(a.href);
    });
  }

  private async import(): Promise<void> {
    const query = this.queryEl.value.trim();
    if (!query || this.busy) {
      if (!query) this.setStatus('Type a place name first.', true);
      return;
    }
    this.busy = true;
    this.importBtn.disabled = true;
    this.resultEl.classList.add('hidden');
    this.result = null;
    try {
      const size = Number(this.sizeEl.value);
      this.result = await importFromOsm(query, size, msg => this.setStatus(msg, false));
      const m = this.result.map;
      this.setStatus(`✓ ${m.name} — ${m.roadCells.length} street tiles`, false, true);
      this.drawThumb(this.thumbEl, m);
      this.resultEl.classList.remove('hidden');
    } catch (e) {
      this.setStatus((e as Error).message, true);
    } finally {
      this.busy = false;
      this.importBtn.disabled = false;
    }
  }

  private setStatus(msg: string, isError: boolean, isOk = false): void {
    this.statusEl.textContent = msg;
    this.statusEl.className = isError ? 'osm-err' : isOk ? 'osm-ok' : 'osm-progress';
  }
}
