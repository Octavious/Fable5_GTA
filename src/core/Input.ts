export interface Actions {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  handbrake: boolean;
  nitro: boolean;
  fireMG: boolean;
  fireMissile: boolean;
}

type SimpleHandler = () => void;

/** Keyboard + mouse state with action mapping. */
export class Input {
  readonly actions: Actions = {
    throttle: false, brake: false, left: false, right: false,
    handbrake: false, nitro: false, fireMG: false, fireMissile: false
  };

  private keyHandlers = new Map<string, SimpleHandler>();
  private keys = new Set<string>();
  private mgKey = false; private mgMouse = false;
  private msKey = false; private msMouse = false;
  /** Fired on the very first user interaction (for WebAudio unlock). */
  onFirstInteraction: SimpleHandler | null = null;
  private interacted = false;

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    window.addEventListener('blur', () => this.releaseAll());
    window.addEventListener('pointerdown', this.noteInteraction, { capture: true });
    window.addEventListener('keydown', this.noteInteraction, { capture: true });
  }

  /** Register a one-shot handler for a key code (e.g. 'KeyC', 'Escape'). */
  bindKey(code: string, handler: SimpleHandler): void {
    this.keyHandlers.set(code, handler);
  }

  private noteInteraction = () => {
    if (!this.interacted) {
      this.interacted = true;
      this.onFirstInteraction?.();
    }
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.repeat) return;
    this.keys.add(e.code);
    const h = this.keyHandlers.get(e.code);
    if (h) { h(); e.preventDefault(); }
    if (e.code === 'KeyF') this.mgKey = true;
    if (e.code === 'KeyG') this.msKey = true;
    if (e.code === 'Space') e.preventDefault();
    this.refresh();
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
    if (e.code === 'KeyF') this.mgKey = false;
    if (e.code === 'KeyG') this.msKey = false;
    this.refresh();
  };

  private onMouseDown = (e: MouseEvent) => {
    if (e.button === 0) this.mgMouse = true;
    if (e.button === 2) this.msMouse = true;
    this.refresh();
  };

  private onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.mgMouse = false;
    if (e.button === 2) this.msMouse = false;
    this.refresh();
  };

  private refresh(): void {
    const k = this.keys, a = this.actions;
    a.throttle = k.has('KeyW') || k.has('ArrowUp');
    a.brake = k.has('KeyS') || k.has('ArrowDown');
    a.left = k.has('KeyA') || k.has('ArrowLeft');
    a.right = k.has('KeyD') || k.has('ArrowRight');
    a.handbrake = k.has('Space');
    a.nitro = k.has('ShiftLeft') || k.has('ShiftRight');
    a.fireMG = this.mgKey || this.mgMouse;
    a.fireMissile = this.msKey || this.msMouse;
  }

  releaseAll(): void {
    this.keys.clear();
    this.mgKey = this.mgMouse = this.msKey = this.msMouse = false;
    this.refresh();
  }
}
