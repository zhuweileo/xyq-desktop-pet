import type { PadPoint } from './trackpad';
import { KuroCatEngine, type KeyboardOrientation } from './catEngine';
import { catAudio } from './audio';
import {
  AgentCompanionController,
  computeAgentBubbleAnchor,
  type AgentCompanionEvent,
} from './agentCompanion';
import { applyPetInteraction, type PetInteractionEvent } from './petInteraction';
import { DEFAULT_BUILTIN_CATS, type CatSkinConfig } from './catSkins';
import { DEFAULT_CHARACTER_ID } from './gameCharacters';
import { isKeyboardLayoutId, normalizeKeyboardLayout, type KeyboardLayoutId } from './keyboardLayout';
import { setActiveLocale } from './i18n';
import type { GamepadInputState } from './gamepadTypes';

type LiveChromaColor = 'blue' | 'green' | 'magenta';

const CHROMA_HEX_MAP: Record<LiveChromaColor, string> = {
  blue: '#0047ff',
  green: '#00b140',
  magenta: '#ff00ff',
};

function parseChromaColor(raw: string | null | undefined): LiveChromaColor | null {
  const norm = raw?.trim().toLowerCase();
  if (norm === 'blue' || norm === 'green' || norm === 'magenta') {
    return norm;
  }
  return null;
}

interface ObsAppSettings {
  scale?: number;
  showKeyBubbles?: boolean;
  catBreed?: string;
  keyboardLayout?: KeyboardLayoutId;
  trackpadEnabled?: boolean;
  whiteKeyboard?: boolean;
  keyboardOrientation?: KeyboardOrientation;
  tabletMode?: 'auto' | 'mouse' | 'tablet';
  gamepadMode?: 'auto' | 'off' | 'on';
  liveChromaColor?: LiveChromaColor;
  eyeGazeMode?: 'screen' | 'window';
  language?: string;
}

type InputEvent =
  | { kind: 'keyDown'; vk: number; scan: number; repeat: boolean }
  | { kind: 'keyUp'; vk: number; scan: number }
  | { kind: 'trackpad'; points: PadPoint[] }
  | { kind: 'mouseDown'; button: string; point?: PadPoint }
  | { kind: 'mouseUp'; button: string }
  | { kind: 'mouseWheel'; delta: number }
  | { kind: 'mouseMove'; x: number; y: number; nx: number; ny: number }
  | { kind: 'privacyTyping' };

interface ObsStateSnapshot {
  settings?: ObsAppSettings;
  resolvedLocale?: string;
  cats?: CatSkinConfig[];
  privacy?: boolean;
  gameActive?: boolean;
  tabletActive?: boolean;
  gamepadActive?: boolean;
}

const canvas = document.getElementById('obs-canvas') as HTMLCanvasElement;
const liveToolbarEl = document.getElementById('live-toolbar') as HTMLDivElement | null;
const liveCloseBtnEl = document.getElementById('live-close-btn') as HTMLButtonElement | null;
const liveSwatchButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>('#live-toolbar [data-chroma]'),
);
const agentBubbleEl = document.getElementById('agent-bubble') as HTMLDivElement | null;
const engine = new KuroCatEngine(canvas);

let lastPadPoints: readonly PadPoint[] = [];
let privacyActive = false;
let gameActive = false;
let gpuEcoActive = false;
let tabletActive = false;
let gamepadActive = false;

function syncObsAgentBubbleLayout(): void {
  if (!agentBubbleEl) return;
  const peek = engine.getPeekEdge();
  agentBubbleEl.dataset.peek = peek;
  const stageH = Math.max(1, window.innerHeight);
  const breedId = overrideBreed || currentSettings.catBreed || DEFAULT_CHARACTER_ID;
  const anchor = computeAgentBubbleAnchor({
    stageHeight: stageH,
    peekEdge: peek,
    is3D: false,
    keyboardLayout: overrideLayout || normalizeKeyboardLayout(currentSettings.keyboardLayout),
    headphonesOn: false,
    catBreed: breedId,
  });
  const visible =
    !agentBubbleEl.classList.contains('hidden') && obsAgentCompanion.getActiveSessionCount() > 0;
  const stackH = visible ? agentBubbleEl.offsetHeight : 0;
  const maxSafeBottom = Math.max(0, Math.floor(stageH - stackH - 6));
  const finalBottom = visible
    ? Math.min(anchor.desiredBottomPx, maxSafeBottom)
    : anchor.desiredBottomPx;
  agentBubbleEl.style.setProperty('--agent-bubble-bottom', `${finalBottom}px`);
}

