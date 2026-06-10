import './styles/main.css';
import './styles/menu.css';
import './styles/hud.css';
import { Settings } from './core/Settings';
import { Input } from './core/Input';
import { Game } from './core/Game';
import { Menu } from './ui/Menu';
import { AudioEngine } from './audio/AudioEngine';
import type { MapData } from './world/MapFormat';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const settings = Settings.load();
const input = new Input(canvas);
const audio = new AudioEngine();
audio.setMuted(settings.muted);
input.onFirstInteraction = () => audio.init();

const menu = new Menu(settings);
const pauseEl = document.getElementById('pause')!;
const loadingEl = document.getElementById('loading')!;

let game: Game | null = null;

menu.onPlay = (map: MapData) => {
  menu.show(false);
  loadingEl.classList.remove('hidden');
  audio.init(); // user gesture: safe to create/resume AudioContext

  // let the loading screen paint before the (heavy) city build
  requestAnimationFrame(() => requestAnimationFrame(() => {
    game = new Game(canvas, settings, map, input, audio, {
      onPauseChange: paused => pauseEl.classList.toggle('hidden', !paused),
      onQuit: () => {
        game = null;
        pauseEl.classList.add('hidden');
        menu.show(true);
      }
    });
    loadingEl.classList.add('hidden');
    game.start();
  }));
};

document.getElementById('btn-resume')!.addEventListener('click', () => game?.setPaused(false));
document.getElementById('btn-quit')!.addEventListener('click', () => game?.quit());

menu.loadBuiltins();