const obsAgentCompanion = new AgentCompanionController({
  bubbleEl: agentBubbleEl,
  getTarget: () => engine,
  is3DTarget: () => false,
  allowSound: () => false,
  onLayoutChange: () => requestAnimationFrame(syncObsAgentBubbleLayout),
});
window.addEventListener('resize', () => requestAnimationFrame(syncObsAgentBubbleLayout));

// Mute audio inside OBS Browser Source and Live Companion Capture Window so sounds never double-play on stream
catAudio.setEnabled(false);
catAudio.setTypingSoundEnabled(false);

const params = new URLSearchParams(window.location.search);
const isLiveMode = params.get('live') === '1' || params.get('live') === 'true';
const isTauriRuntime = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const overrideBg = parseChromaColor(params.get('bg'));
const overrideBreed = params.get('breed')?.trim() || null;
const overrideLang: string | null = params.get('lang')?.trim() || null;
const overrideTabletRaw = params.get('tablet')?.trim().toLowerCase() || null;
const overrideTablet: 'auto' | 'mouse' | 'tablet' | null =
  overrideTabletRaw === 'auto' || overrideTabletRaw === 'mouse' || overrideTabletRaw === 'tablet'
    ? overrideTabletRaw
    : null;
const overrideGamepadRaw = params.get('gamepad')?.trim().toLowerCase() || null;
const overrideGamepad: 'auto' | 'off' | 'on' | null =
  overrideGamepadRaw === 'auto' || overrideGamepadRaw === 'off' || overrideGamepadRaw === 'on'
    ? overrideGamepadRaw
    : null;
const overrideLayoutRaw = params.get('layout');
const overrideLayout: KeyboardLayoutId | null = isKeyboardLayoutId(overrideLayoutRaw)
  ? overrideLayoutRaw
  : null;
const overrideOrient = params.get('orient') === 'viewer' ? 'viewer' : params.get('orient') === 'cat' ? 'cat' : null;
const overrideBubbles = params.has('bubbles') ? params.get('bubbles') !== '0' && params.get('bubbles') !== 'false' : null;
const rawScaleParam = params.get('scale');
const overrideScale =
  rawScaleParam !== null && Number.isFinite(Number(rawScaleParam))
    ? Math.max(0.2, Math.min(2.0, Number(rawScaleParam)))
    : null;

let activeChromaColor: LiveChromaColor = overrideBg ?? 'blue';
let hasLocalChromaOverride = overrideBg !== null;
let fullSettings: Record<string, unknown> | null = null;
let settingsPatchSeq = 0;

let tauriInvokeFn: (<T>(cmd: string, args?: Record<string, unknown>) => Promise<T>) | null = null;
let tauriCloseFallbackFn: (() => Promise<void>) | null = null;
let resolveTauriInit!: () => void;
const tauriInitPromise = new Promise<void>((resolve) => {
  resolveTauriInit = resolve;
});

let catList: CatSkinConfig[] = [...DEFAULT_BUILTIN_CATS];
let resolvedObsLocale: string | null = null;
let currentSettings: ObsAppSettings = {
  scale: 1,
  showKeyBubbles: true,
  catBreed: DEFAULT_CHARACTER_ID,
  keyboardLayout: '65',
  keyboardOrientation: 'cat',
  tabletMode: 'auto',
  gamepadMode: 'auto',
  liveChromaColor: 'blue',
  language: 'auto',
};

function getActiveChromaHex(): string | null {
  if (isLiveMode) {
    return CHROMA_HEX_MAP[activeChromaColor];
  }
  if (overrideBg) {
    return CHROMA_HEX_MAP[overrideBg];
  }
  return null;
}

function syncChromaAppearance(): void {
  const chromaHex = getActiveChromaHex();
  const pageBg = chromaHex ?? 'transparent';
  document.documentElement.style.background = pageBg;
  document.body.style.background = pageBg;

  engine.setChromaKeyBg(chromaHex);

  if (isLiveMode) {
    for (const btn of liveSwatchButtons) {
      const isActive = btn.dataset.chroma === activeChromaColor;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }
  }
}

async function persistLiveChromaColor(nextColor: LiveChromaColor): Promise<void> {
  if (!isLiveMode || !isTauriRuntime) return;
  const seq = ++settingsPatchSeq;
  await tauriInitPromise;
  if (!tauriInvokeFn) return;
  try {
    let base = fullSettings;
    if (!base) {
      base = await tauriInvokeFn<Record<string, unknown>>('get_settings');
      fullSettings = { ...base };
    }
    const patchPayload = { ...base, liveChromaColor: nextColor };
    const updated = await tauriInvokeFn<ObsAppSettings & Record<string, unknown>>('update_settings', {
      patch: patchPayload,
    });
    if (seq !== settingsPatchSeq) return;
    if (updated && typeof updated === 'object') {
      fullSettings = { ...updated };
      currentSettings = { ...currentSettings, ...updated };
      const persistedColor = parseChromaColor(updated.liveChromaColor);
      if (persistedColor) {
        activeChromaColor = persistedColor;
      }
      applyState();
    }
  } catch (err) {
    console.warn('[KuroCat Live] Failed to persist chroma color:', err);
  }
}

function setupLiveModeUI(): void {
  if (!isLiveMode) return;
  document.title = '梦幻桌宠 Live';
  document.body.classList.add('live-mode');
  liveToolbarEl?.classList.remove('hidden');

  window.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
  });

  for (const btn of liveSwatchButtons) {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const nextColor = parseChromaColor(btn.dataset.chroma);
      if (!nextColor) return;
      activeChromaColor = nextColor;
      hasLocalChromaOverride = true;
      currentSettings = { ...currentSettings, liveChromaColor: nextColor };
      syncChromaAppearance();
      btn.blur();
      if (isTauriRuntime) {
        void persistLiveChromaColor(nextColor);
      }
    });
  }

  liveCloseBtnEl?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    liveCloseBtnEl.blur();
    if (isTauriRuntime) {
      const doClose = () => {
        if (tauriInvokeFn) {
          void tauriInvokeFn('close_live_capture_window').catch(() => {
            void tauriCloseFallbackFn?.().catch(() => {});
          });
        } else {
          void tauriCloseFallbackFn?.().catch(() => {});
        }
      };
      if (tauriInvokeFn) {
        doClose();
      } else {
        void tauriInitPromise.then(doClose);
      }
    } else {
      window.close();
    }
  });
}

function computeObsTabletOn(): boolean {
  const tm =
    overrideTablet ||
    (currentSettings.tabletMode === 'mouse' || currentSettings.tabletMode === 'tablet'
      ? currentSettings.tabletMode
      : 'auto');
  if (tm === 'tablet') return true;
  if (tm === 'mouse') return false;
  return tabletActive;
}

function computeObsGamepadOn(): boolean {
  const gm =
    overrideGamepad ||
    (currentSettings.gamepadMode === 'off' || currentSettings.gamepadMode === 'on'
      ? currentSettings.gamepadMode
      : 'auto');
  if (gm === 'on') return true;
  if (gm === 'off') return false;
  return gamepadActive;
}

function applyState(): void {
  const breedId = overrideBreed || currentSettings.catBreed || DEFAULT_CHARACTER_ID;
  const activeCat = catList.find((c) => c.id === breedId) ?? catList[0];
  const layout: KeyboardLayoutId =
    overrideLayout || normalizeKeyboardLayout(currentSettings.keyboardLayout);
  const orient: KeyboardOrientation =
    overrideOrient || (currentSettings.keyboardOrientation === 'viewer' ? 'viewer' : 'cat');
  const showBubbles =
    overrideBubbles !== null ? overrideBubbles : currentSettings.showKeyBubbles !== false;

  setActiveLocale(overrideLang || currentSettings.language, resolvedObsLocale);
  engine.syncPrivacyLabel();

  syncChromaAppearance();
  engine.showKeyBubbles = showBubbles;
  const nextObsId = activeCat?.id || DEFAULT_CHARACTER_ID;
  engine.setCatAppearance(nextObsId, activeCat);

  engine.setTabletActive(computeObsTabletOn());
  engine.setGamepadActive(computeObsGamepadOn());
  if (!currentSettings.trackpadEnabled) lastPadPoints = [];
  engine.setTrackpad(currentSettings.trackpadEnabled === true);
  engine.onTrackpad(lastPadPoints);
  engine.setKeyboardConfig(layout, orient, currentSettings.whiteKeyboard === true);
  engine.setEyeGazeMode(currentSettings.eyeGazeMode === 'window' ? 'window' : 'screen');
  engine.setRenderScale(overrideScale ?? 1.0);
  engine.setGameActive(gameActive || gpuEcoActive);
  requestAnimationFrame(syncObsAgentBubbleLayout);
}

function handleInput(p: InputEvent): void {
  switch (p.kind) {
    case 'keyDown':
      obsAgentCompanion.notifyRealUserInput();
      engine.onKeyDown(p.vk, p.repeat);
      break;
    case 'keyUp':
      engine.onKeyUp(p.vk);
      break;
    case 'mouseMove':
      engine.onGlobalMouseMove(p.nx, p.ny);
      if (currentSettings.eyeGazeMode === 'window') {
        engine.onWindowCursor(p.nx, p.ny, false);
      }
      break;
    case 'trackpad':
      lastPadPoints = p.points;
      engine.onTrackpad(p.points);
      break;
    case 'mouseDown':
      engine.onMouseDown(p.button, p.point);
      break;
    case 'mouseUp':
      engine.onMouseUp(p.button);
      break;
    case 'mouseWheel':
      engine.onMouseWheel(p.delta);
      break;
    case 'privacyTyping':
      engine.onPrivacyTyping();
      break;
  }
}

async function connectTauriLive(): Promise<void> {
  try {
    const [{ invoke }, { listen }, { getCurrentWindow }] = await Promise.all([
      import('@tauri-apps/api/core'),
      import('@tauri-apps/api/event'),
      import('@tauri-apps/api/window'),
    ]);

    const currentWin = getCurrentWindow();
    tauriInvokeFn = invoke;
    tauriCloseFallbackFn = () => currentWin.close();

    window.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0) return;
      const target = ev.target as HTMLElement | null;
      if (target?.closest('button, .live-swatch, #live-close-btn')) return;
      ev.preventDefault();
      void currentWin.startDragging().catch(() => {});
    });

    const [
      loadedSettings,
      loadedCats,
      loadedGameActive,
      loadedTabletActive,
      loadedGamepadActive,
      loadedResolvedLocale,
    ] = await Promise.all([
      invoke<ObsAppSettings & Record<string, unknown>>('get_settings'),
      invoke<CatSkinConfig[]>('get_cats'),
      invoke<boolean>('get_game_active').catch(() => false),
      invoke<boolean>('get_tablet_active').catch(() => false),
      invoke<boolean>('get_gamepad_active').catch(() => false),
      invoke<string>('get_resolved_locale').catch(() => null),
    ]);

    if (typeof loadedResolvedLocale === 'string' && loadedResolvedLocale.trim()) {
      resolvedObsLocale = loadedResolvedLocale.trim();
    }

    if (loadedSettings && typeof loadedSettings === 'object') {
      fullSettings = { ...loadedSettings };
      currentSettings = { ...currentSettings, ...loadedSettings };
      if (settingsPatchSeq === 0 && !overrideBg) {
        const savedColor = parseChromaColor(loadedSettings.liveChromaColor);
        if (savedColor) {
          activeChromaColor = savedColor;
        }
      }
    }
    if (Array.isArray(loadedCats) && loadedCats.length > 0) {
      catList = loadedCats;
    }
    gameActive = Boolean(loadedGameActive);
    tabletActive = Boolean(loadedTabletActive);
    gamepadActive = Boolean(loadedGamepadActive);
    resolveTauriInit();
    applyState();

    await Promise.all([
      listen<InputEvent>('kuro-input', (ev) => {
        if (ev.payload) handleInput(ev.payload);
      }),
      listen<ObsAppSettings & Record<string, unknown>>('kuro-settings', (ev) => {
        if (!ev.payload || typeof ev.payload !== 'object') return;
        fullSettings = { ...ev.payload };
        currentSettings = { ...currentSettings, ...ev.payload };
        if (!overrideBg) {
          const nextColor = parseChromaColor(ev.payload.liveChromaColor);
          if (nextColor) {
            activeChromaColor = nextColor;
          }
        }
        applyState();
      }),
      listen<CatSkinConfig[]>('kuro-cats', (ev) => {
        if (Array.isArray(ev.payload) && ev.payload.length > 0) {
          catList = ev.payload;
          applyState();
        }
      }),
      listen<boolean>('kuro-privacy', (ev) => {
        privacyActive = Boolean(ev.payload);
        engine.setPrivacyMode(privacyActive);
        obsAgentCompanion.setPrivacyMode(privacyActive);
      }),
      listen<boolean | { active?: boolean; gpuEco?: boolean }>('kuro-game-active', (ev) => {
        const parsed = ev.payload;
        gameActive = typeof parsed === 'boolean' ? parsed : Boolean(parsed?.active);
        gpuEcoActive = typeof parsed === 'boolean' ? parsed : Boolean(parsed?.gpuEco) || gameActive;
        applyState();
      }),
      listen<boolean | { active?: boolean }>('kuro-tablet-active', (ev) => {
        const parsed = ev.payload;
        tabletActive = typeof parsed === 'boolean' ? parsed : Boolean(parsed?.active);
        applyState();
      }),
      listen<GamepadInputState>('kuro-gamepad', (ev) => {
        const p = ev.payload;
        if (!p) return;
        const prev = gamepadActive;
        gamepadActive = Boolean(p.active);
        if (gamepadActive !== prev) applyState();
        if (computeObsGamepadOn()) {
          engine.onGamepadState(p);
        }
      }),
      listen<AgentCompanionEvent>('kuro-agent-event', (ev) => {
        if (ev.payload) obsAgentCompanion.handleEvent(ev.payload);
      }),
      listen<PetInteractionEvent>('kuro-pet-interaction', (ev) => {
        if (!ev.payload || privacyActive) return;
        applyPetInteraction(engine, false, ev.payload);
      }),
    ]);
  } catch (err) {
    resolveTauriInit();
    console.warn('[KuroCat Live] Failed to attach Tauri IPC:', err);
  }
}

function connectStream(): void {
  if (typeof EventSource === 'undefined') return;
  const obsToken =
    document
      .querySelector<HTMLMetaElement>('meta[name="kuro-obs-token"]')
      ?.content?.trim() ?? '';
  const eventsUrl = obsToken
    ? `/obs/events?token=${encodeURIComponent(obsToken)}`
    : '/obs/events';
  let es: EventSource;
  try {
    es = new EventSource(eventsUrl);
  } catch {
    return;
  }

  let reloadScheduled = false;
  es.addEventListener('error', () => {
    if (isLiveMode && es.readyState === EventSource.CLOSED) {
      es.close();
      return;
    }
    if (!isLiveMode && es.readyState === EventSource.CLOSED && !reloadScheduled) {
      reloadScheduled = true;
      const now = Date.now();
      let lastReload = 0;
      try {
        lastReload = Number(sessionStorage.getItem('kurocat_obs_token_reload') || '0');
      } catch {}
      const delayMs = now - lastReload < 5000 ? 5000 : 1500;
      window.setTimeout(() => {
        try {
          sessionStorage.setItem('kurocat_obs_token_reload', String(Date.now()));
        } catch {}
        window.location.reload();
      }, delayMs);
    }
  });

  es.addEventListener('state', (ev) => {
    try {
      const snap = JSON.parse((ev as MessageEvent).data) as ObsStateSnapshot;
      if (Array.isArray(snap.cats) && snap.cats.length > 0) {
        catList = snap.cats;
      }
      if (typeof snap.resolvedLocale === 'string' && snap.resolvedLocale.trim()) {
        resolvedObsLocale = snap.resolvedLocale.trim();
      }
      if (snap.settings) {
        currentSettings = { ...currentSettings, ...snap.settings };
        if (isLiveMode && !hasLocalChromaOverride) {
          const savedColor = parseChromaColor(snap.settings.liveChromaColor);
          if (savedColor) activeChromaColor = savedColor;
        }
      }
      if (typeof snap.privacy === 'boolean') {
        privacyActive = snap.privacy;
      }
      if (typeof snap.gameActive === 'boolean') {
        gameActive = snap.gameActive;
      }
      if (typeof snap.tabletActive === 'boolean') {
        tabletActive = snap.tabletActive;
      }
      if (typeof snap.gamepadActive === 'boolean') {
        gamepadActive = snap.gamepadActive;
      }
      applyState();
      if (typeof snap.privacy === 'boolean') {
        engine.setPrivacyMode(privacyActive);
        obsAgentCompanion.setPrivacyMode(privacyActive);
      }
    } catch {}
  });

  es.addEventListener('settings', (ev) => {
    try {
      const next = JSON.parse((ev as MessageEvent).data) as ObsAppSettings;
      currentSettings = { ...currentSettings, ...next };
      if (isLiveMode && !hasLocalChromaOverride) {
        const savedColor = parseChromaColor(next.liveChromaColor);
        if (savedColor) activeChromaColor = savedColor;
      }
      applyState();
    } catch {}
  });

  es.addEventListener('cats', (ev) => {
    try {
      const next = JSON.parse((ev as MessageEvent).data) as CatSkinConfig[];
      if (Array.isArray(next) && next.length > 0) {
        catList = next;
        applyState();
      }
    } catch {}
  });

  es.addEventListener('privacy', (ev) => {
    try {
      const active = JSON.parse((ev as MessageEvent).data) === true;
      privacyActive = active;
      engine.setPrivacyMode(active);
      obsAgentCompanion.setPrivacyMode(active);
    } catch {}
  });

  es.addEventListener('agentEvent', (ev) => {
    try {
      const payload = JSON.parse((ev as MessageEvent).data) as AgentCompanionEvent;
      obsAgentCompanion.handleEvent(payload);
    } catch {}
  });

  es.addEventListener('petInteraction', (ev) => {
    try {
      if (privacyActive) return;
      const payload = JSON.parse((ev as MessageEvent).data) as PetInteractionEvent;
      applyPetInteraction(engine, false, payload);
    } catch {}
  });

  es.addEventListener('gameActive', (ev) => {
    try {
      const parsed = JSON.parse((ev as MessageEvent).data) as boolean | { active?: boolean; gpuEco?: boolean };
      gameActive = typeof parsed === 'boolean' ? parsed : Boolean(parsed?.active);
      gpuEcoActive = typeof parsed === 'boolean' ? parsed : Boolean(parsed?.gpuEco) || gameActive;
      applyState();
    } catch {}
  });

  es.addEventListener('tabletActive', (ev) => {
    try {
      const parsed = JSON.parse((ev as MessageEvent).data) as boolean | { active?: boolean };
      tabletActive = typeof parsed === 'boolean' ? parsed : Boolean(parsed?.active);
      applyState();
    } catch {}
  });

  es.addEventListener('gamepad', (ev) => {
    try {
      const parsed = JSON.parse((ev as MessageEvent).data) as GamepadInputState;
      const prev = gamepadActive;
      gamepadActive = Boolean(parsed?.active);
      if (gamepadActive !== prev) applyState();
      if (computeObsGamepadOn()) {
        engine.onGamepadState(parsed);
      }
    } catch {}
  });

  es.addEventListener('input', (ev) => {
    try {
      const payload = JSON.parse((ev as MessageEvent).data) as InputEvent;
      handleInput(payload);
    } catch {}
  });
}

setupLiveModeUI();
applyState();
engine.start();

if (isLiveMode && isTauriRuntime) {
  void connectTauriLive();
} else {
  resolveTauriInit();
  connectStream();
}
