import './pet.css';
import type { PadPoint } from './trackpad';
import { syncDeskOptions } from './deskOptions';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  KuroCatEngine,
  type KeyboardOrientation,
  type PeekEdge,
} from './catEngine';
import { DEFAULT_CHARACTER_ID } from './gameCharacters';
import { catAudio } from './audio';
import {
  AgentCompanionController,
  computeAgentBubbleAnchor,
  type AgentCompanionEvent,
} from './agentCompanion';
import { applyPetInteraction, type PetInteractionEvent } from './petInteraction';
import { DEFAULT_BUILTIN_CATS, type CatSkinConfig } from './catSkins';
import {
  getKeyboardLayout,
  isKeyboardLayoutId,
  normalizeKeyboardLayout,
  resolveKeyByVk,
  type KeyboardLayoutId,
  type KeySpec,
} from './keyboardLayout';
import {
  applyDomTranslations,
  isMacPlatform,
  isWindowsPlatform,
  localizeBreedName,
  normalizeLanguageSetting,
  onLocaleLoaded,
  setActiveLocale,
  setActiveLocaleAsync,
  t,
} from './i18n';

interface AppSettings {
  x: number | null;
  y: number | null;
  scale: number;
  opacity?: number;
  alwaysOnTop: boolean;
  yieldOnFullscreen?: boolean;
  clickThroughLocked: boolean;
  showKeyBubbles: boolean;
  soundEnabled: boolean;
  typingSoundEnabled?: boolean;
  soundVolume?: number;
  soundMuted?: boolean;
  expressionHotkeys?: boolean;
  pauseHotkey?: string;
  autostart: boolean;
  autostartAdmin?: boolean;
  catBreed: string;
  mcpEnabled: boolean;
  mcpPort: number;
  keyboardLayout: KeyboardLayoutId;
  trackpadEnabled?: boolean;
  whiteKeyboard?: boolean;
  keyboardOrientation: KeyboardOrientation;
  privacyPasswordGuard: boolean;
  obsEnabled?: boolean;
  obsPort?: number;
  obsHidePet?: boolean;
  liveCaptureEnabled?: boolean;
  liveChromaColor?: 'blue' | 'green' | 'magenta';
  liveHidePet?: boolean;
  tabletMode?: 'auto' | 'mouse' | 'tablet';
  gamepadMode?: 'auto' | 'off' | 'on';
  eyeGazeMode?: 'screen' | 'window';
  fpsCap?: number;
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

interface WindowCursorInfo {
  relX: number;
  relY: number;
  insideWindow: boolean;
  overCat: boolean;
  altOverride?: boolean;
}

interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  assetName: string | null;
  downloadUrl: string | null;
  assetSha256: string | null;
  assetSize: number | null;
  installKind: string;
  notesSummary: string;
}

interface UpdateProgressEvent {
  stage: string;
  message: string;
  info: UpdateInfo | null;
}

const DISMISSED_UPDATE_STORAGE_KEY = 'kurocat_dismissed_update_version';

function loadDismissedVersion(): string | null {
  try {
    const saved = window.localStorage.getItem(DISMISSED_UPDATE_STORAGE_KEY);
    return saved && saved.trim() ? saved.trim() : null;
  } catch {
    return null;
  }
}

function saveDismissedVersion(version: string): void {
  try {
    window.localStorage.setItem(DISMISSED_UPDATE_STORAGE_KEY, version);
  } catch {
    // Ignore storage quota/sandbox errors
  }
}

let appVersion = '5.1.5';
let latestUpdateInfo: UpdateInfo | null = null;
let updateBusy = false;
let dismissedVersion: string | null = loadDismissedVersion();
let currentToastKind: 'update' | 'admin' | 'wayland' | 'transient' | null = null;
let toastAutoHideTimer: number | null = null;
const ADMIN_HINT_DISMISSED_KEY = 'kurocat_admin_game_hint_dismissed';
const WAYLAND_HINT_DISMISSED_KEY = 'kurocat_wayland_input_hint_dismissed';
const WAYLAND_INPUT_FIX_CMD = 'sudo usermod -aG input "$USER"';
let adminHintShownThisSession = false;
let sliderDragging = false;
let opacitySliderDragging = false;
let volumeSliderDragging = false;
let altOverride = false;
let lastKnownLockState: boolean | null = null;
let syncWin7OverlayFn: ((focusMenu?: boolean) => void) | null = null;
let resolvedBackendLocale: string | null = null;

let settings: AppSettings = {
  x: null,
  y: null,
  scale: 1,
  opacity: 1,
  alwaysOnTop: true,
  yieldOnFullscreen: false,
  clickThroughLocked: false,
  showKeyBubbles: true,
  soundEnabled: true,
  typingSoundEnabled: false,
  soundVolume: 1,
  soundMuted: false,
  expressionHotkeys: true,
  pauseHotkey: 'Alt+Shift+P',
  autostart: false,
  autostartAdmin: false,
  catBreed: DEFAULT_CHARACTER_ID,
  mcpEnabled: true,
  mcpPort: 27420,
  keyboardLayout: isMacPlatform() ? 'macbook' : '65',
  trackpadEnabled: false,
  whiteKeyboard: false,
  keyboardOrientation: 'cat',
  privacyPasswordGuard: true,
  liveCaptureEnabled: false,
  liveChromaColor: 'blue',
  liveHidePet: false,
  tabletMode: 'auto',
  gamepadMode: 'auto',
  eyeGazeMode: 'screen',
  fpsCap: 0,
  language: 'auto',
};

let catList: CatSkinConfig[] = [...DEFAULT_BUILTIN_CATS];

const canvas = document.getElementById('pet-canvas') as HTMLCanvasElement;
let settingsPatchSeq = 0;
let menuEl: HTMLDivElement | null = null;
let breedPillsEl: HTMLDivElement | null = null;
let scaleSliderEl: HTMLInputElement | null = null;
let scaleValueEl: HTMLButtonElement | null = null;
let opacitySliderEl: HTMLInputElement | null = null;
let opacityValueEl: HTMLButtonElement | null = null;
let volumeSliderEl: HTMLInputElement | null = null;
let volumeValueEl: HTMLButtonElement | null = null;
let btnVolumeMuteEl: HTMLButtonElement | null = null;
const updateToastEl = document.getElementById('update-toast') as HTMLDivElement;
const updateToastTextEl = document.getElementById('update-toast-text') as HTMLSpanElement;
const btnToastInstallEl = document.getElementById('btn-toast-install') as HTMLButtonElement;
const btnToastUnlockEl = document.getElementById('btn-toast-unlock') as HTMLButtonElement;
const btnToastAdminEl = document.getElementById('btn-toast-admin') as HTMLButtonElement | null;
const btnToastOpenEl = document.getElementById('btn-toast-open') as HTMLButtonElement;
const btnToastCloseEl = document.getElementById('btn-toast-close') as HTMLButtonElement;
let inlineMenuListenersBound = false;
let bindInlineMenuSliderListeners: (() => void) | null = null;
let bindInlineMenuActionListeners: (() => void) | null = null;
let inlineMenuMountPromise: Promise<HTMLDivElement | null> | null = null;

async function ensureInlineContextMenuMounted(): Promise<HTMLDivElement | null> {
  if (menuEl) return menuEl;
  if (inlineMenuMountPromise) return inlineMenuMountPromise;
  inlineMenuMountPromise = (async () => {
    const tpl = document.getElementById('context-menu-tpl') as HTMLTemplateElement | null;
    if (!tpl) return null;
    await import('./style.css');
    document.body.appendChild(tpl.content.cloneNode(true));
    menuEl = document.getElementById('context-menu') as HTMLDivElement | null;
    breedPillsEl = document.getElementById('breed-pills') as HTMLDivElement | null;
    scaleSliderEl = document.getElementById('scale-slider') as HTMLInputElement | null;
    scaleValueEl = document.getElementById('scale-value') as HTMLButtonElement | null;
    opacitySliderEl = document.getElementById('opacity-slider') as HTMLInputElement | null;
    opacityValueEl = document.getElementById('opacity-value') as HTMLButtonElement | null;
    volumeSliderEl = document.getElementById('volume-slider') as HTMLInputElement | null;
    volumeValueEl = document.getElementById('volume-value') as HTMLButtonElement | null;
    btnVolumeMuteEl = document.getElementById('btn-volume-mute') as HTMLButtonElement | null;
    if (!isWindowsPlatform()) {
      const shortcutBtn = document.getElementById('btn-desktop-shortcut');
      if (shortcutBtn) shortcutBtn.style.display = 'none';
    }
    if (menuEl && !inlineMenuListenersBound) {
      inlineMenuListenersBound = true;
      bindInlineMenuSliderListeners?.();
      bindInlineMenuActionListeners?.();
    }
    syncMenuUI();
    return menuEl;
  })();
  return inlineMenuMountPromise;
}
const petStageEl = document.getElementById('pet-stage') as HTMLDivElement | null;
const agentBubbleEl = document.getElementById('agent-bubble') as HTMLDivElement | null;
let engine: KuroCatEngine | null = null;
let currentPeekEdge: PeekEdge = 'none';
let currentPeekPreviewEdge: PeekEdge = 'none';
let win7AfterRenderHook: (() => void) | null = null;
const isTauriRuntime = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function setAllPeekEdge(edge: PeekEdge): void {
  currentPeekEdge = edge;
  engine?.setPeekEdge(edge);
}

function setAllPeekPreview(edge: PeekEdge): void {
  currentPeekPreviewEdge = edge;
  engine?.setPeekPreview(edge);
}

let lastPetSyncAt = 0;
let lastDragVelSyncAt = 0;
function syncPetInteractionToLive(ev: PetInteractionEvent): void {
  const now = performance.now();
  if (ev.kind === 'pet') {
    if (now - lastPetSyncAt < 140) return;
    lastPetSyncAt = now;
  } else if (ev.kind === 'drag' && (typeof ev.vx === 'number' || typeof ev.vy === 'number')) {
    if (now - lastDragVelSyncAt < 45) return;
    lastDragVelSyncAt = now;
  }
  void invoke('broadcast_pet_interaction', { payload: ev, excludeMain: true }).catch(() => {});
}

let isWin7Ulw = false;
let lastPadPoints: readonly PadPoint[] = [];
let padUnavailable = false;
let privacyActive = false;
let gameActive = false;
let gpuEcoActive = false;
let tabletActive = false;
let gamepadActive = false;

const MIN_BUBBLE_STAGE_W_LOG = 280;

type BubbleHeadroomInsets = {
  top: number;
  left: number;
  right: number;
  epoch?: number;
  stale?: boolean;
};
type BubbleHeadroomRequest = { top: number; horiz: number };

let appliedBubbleHeadroomLog = 0;
let appliedBubbleLeftLog = 0;
let appliedBubbleRightLog = 0;
let bubbleHeadroomEpoch = 0;
let lastBubbleReqTop = 0;
let lastBubbleReqHoriz = 0;
let bubbleHeadroomInFlight = false;
let bubbleHeadroomQueuedReq: BubbleHeadroomRequest | null = null;
let bubbleHeadroomShrinkTimer: number | null = null;
let bubbleLayoutRafId: number | null = null;

function clearTransientStageLocks(): void {
  document.documentElement.style.removeProperty('--pet-stage-h');
  document.documentElement.style.removeProperty('--bubble-stage-w');
}

function resetBubbleHeadroomCss(nextEpoch?: number): void {
  if (typeof nextEpoch === 'number' && Number.isFinite(nextEpoch) && nextEpoch > bubbleHeadroomEpoch) {
    bubbleHeadroomEpoch = nextEpoch;
  } else {
    bubbleHeadroomEpoch += 1;
  }
  appliedBubbleHeadroomLog = 0;
  appliedBubbleLeftLog = 0;
  appliedBubbleRightLog = 0;
  lastBubbleReqTop = 0;
  lastBubbleReqHoriz = 0;
  bubbleHeadroomQueuedReq = null;
  if (bubbleHeadroomShrinkTimer !== null) {
    window.clearTimeout(bubbleHeadroomShrinkTimer);
    bubbleHeadroomShrinkTimer = null;
  }
  document.documentElement.style.setProperty('--bubble-headroom', '0px');
  document.documentElement.style.removeProperty('--bubble-pad-left');
  document.documentElement.style.removeProperty('--bubble-pad-right');
  clearTransientStageLocks();
}

function getPetStageHeight(): number {
  const insetDerived = Math.max(1, Math.round(window.innerHeight - appliedBubbleHeadroomLog));
  const raw = petStageEl?.clientHeight ? Math.min(petStageEl.clientHeight, window.innerHeight) : insetDerived;
  return Math.max(1, raw);
}

function getPetStageWidth(): number {
  const insetDerived = Math.max(
    1,
    Math.round(window.innerWidth - appliedBubbleLeftLog - appliedBubbleRightLog),
  );
  const raw = petStageEl?.clientWidth ? Math.min(petStageEl.clientWidth, window.innerWidth) : insetDerived;
  return Math.max(1, raw);
}

function applyAgentBubbleStackPosition(): {
  neededHeadroomLog: number;
  neededHorizLog: number;
  visible: boolean;
} {
  if (!agentBubbleEl) return { neededHeadroomLog: 0, neededHorizLog: 0, visible: false };
  const peek = currentPeekEdge;
  agentBubbleEl.dataset.peek = peek;

  const stageH = getPetStageHeight();
  const stageW = getPetStageWidth();
  const anchor = computeAgentBubbleAnchor({
    stageHeight: stageH,
    peekEdge: peek,
    is3D: false,
    keyboardLayout: settings.keyboardLayout,
    headphonesOn: false,
    catBreed: settings.catBreed,
  });

  const visible =
    !agentBubbleEl.classList.contains('hidden') && agentCompanion.getActiveSessionCount() > 0;
  const stackH = visible ? agentBubbleEl.offsetHeight : 0;
  const topMargin = 6;
  const neededHeadroomLog = visible
    ? Math.max(0, Math.ceil(stackH - anchor.builtInHeadroomPx))
    : 0;
  const neededHorizLog = visible
    ? Math.max(0, Math.ceil(MIN_BUBBLE_STAGE_W_LOG - stageW))
    : 0;

  // Clamp bottom against the actual window height so even when parked at the top bezel of the
  // monitor (where native headroom expansion clamps to work_area.top), the top pill never clips.
  const effectiveWinH = Math.max(stageH, window.innerHeight, stageH + appliedBubbleHeadroomLog);
  const maxSafeBottom = Math.max(0, Math.floor(effectiveWinH - stackH - topMargin));
  const finalBottom = visible
    ? Math.min(anchor.desiredBottomPx, maxSafeBottom)
    : anchor.desiredBottomPx;
  agentBubbleEl.style.setProperty('--agent-bubble-bottom', `${finalBottom}px`);

  return { neededHeadroomLog, neededHorizLog, visible };
}

function flushBubbleHeadroomRequest(req: BubbleHeadroomRequest): void {
  if (!isTauriRuntime) return;
  const targetTop = Math.max(0, Math.round(req.top));
  const targetHoriz = Math.max(0, Math.round(req.horiz));
  const curTop = Math.round(appliedBubbleHeadroomLog);
  const curHoriz = Math.round(appliedBubbleLeftLog + appliedBubbleRightLog);
  if (
    !bubbleHeadroomInFlight &&
    ((targetTop === curTop && targetHoriz === curHoriz) ||
      (targetTop === lastBubbleReqTop && targetHoriz === lastBubbleReqHoriz))
  ) {
    return;
  }
  if (bubbleHeadroomInFlight) {
    bubbleHeadroomQueuedReq = { top: targetTop, horiz: targetHoriz };
    return;
  }

  // Temporarily lock `#pet-stage` dimensions ONLY for the in-flight frame while native expansion
  // or collapse runs, then release immediately once resolved so `.pet-stage` stays driven by
  // reactive `calc(100vw - left - right)` / `calc(100vh - top)` and never flickers (#177).
  if (targetTop > 0 && appliedBubbleHeadroomLog <= 0) {
    const baseStageH = Math.max(1, Math.round(window.innerHeight));
    document.documentElement.style.setProperty('--pet-stage-h', `${baseStageH}px`);
  } else if (targetTop === 0 && appliedBubbleHeadroomLog > 0) {
    const baseStageH = Math.max(1, Math.round(getPetStageHeight()));
    document.documentElement.style.setProperty('--pet-stage-h', `${baseStageH}px`);
  }
  const hasHorizApplied = appliedBubbleLeftLog > 0 || appliedBubbleRightLog > 0;
  if (targetHoriz > 0 && !hasHorizApplied) {
    const baseStageW = Math.max(1, Math.round(window.innerWidth));
    document.documentElement.style.setProperty('--bubble-stage-w', `${baseStageW}px`);
    document.documentElement.style.setProperty(
      '--bubble-pad-left',
      `calc((100vw - ${baseStageW}px) * 0.5)`,
    );
  } else if (targetHoriz === 0 && hasHorizApplied) {
    const baseStageW = Math.max(1, Math.round(getPetStageWidth()));
    document.documentElement.style.setProperty('--bubble-stage-w', `${baseStageW}px`);
    if (appliedBubbleLeftLog <= 0.5) {
      document.documentElement.style.setProperty('--bubble-pad-left', '0px');
    } else if (appliedBubbleRightLog <= 0.5) {
      document.documentElement.style.setProperty(
        '--bubble-pad-left',
        `calc(100vw - ${baseStageW}px)`,
      );
    } else {
      document.documentElement.style.setProperty(
        '--bubble-pad-left',
        `calc((100vw - ${baseStageW}px) * 0.5)`,
      );
    }
  }

  const reqEpoch = bubbleHeadroomEpoch;
  lastBubbleReqTop = targetTop;
  lastBubbleReqHoriz = targetHoriz;
  bubbleHeadroomInFlight = true;
  void invoke<BubbleHeadroomInsets | number>('set_agent_bubble_headroom', {
    requestedLog: targetTop,
    requestedHorizLog: targetHoriz,
    expectedEpoch: reqEpoch,
  })
    .then((raw) => {
      if (reqEpoch !== bubbleHeadroomEpoch) {
        clearTransientStageLocks();
        return;
      }
      if (typeof raw !== 'number' && raw?.stale) {
        if (typeof raw.epoch === 'number' && raw.epoch > bubbleHeadroomEpoch) {
          bubbleHeadroomEpoch = raw.epoch;
        }
        clearTransientStageLocks();
        scheduleAgentBubbleLayout();
        return;
      }
      const parsed: BubbleHeadroomInsets =
        typeof raw === 'number'
          ? { top: Number.isFinite(raw) && raw > 0 ? raw : 0, left: 0, right: 0 }
          : {
              top: Number.isFinite(raw?.top) && raw.top > 0 ? raw.top : 0,
              left: Number.isFinite(raw?.left) && raw.left > 0 ? raw.left : 0,
              right: Number.isFinite(raw?.right) && raw.right > 0 ? raw.right : 0,
              epoch: raw?.epoch,
            };
      if (typeof parsed.epoch === 'number' && parsed.epoch > bubbleHeadroomEpoch) {
        bubbleHeadroomEpoch = parsed.epoch;
      }
      const prevHoriz = appliedBubbleLeftLog + appliedBubbleRightLog;
      appliedBubbleHeadroomLog = parsed.top;
      appliedBubbleLeftLog = parsed.left;
      appliedBubbleRightLog = parsed.right;

      document.documentElement.style.setProperty('--bubble-headroom', `${parsed.top}px`);
      if (parsed.left > 0 || parsed.right > 0) {
        document.documentElement.style.setProperty('--bubble-pad-left', `${parsed.left}px`);
        document.documentElement.style.setProperty('--bubble-pad-right', `${parsed.right}px`);
      } else {
        document.documentElement.style.removeProperty('--bubble-pad-left');
        document.documentElement.style.removeProperty('--bubble-pad-right');
      }
      // Always release temporary px locks so `.pet-stage` tracks real viewport dimensions
      // via `calc(100vw - left - right)` / `calc(100vh - top)`.
      clearTransientStageLocks();
      engine?.resize();
      applyAgentBubbleStackPosition();
      if (Math.abs(parsed.left + parsed.right - prevHoriz) > 0.5) {
        scheduleAgentBubbleLayout();
      }
    })
    .catch(() => {
      clearTransientStageLocks();
      if (appliedBubbleLeftLog <= 0 && appliedBubbleRightLog <= 0) {
        document.documentElement.style.removeProperty('--bubble-pad-left');
        document.documentElement.style.removeProperty('--bubble-pad-right');
      }
    })
    .finally(() => {
      bubbleHeadroomInFlight = false;
      const queued = bubbleHeadroomQueuedReq;
      bubbleHeadroomQueuedReq = null;
      if (
        queued !== null &&
        reqEpoch === bubbleHeadroomEpoch &&
        (queued.top !== Math.round(appliedBubbleHeadroomLog) ||
          queued.horiz !== Math.round(appliedBubbleLeftLog + appliedBubbleRightLog))
      ) {
        flushBubbleHeadroomRequest(queued);
      }
    });
}

function syncAgentBubbleLayout(): void {
  const { neededHeadroomLog, neededHorizLog } = applyAgentBubbleStackPosition();
  const currentTop = Math.round(appliedBubbleHeadroomLog);
  const currentHoriz = Math.round(appliedBubbleLeftLog + appliedBubbleRightLog);
  const needsGrow = neededHeadroomLog > currentTop || neededHorizLog > currentHoriz;
  const needsShrink = neededHeadroomLog < currentTop || neededHorizLog < currentHoriz;

  if (needsGrow) {
    if (bubbleHeadroomShrinkTimer !== null) {
      window.clearTimeout(bubbleHeadroomShrinkTimer);
      bubbleHeadroomShrinkTimer = null;
    }
    flushBubbleHeadroomRequest({
      top: Math.max(neededHeadroomLog, currentTop),
      horiz: Math.max(neededHorizLog, currentHoriz),
    });
  } else if (needsShrink) {
    // Delay shrinking past the 180ms `.leaving` fade-out so rapid session churn never bounces.
    if (bubbleHeadroomShrinkTimer !== null) {
      window.clearTimeout(bubbleHeadroomShrinkTimer);
    }
    bubbleHeadroomShrinkTimer = window.setTimeout(() => {
      bubbleHeadroomShrinkTimer = null;
      const latest = applyAgentBubbleStackPosition();
      const curT = Math.round(appliedBubbleHeadroomLog);
      const curH = Math.round(appliedBubbleLeftLog + appliedBubbleRightLog);
      if (latest.neededHeadroomLog !== curT || latest.neededHorizLog !== curH) {
        flushBubbleHeadroomRequest({
          top: latest.neededHeadroomLog,
          horiz: latest.neededHorizLog,
        });
      }
    }, 260);
  } else if (bubbleHeadroomShrinkTimer !== null) {
    window.clearTimeout(bubbleHeadroomShrinkTimer);
    bubbleHeadroomShrinkTimer = null;
  }
}

function scheduleAgentBubbleLayout(immediate = false): void {
  if (immediate) {
    if (bubbleLayoutRafId !== null) {
      cancelAnimationFrame(bubbleLayoutRafId);
      bubbleLayoutRafId = null;
    }
    syncAgentBubbleLayout();
    return;
  }
  if (bubbleLayoutRafId !== null) return;
  bubbleLayoutRafId = requestAnimationFrame(() => {
    bubbleLayoutRafId = null;
    syncAgentBubbleLayout();
  });
}

const agentCompanion = new AgentCompanionController({
  bubbleEl: agentBubbleEl,
  getTarget: () => engine,
  is3DTarget: () => false,
  allowSound: () =>
    settings.soundEnabled !== false &&
    !settings.soundMuted &&
    normalizeVolume(settings.soundVolume) > 0.001,
  onLayoutChange: () => scheduleAgentBubbleLayout(),
});

window.addEventListener('resize', () => {
  // Self-heal if native window shrank underneath stale bubble insets or transient px locks.
  if (
    !bubbleHeadroomInFlight &&
    ((appliedBubbleHeadroomLog > 0 && window.innerHeight <= appliedBubbleHeadroomLog + 32) ||
      (appliedBubbleLeftLog + appliedBubbleRightLog > 0 &&
        window.innerWidth <= appliedBubbleLeftLog + appliedBubbleRightLog + 32))
  ) {
    resetBubbleHeadroomCss();
  }
  engine?.resize();
  scheduleAgentBubbleLayout();
});
if (petStageEl && typeof ResizeObserver !== 'undefined') {
  const stageResizeObserver = new ResizeObserver(() => {
    engine?.resize();
  });
  stageResizeObserver.observe(petStageEl);
}

function shouldUseTabletNow(): boolean {
  const tm =
    settings.tabletMode === 'mouse' || settings.tabletMode === 'tablet'
      ? settings.tabletMode
      : 'auto';
  if (tm === 'tablet') return true;
  if (tm === 'mouse') return false;
  return tabletActive;
}

function shouldUseGamepadNow(): boolean {
  const gm =
    settings.gamepadMode === 'off' || settings.gamepadMode === 'on'
      ? settings.gamepadMode
      : 'auto';
  if (gm === 'on') return true;
  if (gm === 'off') return false;
  return gamepadActive;
}

function syncEngine2DState(): void {
  if (!engine) return;
  const activeCat = catList.find((c) => c.id === settings.catBreed) ?? catList[0];
  const nextCatId = activeCat?.id || DEFAULT_CHARACTER_ID;
  const kbLayout: KeyboardLayoutId = normalizeKeyboardLayout(settings.keyboardLayout);
  const kbOrient: KeyboardOrientation = settings.keyboardOrientation === 'viewer' ? 'viewer' : 'cat';
  const eyeGazeMode: 'screen' | 'window' = settings.eyeGazeMode === 'window' ? 'window' : 'screen';
  const fpsCapNum = settings.fpsCap === 30 ? 30 : settings.fpsCap === 60 ? 60 : 0;

  engine.syncPrivacyLabel();
  engine.showKeyBubbles = settings.showKeyBubbles;
  engine.setCatAppearance(nextCatId, activeCat);
  engine.setTabletActive(shouldUseTabletNow());
  engine.setGamepadActive(shouldUseGamepadNow());
  engine.setGameActive(gameActive || gpuEcoActive);
  if (!settings.trackpadEnabled) lastPadPoints = [];
  engine.setTrackpad(settings.trackpadEnabled === true);
  engine.onTrackpad(lastPadPoints);
  engine.setKeyboardConfig(kbLayout, kbOrient, settings.whiteKeyboard === true);
  engine.setPrivacyMode(privacyActive);
  engine.setEyeGazeMode(eyeGazeMode);
  engine.setFpsCap(fpsCapNum);
  engine.setPeekEdge(currentPeekEdge);
  engine.setPeekPreview(currentPeekPreviewEdge);
  if (!sliderDragging) {
    engine.setRenderScale(settings.scale);
  }
  engine.resize();
}

function ensureEngine2D(): KuroCatEngine {
  if (engine) return engine;
  const created = new KuroCatEngine(canvas);
  created.onDeepSleep = () => {
    void invoke('trim_idle_memory').catch(() => {});
  };
  created.onInteractionSync = syncPetInteractionToLive;
  if (win7AfterRenderHook) {
    created.onAfterRender = win7AfterRenderHook;
  }
  engine = created;
  syncEngine2DState();
  return created;
}

function activateRenderEngine(): void {
  canvas.classList.remove('hidden');
  const activeEngine = ensureEngine2D();
  syncEngine2DState();
  activeEngine.start();
  scheduleAgentBubbleLayout();
}

function formatBreedPillLabel(cat: CatSkinConfig): string {
  const displayName = localizeBreedName(cat.id, cat.name, cat.builtin);
  if (cat.emoji) {
    return displayName.startsWith(cat.emoji) ? displayName : `${cat.emoji} ${displayName}`;
  }
  return `⚔️ ${displayName}`;
}

function formatHeaderCatName(cat: CatSkinConfig): string {
  const emoji = cat.emoji || '⚔️';
  const displayName = localizeBreedName(cat.id, cat.name, cat.builtin);
  const bareName =
    cat.emoji && displayName.startsWith(cat.emoji)
      ? displayName.slice(cat.emoji.length).trimStart()
      : displayName;
  return `${emoji} ${bareName}`;
}

function renderBreedPills(): void {
  if (!breedPillsEl) return;
  breedPillsEl.innerHTML = '';
  for (const cat of catList) {
    const btn = document.createElement('button');
    btn.className = 'breed-pill';
    btn.dataset.breed = cat.id;
    const label = formatBreedPillLabel(cat);
    btn.textContent = label;
    btn.title = label;
    const accent = cat.accentColor || '#e53935';
    btn.style.setProperty('--pill-accent', accent);
    btn.classList.toggle('active', cat.id === settings.catBreed);
    breedPillsEl.appendChild(btn);
  }
}

function updateScaleSliderVisual(scaleVal: number): void {
  const pctNum = Math.round(Math.max(20, Math.min(150, scaleVal * 100)));
  if (scaleSliderEl) {
    scaleSliderEl.value = String(pctNum);
    const fillPct = ((pctNum - 20) / (150 - 20)) * 100;
    scaleSliderEl.style.setProperty('--pct', `${fillPct.toFixed(1)}%`);
  }
  if (scaleValueEl) {
    scaleValueEl.textContent = `${pctNum}%`;
  }
}

function normalizeOpacity(opacityVal: number | undefined): number {
  if (typeof opacityVal !== 'number' || !Number.isFinite(opacityVal)) return 1;
  const normalized = opacityVal >= 10 && opacityVal <= 100 ? opacityVal / 100 : opacityVal;
  return Math.max(0.2, Math.min(1, normalized));
}

function updateOpacitySliderVisual(opacityVal: number | undefined): void {
  const pctNum = Math.round(normalizeOpacity(opacityVal) * 100);
  if (opacitySliderEl) {
    opacitySliderEl.value = String(pctNum);
    const fillPct = ((pctNum - 20) / (100 - 20)) * 100;
    opacitySliderEl.style.setProperty('--pct', `${fillPct.toFixed(1)}%`);
  }
  if (opacityValueEl) {
    opacityValueEl.textContent = `${pctNum}%`;
  }
}

function normalizeVolume(volumeVal: number | undefined): number {
  if (typeof volumeVal !== 'number' || !Number.isFinite(volumeVal)) return 1;
  const normalized = volumeVal >= 10 && volumeVal <= 100 ? volumeVal / 100 : volumeVal;
  return Math.max(0, Math.min(1, normalized));
}

function updateVolumeSliderVisual(volumeVal: number | undefined, mutedFlag: boolean | undefined): void {
  const norm = normalizeVolume(volumeVal);
  const pctNum = Math.round(norm * 100);
  const effectivelyMuted = Boolean(mutedFlag) || pctNum === 0;
  if (volumeSliderEl) {
    volumeSliderEl.value = String(pctNum);
    volumeSliderEl.style.setProperty('--pct', `${pctNum}%`);
    volumeSliderEl.classList.toggle('is-muted', effectivelyMuted);
  }
  if (volumeValueEl) {
    volumeValueEl.textContent = effectivelyMuted ? t('menu.muted_short') : `${pctNum}%`;
    volumeValueEl.classList.toggle('is-muted', effectivelyMuted);
  }
  if (btnVolumeMuteEl) {
    btnVolumeMuteEl.classList.toggle('is-muted', effectivelyMuted);
    btnVolumeMuteEl.setAttribute('aria-pressed', effectivelyMuted ? 'true' : 'false');
  }
}

function applyPetOpacity(opacityVal: number | undefined): void {
  const clamped = normalizeOpacity(opacityVal);
  // On Win7/8 ULW mode, transparency is composited natively via UpdateLayeredWindow
  // SourceConstantAlpha, so keep the offscreen 2D canvas opaque to preserve alpha precision.
  const cssOpacity = isWin7Ulw ? '1' : clamped.toFixed(3);
  canvas.style.opacity = cssOpacity;
}

let adminStatus: { supported: boolean; elevated: boolean } = { supported: false, elevated: false };

function syncMenuUI(): void {
  setActiveLocale(settings.language, resolvedBackendLocale);
  applyDomTranslations();
  engine?.syncPrivacyLabel();

  if (!opacitySliderDragging) {
    applyPetOpacity(settings.opacity);
  }

  const kbLayout: KeyboardLayoutId = normalizeKeyboardLayout(settings.keyboardLayout);
  const kbOrient: KeyboardOrientation = settings.keyboardOrientation === 'viewer' ? 'viewer' : 'cat';
  const activeCat = catList.find((c) => c.id === settings.catBreed) ?? catList[0];
  const eyeGazeMode: 'screen' | 'window' = settings.eyeGazeMode === 'window' ? 'window' : 'screen';

  if (menuEl) {
    const btnRestartAdmin = document.getElementById('btn-restart-admin') as HTMLButtonElement | null;
    const adminRestartLabel = document.getElementById('admin-restart-label');
    const adminText = t(adminStatus.elevated ? 'menu.admin_ready' : 'menu.admin_restart');
    if (btnRestartAdmin) {
      btnRestartAdmin.classList.toggle('hidden', !adminStatus.supported);
      btnRestartAdmin.disabled = adminStatus.elevated;
    }
    if (adminRestartLabel) {
      adminRestartLabel.textContent = adminText;
    }

    const setCheck = (id: string, on: boolean) => {
      const el = document.getElementById(id);
      if (el) el.textContent = on ? '✓' : '';
    };
    setCheck('chk-privacy', settings.privacyPasswordGuard !== false);
    setCheck('chk-bubbles', settings.showKeyBubbles);
    setCheck('chk-lock', settings.clickThroughLocked);
    setCheck('chk-sound', settings.soundEnabled);
    setCheck('chk-typing-sound', Boolean(settings.typingSoundEnabled));
    setCheck('chk-mute', Boolean(settings.soundMuted) || normalizeVolume(settings.soundVolume) <= 0.001);
    setCheck('chk-top', settings.alwaysOnTop);
    setCheck('chk-yield-fullscreen', Boolean(settings.yieldOnFullscreen));
    setCheck('chk-autostart', settings.autostart);
    setCheck('chk-autostart-admin', Boolean(settings.autostart && settings.autostartAdmin));
    const btnAutostartAdmin = document.getElementById('btn-autostart-admin') as HTMLButtonElement | null;
    if (btnAutostartAdmin) {
      btnAutostartAdmin.classList.toggle('hidden', !adminStatus.supported);
    }
    setCheck('chk-mcp', settings.mcpEnabled);

    if (!sliderDragging) {
      updateScaleSliderVisual(settings.scale);
    }
    if (!opacitySliderDragging) {
      updateOpacitySliderVisual(settings.opacity);
    }
    if (!volumeSliderDragging) {
      updateVolumeSliderVisual(settings.soundVolume, settings.soundMuted);
    }

    syncDeskOptions(settings, isMacPlatform(), padUnavailable);
    menuEl.querySelectorAll<HTMLButtonElement>('[data-kblayout]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.kblayout === kbLayout);
    });
    menuEl.querySelectorAll<HTMLButtonElement>('[data-kborient]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.kborient === kbOrient);
    });
    const fpsCapStr = settings.fpsCap === 30 ? '30' : '0';
    menuEl.querySelectorAll<HTMLButtonElement>('[data-fpscap]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.fpscap === fpsCapStr);
    });
    const langSetting = normalizeLanguageSetting(settings.language);
    menuEl.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.lang === langSetting);
    });
    renderBreedPills();

    const tabletMode =
      settings.tabletMode === 'mouse' || settings.tabletMode === 'tablet'
        ? settings.tabletMode
        : 'auto';
    menuEl.querySelectorAll<HTMLButtonElement>('[data-tabletmode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tabletmode === tabletMode);
    });

    const gamepadMode =
      settings.gamepadMode === 'off' || settings.gamepadMode === 'on'
        ? settings.gamepadMode
        : 'auto';
    menuEl.querySelectorAll<HTMLButtonElement>('[data-gamepadmode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.gamepadmode === gamepadMode);
    });

    menuEl.querySelectorAll<HTMLButtonElement>('[data-eyegazemode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.eyegazemode === eyeGazeMode);
    });

    const headerEl = document.getElementById('menu-header');
    if (headerEl && activeCat) {
      headerEl.textContent = formatHeaderCatName(activeCat);
      headerEl.style.color = activeCat.accentColor || '#e53935';
    }

    const updateLabelEl = document.getElementById('update-btn-label');
    if (updateLabelEl) {
      updateLabelEl.textContent = t('menu.check_update', { ver: appVersion }).replace(/\s*v[\d.]+$/i, '');
    }
  }

  catAudio.setMasterVolume(normalizeVolume(settings.soundVolume));
  catAudio.setMuted(Boolean(settings.soundMuted));
  catAudio.setEnabled(settings.soundEnabled);
  catAudio.setTypingSoundEnabled(Boolean(settings.typingSoundEnabled));
  activateRenderEngine();
  scheduleAgentBubbleLayout();
}

function syncWindowInteractiveState(): void {
  const open = Boolean(menuEl && !menuEl.classList.contains('hidden'));
  void invoke('set_menu_open', { open });
}

function closeContextMenu(): void {
  if (menuEl && !menuEl.classList.contains('hidden')) {
    menuEl.classList.add('hidden');
    syncWindowInteractiveState();
    syncWin7OverlayFn?.(false);
  }
  void invoke('close_context_menu');
}

function openContextMenu(clientX: number, clientY: number): void {
  // Always pop the dedicated non-overlapping side menu window beside the character so it NEVER blocks the pet!
  if (menuEl && !menuEl.classList.contains('hidden')) {
    menuEl.classList.add('hidden');
    syncWindowInteractiveState();
    syncWin7OverlayFn?.(false);
  }
  void invoke('open_context_menu').catch(() => {
    // Defensive fallback to inline menu if side-window creation ever fails on an unsupported WM
    void ensureInlineContextMenuMounted().then((el) => {
      if (!el) return;
      el.classList.remove('hidden');
      const mw = el.offsetWidth || 236;
      const mh = el.offsetHeight || 360;
      const left = Math.max(8, Math.min(window.innerWidth - mw - 8, clientX));
      const top = Math.max(8, Math.min(window.innerHeight - mh - 8, clientY));
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
      syncWindowInteractiveState();
      syncWin7OverlayFn?.(true);
    });
  });
}

async function applySettingsPatch(patch: Partial<AppSettings>): Promise<void> {
  const seq = ++settingsPatchSeq;
  settings = { ...settings, ...patch };
  syncMenuUI();
  const updated = await invoke<AppSettings>('update_settings', { patch: settings });
  if (seq !== settingsPatchSeq) return;
  settings = updated;
  syncMenuUI();
}

async function copyMcpConfig(): Promise<void> {
  const hint = document.getElementById('mcp-copy-hint');
  try {
    const jsonText = await invoke<string>('get_mcp_config');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(jsonText);
    } else {
      const ta = document.createElement('textarea');
      ta.value = jsonText;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    if (hint) {
      hint.textContent = t('menu.copied_hint');
      hint.classList.add('copied');
      setTimeout(() => {
        hint.textContent = t('menu.mcp_hint');
        hint.classList.remove('copied');
      }, 1800);
    }
  } catch (err) {
    console.error('Failed to copy MCP config:', err);
  }
}

async function copyAgentHooksConfig(): Promise<void> {
  const hint = document.getElementById('hooks-copy-hint');
  try {
    const jsonText = await invoke<string>('get_agent_hooks_config');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(jsonText);
    } else {
      const ta = document.createElement('textarea');
      ta.value = jsonText;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    if (hint) {
      hint.textContent = t('menu.copied_hint');
      hint.classList.add('copied');
      setTimeout(() => {
        hint.textContent = t('menu.hooks_hint');
        hint.classList.remove('copied');
      }, 1800);
    }
  } catch (err) {
    console.error('Failed to copy Agent hooks config:', err);
  }
}

async function createDesktopShortcut(): Promise<void> {
  const hint = document.getElementById('shortcut-hint');
  try {
    await invoke<string>('create_desktop_shortcut');
    if (hint) {
      hint.textContent = t('menu.created_hint');
      hint.classList.add('copied');
      setTimeout(() => {
        hint.textContent = t('tray.tooltip');
        hint.classList.remove('copied');
      }, 1800);
    }
  } catch (err) {
    console.error('Failed to create desktop shortcut:', err);
  }
}

function setUpdateHint(text: string, mode: 'default' | 'ready' | 'error' = 'default'): void {
  const hint = document.getElementById('update-hint');
  if (!hint) return;
  hint.textContent = text;
  hint.classList.remove('update-ready', 'update-error');
  if (mode === 'ready') hint.classList.add('update-ready');
  else if (mode === 'error') hint.classList.add('update-error');
}

function formatAvailableUpdateText(ver: string): string {
  return window.innerWidth < 250 ? `⬆ v${ver}` : `✨ ${t('toast.available', { ver })}`;
}

function formatLockedToastText(_startup = false): string {
  if (window.innerWidth < 260) {
    return '🔒';
  }
  return isMacPlatform() ? `🔒 ${t('toast.locked_macos')}` : `🔒 ${t('toast.locked_windows')}`;
}

function formatAdminGameToastText(): string {
  if (window.innerWidth < 260) {
    return '🛡️';
  }
  return `🛡️ ${t('toast.game_admin_hint')}`;
}

function isAdminHintDismissed(): boolean {
  try {
    return window.localStorage.getItem(ADMIN_HINT_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function saveAdminHintDismissed(): void {
  try {
    window.localStorage.setItem(ADMIN_HINT_DISMISSED_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

function isWaylandHintDismissed(): boolean {
  try {
    return window.localStorage.getItem(WAYLAND_HINT_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function saveWaylandHintDismissed(): void {
  try {
    window.localStorage.setItem(WAYLAND_HINT_DISMISSED_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  document.body.removeChild(ta);
}

function showPendingUpdateToast(): boolean {
  if (
    updateBusy ||
    !latestUpdateInfo?.hasUpdate ||
    dismissedVersion === latestUpdateInfo.latestVersion
  ) {
    return false;
  }
  showUpdateToast(formatAvailableUpdateText(latestUpdateInfo.latestVersion), {
    showInstall: Boolean(latestUpdateInfo.downloadUrl),
    showOpen: !latestUpdateInfo.downloadUrl,
    kind: 'update',
  });
  return true;
}

function hideUpdateToast(restorePendingUpdate = false): void {
  if (toastAutoHideTimer !== null) {
    window.clearTimeout(toastAutoHideTimer);
    toastAutoHideTimer = null;
  }
  const prevKind = currentToastKind;
  currentToastKind = null;
  if (
    restorePendingUpdate &&
    (prevKind === 'transient' || prevKind === 'admin' || prevKind === 'wayland') &&
    showPendingUpdateToast()
  ) {
    return;
  }
  if (!updateToastEl.classList.contains('hidden')) {
    updateToastEl.classList.add('hidden');
    void invoke('set_update_banner_open', { open: false });
    syncWin7OverlayFn?.(false);
  }
}

function showUpdateToast(
  text: string,
  options: {
    showInstall?: boolean;
    showUnlock?: boolean;
    showAdmin?: boolean;
    adminLabel?: string;
    showOpen?: boolean;
    autoHideMs?: number;
    busy?: boolean;
    kind?: 'update' | 'admin' | 'wayland' | 'transient';
  } = {},
): void {
  if (toastAutoHideTimer !== null) {
    window.clearTimeout(toastAutoHideTimer);
    toastAutoHideTimer = null;
  }
  currentToastKind = options.kind ?? 'transient';
  updateToastTextEl.textContent = text;
  btnToastInstallEl.classList.toggle('hidden', !options.showInstall);
  btnToastInstallEl.disabled = Boolean(options.busy);
  btnToastUnlockEl.classList.toggle('hidden', !options.showUnlock);
  if (btnToastAdminEl) {
    btnToastAdminEl.textContent = options.adminLabel ?? t('toast.btn_admin');
    btnToastAdminEl.classList.toggle('hidden', !options.showAdmin);
  }
  btnToastOpenEl.classList.toggle('hidden', !options.showOpen);
  updateToastEl.classList.remove('hidden');
  void invoke('set_update_banner_open', { open: true });
  requestAnimationFrame(() => syncWin7OverlayFn?.(false));

  if (options.autoHideMs && options.autoHideMs > 0) {
    toastAutoHideTimer = window.setTimeout(() => {
      hideUpdateToast(true);
    }, options.autoHideMs);
  }
}

function handleUpdateProgressEvent(ev: UpdateProgressEvent, fromManual = false): void {
  if (ev.info) {
    latestUpdateInfo = ev.info;
    appVersion = ev.info.currentVersion || appVersion;
  }

  switch (ev.stage) {
    case 'checking':
      updateBusy = true;
      setUpdateHint(t('menu.checking_short'));
      showUpdateToast(t('toast.checking'), { busy: true, kind: 'transient' });
      break;
    case 'available':
      updateBusy = false;
      if (latestUpdateInfo?.hasUpdate) {
        const ver = latestUpdateInfo.latestVersion;
        setUpdateHint(`⬆ v${ver}`, 'ready');
        if (fromManual || dismissedVersion !== ver) {
          showUpdateToast(formatAvailableUpdateText(ver), {
            showInstall: Boolean(latestUpdateInfo.downloadUrl),
            showOpen: !latestUpdateInfo.downloadUrl,
            kind: 'update',
          });
        }
      }
      break;
    case 'up_to_date':
      updateBusy = false;
      setUpdateHint(`✓ v${appVersion}`);
      showUpdateToast(`✓ ${t('toast.up_to_date', { ver: appVersion })}`, { autoHideMs: 2600, kind: 'transient' });
      break;
    case 'downloading':
    case 'verifying':
    case 'installing':
      updateBusy = true;
      setUpdateHint(t('menu.checking_short'), 'ready');
      showUpdateToast(`⏳ ${ev.message}`, { busy: true, kind: 'transient' });
      break;
    case 'error':
      updateBusy = false;
      setUpdateHint('⚠', 'error');
      showUpdateToast(`⚠ ${ev.message}`, {
        showOpen: true,
        autoHideMs: 5200,
        kind: 'transient',
      });
      break;
  }
}

async function triggerInstallUpdate(): Promise<void> {
  if (updateBusy || !latestUpdateInfo || !latestUpdateInfo.hasUpdate) return;
  updateBusy = true;
  closeContextMenu();
  showUpdateToast(`⏳ 正在下载 v${latestUpdateInfo.latestVersion}...`, { busy: true });
  setUpdateHint('下载中...', 'ready');
  try {
    await invoke('install_update', { info: latestUpdateInfo });
  } catch (err) {
    updateBusy = false;
    const msg = typeof err === 'string' ? err : String(err);
    setUpdateHint('更新失败', 'error');
    showUpdateToast(`⚠ ${msg}`, { showOpen: true, autoHideMs: 6500 });
  }
}

async function triggerManualUpdateCheck(): Promise<void> {
  if (updateBusy) return;
  // If we already know an update is ready, clicking the menu item immediately starts installing it!
  if (latestUpdateInfo?.hasUpdate && latestUpdateInfo.downloadUrl) {
    await triggerInstallUpdate();
    return;
  }
  updateBusy = true;
  setUpdateHint(t('menu.checking_short'));
  closeContextMenu();
  showUpdateToast(t('toast.checking'), { busy: true });
  try {
    const info = await invoke<UpdateInfo>('check_for_update');
    handleUpdateProgressEvent(
      {
        stage: info.hasUpdate ? 'available' : 'up_to_date',
        message: info.hasUpdate
          ? t('toast.available', { ver: info.latestVersion })
          : t('toast.up_to_date', { ver: info.currentVersion }),
        info,
      },
      true,
    );
  } catch (err) {
    const msg = typeof err === 'string' ? err : String(err);
    handleUpdateProgressEvent({ stage: 'error', message: msg, info: null }, true);
  }
}

async function bootstrap(): Promise<void> {
  try {
    const [loadedSettings, loadedCats, loadedVer, resolvedLoc, loadedAdmin] = await Promise.all([
      invoke<AppSettings>('get_settings'),
      invoke<CatSkinConfig[]>('get_cats'),
      invoke<string>('get_app_version'),
      invoke<string>('get_resolved_locale').catch(() => ''),
      invoke<{ supported: boolean; elevated: boolean }>('get_admin_status').catch(() => ({
        supported: false,
        elevated: false,
      })),
    ]);
    settings = loadedSettings;
    adminStatus = loadedAdmin;
    lastKnownLockState = settings.clickThroughLocked;
    if (Array.isArray(loadedCats) && loadedCats.length > 0) {
      catList = loadedCats;
    }
    if (loadedVer) {
      appVersion = loadedVer;
      setUpdateHint(`v${appVersion}`);
    }
    if (resolvedLoc) {
      resolvedBackendLocale = resolvedLoc;
    }
    await setActiveLocaleAsync(settings.language, resolvedBackendLocale);
    onLocaleLoaded(() => {
      syncMenuUI();
    });
    syncMenuUI();
  } catch (err) {
    console.error('Failed to load settings or cats:', err);
    await setActiveLocaleAsync(settings.language, resolvedBackendLocale);
    onLocaleLoaded(() => {
      syncMenuUI();
    });
    syncMenuUI();
  }

  await listen<UpdateProgressEvent>('kuro-update-status', (ev) => {
    handleUpdateProgressEvent(ev.payload, false);
  });

  btnToastInstallEl.addEventListener('click', (e) => {
    e.stopPropagation();
    void triggerInstallUpdate();
  });

  btnToastUnlockEl.addEventListener('click', (e) => {
    e.stopPropagation();
    hideUpdateToast(false);
    void applySettingsPatch({ clickThroughLocked: false });
  });

  btnToastAdminEl?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (currentToastKind === 'wayland') {
      void copyTextToClipboard(WAYLAND_INPUT_FIX_CMD).catch(() => {});
      showUpdateToast(`✓ ${t('menu.copied_hint')}: ${WAYLAND_INPUT_FIX_CMD}`, {
        autoHideMs: 4200,
        kind: 'transient',
      });
      return;
    }
    hideUpdateToast(false);
    void invoke('restart_as_admin');
  });

  btnToastOpenEl.addEventListener('click', (e) => {
    e.stopPropagation();
    const url = latestUpdateInfo?.releaseUrl || 'https://github.com/zhuweileo/xyq-desktop-pet/releases/latest';
    void invoke('open_release_page', { url });
  });

  btnToastCloseEl.addEventListener('click', (e) => {
    e.stopPropagation();
    if (currentToastKind === 'update' && latestUpdateInfo?.hasUpdate) {
      dismissedVersion = latestUpdateInfo.latestVersion;
      saveDismissedVersion(latestUpdateInfo.latestVersion);
      hideUpdateToast(false);
    } else if (currentToastKind === 'admin') {
      saveAdminHintDismissed();
      hideUpdateToast(true);
    } else if (currentToastKind === 'wayland') {
      saveWaylandHintDismissed();
      hideUpdateToast(true);
    } else {
      hideUpdateToast(true);
    }
  });

  // On Linux Wayland without readable `/dev/input/event*` (#178), show a one-time dismissible
  // toast with a 1-click copyable fix command (`sudo usermod -aG input "$USER"`).
  if (!isWindowsPlatform() && !isMacPlatform() && !isWaylandHintDismissed()) {
    window.setTimeout(() => {
      void invoke<{ linuxWaylandInputHint?: boolean }>('get_admin_status')
        .then((st) => {
          if (st?.linuxWaylandInputHint && !updateBusy && currentToastKind === null) {
            showUpdateToast(`🐧 ${t('toast.wayland_input_hint')}`, {
              showAdmin: true,
              adminLabel: t('toast.wayland_copy_cmd'),
              autoHideMs: 16000,
              kind: 'wayland',
            });
          }
        })
        .catch(() => {});
    }, 2200);
  }

  window.addEventListener('resize', () => {
    if (
      !updateToastEl.classList.contains('hidden') &&
      currentToastKind === 'update' &&
      latestUpdateInfo?.hasUpdate &&
      !updateBusy
    ) {
      updateToastTextEl.textContent = formatAvailableUpdateText(latestUpdateInfo.latestVersion);
    }
  });

  if (isMacPlatform()) {
    await listen<boolean>('kuro-trackpad-unavailable', (ev) => {
      padUnavailable = ev.payload;
      syncMenuUI();
    });
    padUnavailable = await invoke<boolean>('trackpad_unavailable').catch(() => false);
    syncMenuUI();
  }

  bindInlineMenuSliderListeners = () => {
  if (scaleSliderEl) {
    const slider = scaleSliderEl;
    slider.addEventListener('pointerdown', () => {
      sliderDragging = true;
    });
    slider.addEventListener('input', () => {
      sliderDragging = true;
      const nextScale = Math.max(0.2, Math.min(1.5, Number(slider.value) / 100));
      updateScaleSliderVisual(nextScale);
      engine?.setRenderScale(nextScale);
    });
    const commitSliderScale = () => {
      sliderDragging = false;
      const nextScale = Math.max(0.2, Math.min(1.5, Number(slider.value) / 100));
      void applySettingsPatch({ scale: nextScale });
    };
    slider.addEventListener('change', commitSliderScale);
    slider.addEventListener('pointerup', () => {
      sliderDragging = false;
    });
  }

  if (scaleValueEl) {
    scaleValueEl.addEventListener('click', (e) => {
      e.stopPropagation();
      sliderDragging = false;
      updateScaleSliderVisual(1.0);
      void applySettingsPatch({ scale: 1.0 });
    });
  }

  if (opacitySliderEl) {
    const slider = opacitySliderEl;
    slider.addEventListener('pointerdown', () => {
      opacitySliderDragging = true;
    });
    slider.addEventListener('input', () => {
      opacitySliderDragging = true;
      const nextOpacity = Math.max(0.2, Math.min(1.0, Number(slider.value) / 100));
      updateOpacitySliderVisual(nextOpacity);
      applyPetOpacity(nextOpacity);
      void invoke('preview_opacity', { opacity: nextOpacity }).catch(() => {});
    });
    const commitSliderOpacity = () => {
      opacitySliderDragging = false;
      const nextOpacity = Math.max(0.2, Math.min(1.0, Number(slider.value) / 100));
      void applySettingsPatch({ opacity: nextOpacity });
    };
    slider.addEventListener('change', commitSliderOpacity);
    slider.addEventListener('pointerup', () => {
      opacitySliderDragging = false;
    });
  }

  if (opacityValueEl) {
    opacityValueEl.addEventListener('click', (e) => {
      e.stopPropagation();
      opacitySliderDragging = false;
      updateOpacitySliderVisual(1.0);
      applyPetOpacity(1.0);
      void invoke('preview_opacity', { opacity: 1.0 }).catch(() => {});
      void applySettingsPatch({ opacity: 1.0 });
    });
  }

  if (volumeSliderEl) {
    const slider = volumeSliderEl;
    slider.addEventListener('pointerdown', () => {
      volumeSliderDragging = true;
    });
    slider.addEventListener('input', () => {
      volumeSliderDragging = true;
      const nextVol = Math.max(0, Math.min(1, Number(slider.value) / 100));
      const nextMuted = nextVol <= 0.001;
      updateVolumeSliderVisual(nextVol, nextMuted);
      catAudio.setMasterVolume(nextVol);
      catAudio.setMuted(nextMuted);
    });
    const commitSliderVolume = () => {
      volumeSliderDragging = false;
      const nextVol = Math.max(0, Math.min(1, Number(slider.value) / 100));
      const nextMuted = nextVol <= 0.001;
      void applySettingsPatch({ soundVolume: nextVol, soundMuted: nextMuted });
    };
    slider.addEventListener('change', commitSliderVolume);
    slider.addEventListener('pointerup', () => {
      volumeSliderDragging = false;
    });
  }

  if (volumeValueEl) {
    volumeValueEl.addEventListener('click', (e) => {
      e.stopPropagation();
      volumeSliderDragging = false;
      const curVol = normalizeVolume(settings.soundVolume);
      const currentlyMuted = Boolean(settings.soundMuted) || curVol <= 0.001;
      const nextVol = currentlyMuted ? (curVol <= 0.001 ? 1.0 : curVol) : 1.0;
      updateVolumeSliderVisual(nextVol, false);
      catAudio.setMasterVolume(nextVol);
      catAudio.setMuted(false);
      void applySettingsPatch({ soundVolume: nextVol, soundMuted: false });
    });
  }
  };

  await listen<AppSettings>('kuro-settings', (ev) => {
    const prevLock = lastKnownLockState;
    settings = ev.payload;
    lastKnownLockState = settings.clickThroughLocked;
    syncMenuUI();
    if (prevLock !== null && prevLock !== settings.clickThroughLocked) {
      if (settings.clickThroughLocked) {
        showUpdateToast(formatLockedToastText(false), {
          showUnlock: true,
          autoHideMs: 4200,
          kind: 'transient',
        });
      } else {
        showUpdateToast(
          window.innerWidth < 260 ? '🔓' : `🔓 ${t('toast.unlocked')}`,
          { autoHideMs: 2200, kind: 'transient' },
        );
      }
    }
  });

  await listen<CatSkinConfig[]>('kuro-cats', (ev) => {
    if (Array.isArray(ev.payload) && ev.payload.length > 0) {
      catList = ev.payload;
      syncMenuUI();
    }
  });

  await listen<number>('kuro-scale-preview', (ev) => {
    if (typeof ev.payload === 'number' && Number.isFinite(ev.payload)) {
      engine?.setRenderScale(Math.max(0.2, Math.min(1.5, ev.payload)));
    }
  });

  await listen<number>('kuro-opacity-preview', (ev) => {
    if (typeof ev.payload === 'number' && Number.isFinite(ev.payload)) {
      applyPetOpacity(ev.payload);
    }
  });

  await listen<{ volume?: number; muted?: boolean }>('kuro-volume-preview', (ev) => {
    if (!ev.payload) return;
    if (typeof ev.payload.volume === 'number' && Number.isFinite(ev.payload.volume)) {
      catAudio.setMasterVolume(normalizeVolume(ev.payload.volume));
    }
    if (typeof ev.payload.muted === 'boolean') {
      catAudio.setMuted(ev.payload.muted);
    }
  });

  let lastDragGlobalX: number | null = null;
  let lastDragGlobalY: number | null = null;
  let dragInFlight = false;
  let nativeDragActive = false;
  let cancelPendingTapVsDrag: (() => void) | null = null;
  let completePendingTapOnGlobalMouseUp: (() => void) | null = null;
  let lastCatTapAt = 0;
  let lastAgentMouseInputAt = 0;
  let lastGlobalMouseMoveAt = 0;
  let lastPointerClientX = -1;
  let lastPointerClientY = -1;
  let lastKbKeyHover = false;
  let activeVirtualKeyVk: number | null = null;
  let virtualKeyAutoReleaseTimer: number | null = null;
  let lastVirtualKeyDownAt = 0;
  let suppressGlobalLeftMouseUp = false;

  const syncKeyboardHoverCursor = (overKey: boolean) => {
    if (overKey === lastKbKeyHover) return;
    lastKbKeyHover = overKey;
    canvas.classList.toggle('kb-key-hover', overKey);
  };

  const hitTestClickableKey = (
    clientX: number,
    clientY: number,
    altKey = false,
  ): KeySpec | null => {
    if (
      privacyActive ||
      nativeDragActive ||
      dragInFlight ||
      shouldUseGamepadNow()
    ) {
      return null;
    }
    if (settings.clickThroughLocked && !altOverride && !altKey) return null;
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY) || clientX < 0 || clientY < 0) {
      return null;
    }
    const hit = engine?.hitTestKeyAtClientPoint(clientX, clientY) ?? null;
    return hit && hit.vkCodes.length > 0 ? hit : null;
  };

  const computeKeySoundPan = (vk: number): number => {
    const kbLayout: KeyboardLayoutId = normalizeKeyboardLayout(settings.keyboardLayout);
    const spec = resolveKeyByVk(vk, kbLayout);
    if (!spec) return 0;
    const layout = getKeyboardLayout(kbLayout);
    const centerU = spec.uStart + spec.uWidth * 0.5;
    const normX = Math.max(0, Math.min(1, centerU / layout.totalUnits));
    return (normX * 2 - 1) * 0.35;
  };

  const releaseVirtualKey = (silent = false) => {
    if (virtualKeyAutoReleaseTimer !== null) {
      window.clearTimeout(virtualKeyAutoReleaseTimer);
      virtualKeyAutoReleaseTimer = null;
    }
    const vk = activeVirtualKeyVk;
    if (vk === null) return;
    activeVirtualKeyVk = null;
    if (!silent && settings.typingSoundEnabled) {
      catAudio.playKeyUp(vk, computeKeySoundPan(vk));
    }
    engine?.onKeyUp(vk);
  };

  const pressVirtualKey = (spec: KeySpec, autoReleaseMs?: number) => {
    const vk = spec.vkCodes[0];
    if (typeof vk !== 'number') return;
    releaseVirtualKey(true);
    activeVirtualKeyVk = vk;
    lastVirtualKeyDownAt = performance.now();
    agentCompanion.notifyRealUserInput();
    if (settings.typingSoundEnabled) {
      catAudio.playKeyDown(vk, computeKeySoundPan(vk));
    }
    engine?.onKeyDown(vk, false, true);
    if (typeof autoReleaseMs === 'number' && autoReleaseMs > 0) {
      virtualKeyAutoReleaseTimer = window.setTimeout(() => {
        virtualKeyAutoReleaseTimer = null;
        releaseVirtualKey(false);
      }, autoReleaseMs);
    }
  };

  const fireCatTap = (clientX: number, clientY: number) => {
    const now = performance.now();
    if (now - lastCatTapAt < 140) return;
    lastCatTapAt = now;
    const zone = engine?.onCatTapAtClientPoint(clientX, clientY) ?? null;
    if (zone && !privacyActive) {
      syncPetInteractionToLive({ kind: 'tap', zone });
    }
  };

  await listen<InputEvent>('kuro-input', (ev) => {
    const p = ev.payload;
    switch (p.kind) {
      case 'keyDown':
        agentCompanion.notifyRealUserInput();
        if (!p.repeat && settings.typingSoundEnabled) {
          catAudio.playKeyDown(p.vk, computeKeySoundPan(p.vk));
        }
        engine?.onKeyDown(p.vk, p.repeat);
        break;
      case 'keyUp':
        if (settings.typingSoundEnabled) {
          catAudio.playKeyUp(p.vk, computeKeySoundPan(p.vk));
        }
        engine?.onKeyUp(p.vk);
        break;
      case 'trackpad':
        lastPadPoints = p.points;
        engine?.onTrackpad(p.points);
        break;
      case 'mouseMove': {
        const moveNow = performance.now();
        lastGlobalMouseMoveAt = moveNow;
        if (moveNow - lastAgentMouseInputAt >= 180) {
          lastAgentMouseInputAt = moveNow;
          agentCompanion.notifyRealUserInput();
        }
        if (canvas.classList.contains('pet-dragging')) {
          const hasPx = Number.isFinite(p.x) && Number.isFinite(p.y);
          const curX = hasPx ? p.x : p.nx;
          const curY = hasPx ? p.y : p.ny;
          const prevX = lastDragGlobalX;
          const prevY = lastDragGlobalY;
          lastDragGlobalX = curX;
          lastDragGlobalY = curY;
          if (prevX !== null && prevY !== null) {
            const vx = hasPx ? (curX - prevX) / 28 : (curX - prevX) * 68;
            const vy = hasPx ? (curY - prevY) / 28 : (curY - prevY) * 40;
            engine?.updateDragVelocity(vx, vy);
            if (!privacyActive) {
              syncPetInteractionToLive({ kind: 'drag', active: true, vx, vy });
            }
          }
        }
        engine?.onGlobalMouseMove(p.nx, p.ny);
        break;
      }
      case 'mouseDown':
        agentCompanion.notifyRealUserInput();
        if (
          p.button === 'left' &&
          hitTestClickableKey(lastPointerClientX, lastPointerClientY, altOverride) !== null
        ) {
          // Clicking KuroCat's own desktop keyboard triggers pure visual/audio key animation
          // without hijacking the character's left hand onto the desk mouse or double-playing mouse click SFX.
          suppressGlobalLeftMouseUp = true;
          break;
        }
        if (settings.typingSoundEnabled) {
          catAudio.playMouseDown(p.button);
        }
        engine?.onMouseDown(p.button, p.point);
        break;
      case 'mouseUp':
        if (p.button === 'left') {
          resolveLinuxMouseUp?.();
          // IMPORTANT: Do NOT cancel pending tap here! The global OS hook delivers `mouseUp`
          // BEFORE WebView2/WKWebView dispatches DOM `mouseup`, so cancelling killed every tap.
          // Instead, disarm the drag hold timer and complete the tap if DOM `mouseup` is dropped.
          completePendingTapOnGlobalMouseUp?.();
          if (activeVirtualKeyVk !== null && virtualKeyAutoReleaseTimer === null) {
            releaseVirtualKey(false);
          }
          if (suppressGlobalLeftMouseUp) {
            suppressGlobalLeftMouseUp = false;
            break;
          }
        }
        if (settings.typingSoundEnabled) {
          catAudio.playMouseUp(p.button);
        }
        engine?.onMouseUp(p.button);
        break;
      case 'mouseWheel':
        agentCompanion.notifyRealUserInput();
        engine?.onMouseWheel(p.delta);
        break;
      case 'privacyTyping':
        engine?.onPrivacyTyping();
        break;
    }
  });

  await listen<number | null>('kuro-bubble-headroom-reset', (ev) => {
    const nextEpoch = typeof ev.payload === 'number' && Number.isFinite(ev.payload) ? ev.payload : undefined;
    resetBubbleHeadroomCss(nextEpoch);
    engine?.resize();
    scheduleAgentBubbleLayout();
  });

  await listen<boolean>('kuro-privacy', (ev) => {
    privacyActive = Boolean(ev.payload);
    if (privacyActive) {
      releaseVirtualKey(true);
      syncKeyboardHoverCursor(false);
    }
    engine?.setPrivacyMode(privacyActive);
    agentCompanion.setPrivacyMode(privacyActive);
  });

  const cleanupTransientPetOverlays = () => {
    releaseVirtualKey(true);
    syncKeyboardHoverCursor(false);
    if (menuEl && !menuEl.classList.contains('hidden')) {
      closeContextMenu();
    }
  };

  await listen<boolean>('kuro-pet-visibility', (ev) => {
    if (!Boolean(ev.payload)) {
      cleanupTransientPetOverlays();
    }
  });

  await listen<boolean>('kuro-pause-guard', (ev) => {
    if (Boolean(ev.payload)) {
      cleanupTransientPetOverlays();
    }
  });

  await listen<AgentCompanionEvent>('kuro-agent-event', (ev) => {
    agentCompanion.handleEvent(ev.payload);
  });

  await listen<PetInteractionEvent>('kuro-pet-interaction', (ev) => {
    if (!ev.payload || privacyActive || !engine) return;
    applyPetInteraction(engine, false, ev.payload);
  });

  await listen<string>('kuro-peek-edge', (ev) => {
    const raw = ev.payload;
    const edge: PeekEdge = raw === 'left' || raw === 'right' ? raw : 'none';
    setAllPeekEdge(edge);
    scheduleAgentBubbleLayout();
  });

  await listen<string>('kuro-peek-preview', (ev) => {
    const raw = ev.payload;
    const edge: PeekEdge = raw === 'left' || raw === 'right' ? raw : 'none';
    setAllPeekPreview(edge);
  });

  await listen<{ clientX?: number; clientY?: number }>('kuro-native-tap', (ev) => {
    if (nativeDragActive || dragInFlight) return;
    if (settings.clickThroughLocked && !altOverride) return;
    const cx = Number(ev.payload?.clientX);
    const cy = Number(ev.payload?.clientY);
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    // Wait briefly so any normal DOM mousedown/mouseup runs first; deduplicated cleanly.
    window.setTimeout(() => {
      if (nativeDragActive || dragInFlight) return;
      if (settings.clickThroughLocked && !altOverride) return;
      if (performance.now() - lastVirtualKeyDownAt < 380) return;
      const keyHit = hitTestClickableKey(cx, cy, altOverride);
      if (keyHit) {
        pressVirtualKey(keyHit, 110);
        return;
      }
      fireCatTap(cx, cy);
    }, 32);
  });

  await listen<boolean>('kuro-native-drag', (ev) => {
    const active = Boolean(ev.payload);
    nativeDragActive = active;
    if (active) {
      // macOS unfocused first-click fallback claimed this drag directly in Rust:
      // cancel any armed JS tap detector and enter lift + velocity sway seamlessly!
      cancelPendingTapVsDrag?.();
      lastDragGlobalX = null;
      lastDragGlobalY = null;
      canvas.classList.add('pet-dragging');
      setAllPeekPreview('none');
      if (currentPeekEdge !== 'none' || (engine?.getPeekEdge() ?? 'none') !== 'none') {
        setAllPeekEdge('none');
        scheduleAgentBubbleLayout();
      }
      engine?.setDragging(true);
      if (!privacyActive) syncPetInteractionToLive({ kind: 'drag', active: true });
    } else if (!dragInFlight) {
      lastDragGlobalX = null;
      lastDragGlobalY = null;
      canvas.classList.remove('pet-dragging');
      engine?.setDragging(false);
      engine?.onMouseUp('left');
      syncPetInteractionToLive({ kind: 'drag', active: false });
      scheduleAgentBubbleLayout();
    }
  });

  try {
    const [activeGame, activeGpuEco] = await Promise.all([
      invoke<boolean>('get_game_active'),
      invoke<boolean>('get_gpu_eco_active').catch(() => false),
    ]);
    gameActive = Boolean(activeGame);
    gpuEcoActive = Boolean(activeGpuEco) || gameActive;
    engine?.setGameActive(gameActive || gpuEcoActive);
    scheduleAgentBubbleLayout();
  } catch {
    // non-Tauri or older backend
  }

  try {
    tabletActive = await invoke<boolean>('get_tablet_active');
    engine?.setTabletActive(shouldUseTabletNow());
  } catch {
    // non-Tauri or older backend
  }

  await listen<{ active?: boolean; source?: string | null }>('kuro-tablet-active', (ev) => {
    tabletActive = Boolean(ev.payload?.active);
    engine?.setTabletActive(shouldUseTabletNow());
  });

  try {
    gamepadActive = await invoke<boolean>('get_gamepad_active');
    engine?.setGamepadActive(shouldUseGamepadNow());
    scheduleAgentBubbleLayout();
  } catch {
    // non-Tauri or older backend
  }

  await listen<{
    active?: boolean;
    lx: number;
    ly: number;
    rx: number;
    ry: number;
    lt: number;
    rt: number;
    buttons: number;
  }>('kuro-gamepad', (ev) => {
    const p = ev.payload;
    if (!p) return;
    const prevActive = gamepadActive;
    gamepadActive = Boolean(p.active);
    if (gamepadActive !== prevActive) {
      engine?.setGamepadActive(shouldUseGamepadNow());
    }
    if (shouldUseGamepadNow()) {
      agentCompanion.notifyRealUserInput();
      engine?.onGamepadState(p);
    }
  });

  await listen<{ active?: boolean; gameName?: string | null; needsAdmin?: boolean; gpuEco?: boolean }>('kuro-game-active', (ev) => {
    gameActive = Boolean(ev.payload?.active);
    gpuEcoActive = Boolean(ev.payload?.gpuEco) || gameActive;
    engine?.setGameActive(gameActive || gpuEcoActive);
    scheduleAgentBubbleLayout();

    if (
      isWindowsPlatform() &&
      gameActive &&
      ev.payload?.needsAdmin &&
      !updateBusy &&
      !adminHintShownThisSession &&
      !isAdminHintDismissed()
    ) {
      adminHintShownThisSession = true;
      showUpdateToast(formatAdminGameToastText(), {
        showAdmin: true,
        autoHideMs: 14000,
        kind: 'admin',
      });
    }
  });

  let lastPetHover = false;
  let lastBackendCursorAt = 0;
  let prevInsideWindow = false;
  let prevOverCat = false;
  let prevAltOverride = false;
  let prevNearLocalGaze = false;
  await listen<WindowCursorInfo>('kuro-cursor', (ev) => {
    lastBackendCursorAt = performance.now();
    const c = ev.payload;
    const nextAltOverride = Boolean(c.altOverride);
    const altChanged = nextAltOverride !== prevAltOverride;
    altOverride = nextAltOverride;

    let handledInside = false;
    if (c.insideWindow) {
      const rect = canvas.getBoundingClientRect();
      if (rect.width >= 4 && rect.height >= 4) {
        handledInside = true;
        const cx = rect.left + c.relX * rect.width;
        const cy = rect.top + c.relY * rect.height;
        lastPointerClientX = cx;
        lastPointerClientY = cy;
        syncKeyboardHoverCursor(hitTestClickableKey(cx, cy, altOverride) !== null);
      }
    }
    if (!handledInside && (prevInsideWindow || lastPointerClientX !== -1 || lastPointerClientY !== -1)) {
      lastPointerClientX = -1;
      lastPointerClientY = -1;
      syncKeyboardHoverCursor(false);
    }

    // In default 'screen' eye-gaze mode, `kuro-input` mouseMove already drives global eye gaze
    // once the cursor is outside the character's local-gaze blend halo (dist > 0.82). Skip redundant
    // `onWindowCursor` calls & wakeRendering() while drafting/working far away from the pet (#152),
    // unless global `mouseMove` is silent (> 1.5s, e.g. missing XRecord) so eye tracking stays live.
    const nearLocalGaze = Math.hypot(c.relX - 0.5, c.relY - 0.42) <= 0.9;
    const globalMouseSilent = performance.now() - lastGlobalMouseMoveAt > 1500;
    const needsWindowCursor =
      settings.eyeGazeMode === 'window' ||
      globalMouseSilent ||
      c.insideWindow ||
      prevInsideWindow ||
      c.overCat ||
      prevOverCat ||
      nextAltOverride ||
      altChanged ||
      nearLocalGaze ||
      prevNearLocalGaze;
    if (needsWindowCursor) {
      engine?.onWindowCursor(c.relX, c.relY, c.overCat);
    }

    prevInsideWindow = handledInside;
    prevOverCat = Boolean(c.overCat);
    prevAltOverride = nextAltOverride;
    prevNearLocalGaze = nearLocalGaze;

    const interactive = !settings.clickThroughLocked || altOverride;
    const petHover = c.overCat && interactive;
    if (petHover !== lastPetHover) {
      lastPetHover = petHover;
      canvas.classList.toggle('pet-hover', petHover);
    }
  });

  // Pure-Wayland / XWayland local pointer fallback: when backend global cursor polling
  // (`kuro-cursor`) is silent for >500ms, keep eye tracking and hover petting responsive via DOM events.
  if (!isWindowsPlatform() && !isMacPlatform()) {
    window.addEventListener('mousemove', (e) => {
      if (performance.now() - lastBackendCursorAt < 500) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) return;
      const relX = (e.clientX - rect.left) / rect.width;
      const relY = (e.clientY - rect.top) / rect.height;
      const zone = engine?.hitTestCatZoneAtClientPoint(e.clientX, e.clientY) ?? null;
      const interactive = !settings.clickThroughLocked || altOverride || e.altKey;
      const overCat = interactive && zone !== null;
      engine?.onWindowCursor(relX, relY, overCat);
      if (overCat !== lastPetHover) {
        lastPetHover = overCat;
        canvas.classList.toggle('pet-hover', overCat);
      }
    });
    window.addEventListener('mouseleave', () => {
      if (performance.now() - lastBackendCursorAt < 500) return;
      engine?.onWindowCursor(-1, -1, false);
      if (lastPetHover) {
        lastPetHover = false;
        canvas.classList.remove('pet-hover');
      }
    });
  }

  const handleCanvasMouseMove = (e: MouseEvent) => {
    lastPointerClientX = e.clientX;
    lastPointerClientY = e.clientY;
    syncKeyboardHoverCursor(hitTestClickableKey(e.clientX, e.clientY, e.altKey) !== null);
  };

  const handleCanvasMouseLeave = () => {
    lastPointerClientX = -1;
    lastPointerClientY = -1;
    syncKeyboardHoverCursor(false);
  };

  canvas.addEventListener('mousemove', handleCanvasMouseMove);
  canvas.addEventListener('mouseleave', handleCanvasMouseLeave);

  // Left-click: quick tap (< 6px / < 320ms) pokes nose/tail/chin/head; drag >= 6px enters scruffed drag mode!
  // Windows, macOS, and Linux X11 all use native 120Hz `start_pet_drag` (bypassing Aero Snap & KWin/DDE Quick-Tiling
  // / Multitasking View / 150px minimum-size move blocks), with automatic fallback to `startDragging()` on pure Wayland.
  const usesNativeDrag = isTauriRuntime;
  let resolveLinuxMouseUp: (() => void) | null = null;
  const waitForFallbackMouseUp = (): Promise<void> =>
    new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolveLinuxMouseUp = null;
        window.removeEventListener('mouseup', finish);
        window.removeEventListener('blur', finish);
        window.clearTimeout(timer);
        resolve();
      };
      resolveLinuxMouseUp = finish;
      window.addEventListener('mouseup', finish, { once: true });
      window.addEventListener('blur', finish, { once: true });
      const timer = window.setTimeout(finish, 15000);
    });

  const runPetWindowDrag = async () => {
    if (dragInFlight) return;
    releaseVirtualKey(true);
    syncKeyboardHoverCursor(false);
    dragInFlight = true;
    lastDragGlobalX = null;
    lastDragGlobalY = null;
    canvas.classList.add('pet-dragging');
    // Pulling from edge immediately pops out of peek mode into lifted drag!
    // Let backend `start_pet_drag` (Win/macOS) or `wait_linux_drag_end` (Linux X11) atomically read & clear
    // `state.peek_edge` so `pulled_from_edge` suppression has zero IPC race conditions.
    const wasPeeking =
      currentPeekEdge !== 'none' ||
      (engine?.getPeekEdge() ?? 'none') !== 'none';
    setAllPeekPreview('none');
    if (wasPeeking) {
      setAllPeekEdge('none');
      scheduleAgentBubbleLayout();
    }
    engine?.setDragging(true);
    if (!privacyActive) syncPetInteractionToLive({ kind: 'drag', active: true });
    let usedFallbackDrag = false;
    try {
      if (usesNativeDrag) {
        // Windows, macOS, and Linux X11 use native 120Hz `start_pet_drag`, which coordinates
        // `state.dragging` internally. Do NOT pre-call `set_dragging(true)` beforehand; only call
        // `set_dragging` when falling back to `getCurrentWindow().startDragging()` (e.g. pure Wayland).
        const nativeHandled = await invoke<boolean>('start_pet_drag').catch(() => false);
        if (!nativeHandled) {
          usedFallbackDrag = true;
          if (wasPeeking) {
            void invoke('set_peek_edge', { edge: 'none' }).catch(() => {});
          }
          void invoke('set_dragging', { dragging: true });
          await getCurrentWindow().startDragging();
          if (!isWindowsPlatform() && !isMacPlatform()) {
            await waitForFallbackMouseUp();
          }
        }
      } else {
        usedFallbackDrag = true;
        void invoke('set_dragging', { dragging: true });
        await getCurrentWindow().startDragging();
        // On Linux, GTK `begin_move_drag` resolves immediately (~1ms) before mouse release:
        // wait until the user actually releases Button 1 (with live 200ms edge-peek preview on X11,
        // or falling back to `mouseUp` event on pure Wayland without X11).
        const linuxWaited = await invoke<boolean>('wait_linux_drag_end').catch(() => false);
        if (!linuxWaited) {
          if (wasPeeking) {
            void invoke('set_peek_edge', { edge: 'none' }).catch(() => {});
          }
          await waitForFallbackMouseUp();
        }
      }
    } finally {
      dragInFlight = false;
      lastDragGlobalX = null;
      lastDragGlobalY = null;
      canvas.classList.remove('pet-dragging');
      engine?.setDragging(false);
      engine?.onMouseUp('left');
      syncPetInteractionToLive({ kind: 'drag', active: false });
      if (usedFallbackDrag) {
        void invoke('set_dragging', { dragging: false });
      }
      void invoke<string>('sync_peek_edge_after_drag')
        .then((raw) => {
          const edge: PeekEdge = raw === 'left' || raw === 'right' ? raw : 'none';
          setAllPeekEdge(edge);
          scheduleAgentBubbleLayout();
          return invoke('save_window_pos');
        })
        .catch(() => {
          scheduleAgentBubbleLayout();
          void invoke('save_window_pos').catch(() => {});
        });
    }
  };

  const handleCanvasMouseDown = async (e: MouseEvent) => {
    if (e.button !== 0) return;
    closeContextMenu();
    if (settings.clickThroughLocked && !altOverride && !e.altKey) return;
    if (nativeDragActive || dragInFlight) return;

    const downX = e.clientX;
    const downY = e.clientY;
    const downAt = performance.now();

    // Direct desktop keyboard click: animates keycap depression, paw/tail strike, bubble & typing SFX
    // without injecting any real OS keystroke! Moving >= 6px seamlessly transitions into pet drag.
    const clickedKey = hitTestClickableKey(downX, downY, e.altKey);
    if (clickedKey) {
      e.preventDefault();
      pressVirtualKey(clickedKey);
      const DRAG_THRESHOLD_PX = 6;
      let settled = false;
      const cleanupKeyClick = () => {
        window.removeEventListener('mousemove', onKeyMove);
        window.removeEventListener('mouseup', onKeyUp);
        if (cancelPendingTapVsDrag === onKeyCancel) cancelPendingTapVsDrag = null;
        if (completePendingTapOnGlobalMouseUp === onKeyGlobalUp) {
          completePendingTapOnGlobalMouseUp = null;
        }
      };
      const onKeyMove = (ev: MouseEvent) => {
        if (settled) return;
        if (Math.hypot(ev.clientX - downX, ev.clientY - downY) >= DRAG_THRESHOLD_PX) {
          settled = true;
          cleanupKeyClick();
          releaseVirtualKey(true);
          if (!nativeDragActive) void runPetWindowDrag();
        }
      };
      const onKeyUp = () => {
        if (settled) return;
        settled = true;
        cleanupKeyClick();
        releaseVirtualKey(false);
      };
      const onKeyGlobalUp = () => {
        if (settled) return;
        settled = true;
        cleanupKeyClick();
        releaseVirtualKey(false);
      };
      const onKeyCancel = () => {
        if (settled) return;
        settled = true;
        cleanupKeyClick();
        releaseVirtualKey(true);
      };
      cancelPendingTapVsDrag?.();
      cancelPendingTapVsDrag = onKeyCancel;
      completePendingTapOnGlobalMouseUp = onKeyGlobalUp;
      window.addEventListener('mousemove', onKeyMove);
      window.addEventListener('mouseup', onKeyUp);
      return;
    }

    // On Linux, startDragging() fires immediately on mousedown outside the crisp nose/chin hotspots;
    // on nose/chin we still detect >= 6px movement so dragging from the face works while a quick tap reacts!
    if (!usesNativeDrag) {
      const zone = engine?.hitTestCatZoneAtClientPoint(downX, downY) ?? null;
      if (zone !== 'nose' && zone !== 'chin') {
        await runPetWindowDrag();
        return;
      }
      const DRAG_THRESHOLD_PX = 6;
      const TAP_MAX_MS = 320;
      let settled = false;
      let globalUpFallbackTimer: number | null = null;
      const cleanupLinux = () => {
        window.removeEventListener('mousemove', onLinuxMove);
        window.removeEventListener('mouseup', onLinuxUp);
        if (globalUpFallbackTimer !== null) {
          window.clearTimeout(globalUpFallbackTimer);
          globalUpFallbackTimer = null;
        }
        if (cancelPendingTapVsDrag === onLinuxCancel) cancelPendingTapVsDrag = null;
        if (completePendingTapOnGlobalMouseUp === onLinuxGlobalUp) {
          completePendingTapOnGlobalMouseUp = null;
        }
      };
      const onLinuxMove = (ev: MouseEvent) => {
        if (settled) return;
        if (Math.hypot(ev.clientX - downX, ev.clientY - downY) >= DRAG_THRESHOLD_PX) {
          settled = true;
          cleanupLinux();
          void runPetWindowDrag();
        }
      };
      const onLinuxUp = (ev: MouseEvent) => {
        if (settled) return;
        settled = true;
        cleanupLinux();
        const dt = performance.now() - downAt;
        const dist = Math.hypot(ev.clientX - downX, ev.clientY - downY);
        if (dist < DRAG_THRESHOLD_PX && dt <= TAP_MAX_MS) {
          fireCatTap(downX, downY);
        }
      };
      const onLinuxGlobalUp = () => {
        if (settled || globalUpFallbackTimer !== null) return;
        const dt = performance.now() - downAt;
        globalUpFallbackTimer = window.setTimeout(() => {
          globalUpFallbackTimer = null;
          if (settled) return;
          settled = true;
          cleanupLinux();
          if (!nativeDragActive && !dragInFlight && dt <= TAP_MAX_MS) {
            fireCatTap(downX, downY);
          }
        }, 28);
      };
      const onLinuxCancel = () => {
        if (settled) return;
        settled = true;
        cleanupLinux();
      };
      cancelPendingTapVsDrag?.();
      cancelPendingTapVsDrag = onLinuxCancel;
      completePendingTapOnGlobalMouseUp = onLinuxGlobalUp;
      window.addEventListener('mousemove', onLinuxMove);
      window.addEventListener('mouseup', onLinuxUp);
      return;
    }

    // On Windows & macOS (native 120Hz start_pet_drag), wait up to 6px movement or 320ms hold
    // to cleanly separate Tap (boop nose/head or poke tail) vs Scruff Drag!
    const DRAG_THRESHOLD_PX = 6;
    const TAP_MAX_MS = 320;
    let settled = false;
    let holdTimer: number | null = null;
    let globalUpFallbackTimer: number | null = null;

    const cleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (holdTimer !== null) {
        window.clearTimeout(holdTimer);
        holdTimer = null;
      }
      if (globalUpFallbackTimer !== null) {
        window.clearTimeout(globalUpFallbackTimer);
        globalUpFallbackTimer = null;
      }
      if (cancelPendingTapVsDrag === onCancel) {
        cancelPendingTapVsDrag = null;
      }
      if (completePendingTapOnGlobalMouseUp === onGlobalUp) {
        completePendingTapOnGlobalMouseUp = null;
      }
    };

    const beginDrag = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (nativeDragActive) return;
      void runPetWindowDrag();
    };

    const onMove = (ev: MouseEvent) => {
      if (Math.hypot(ev.clientX - downX, ev.clientY - downY) >= DRAG_THRESHOLD_PX) {
        beginDrag();
      }
    };

    const onUp = (ev: MouseEvent) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (nativeDragActive) return;
      const dt = performance.now() - downAt;
      const dist = Math.hypot(ev.clientX - downX, ev.clientY - downY);
      if (dist < DRAG_THRESHOLD_PX && dt <= TAP_MAX_MS) {
        fireCatTap(downX, downY);
      }
    };

    const onGlobalUp = () => {
      if (settled) return;
      // Left button is already released at OS level: disarm drag hold immediately!
      if (holdTimer !== null) {
        window.clearTimeout(holdTimer);
        holdTimer = null;
      }
      if (globalUpFallbackTimer !== null) return;
      const dt = performance.now() - downAt;
      globalUpFallbackTimer = window.setTimeout(() => {
        globalUpFallbackTimer = null;
        if (settled) return;
        settled = true;
        cleanup();
        if (!nativeDragActive && !dragInFlight && dt <= TAP_MAX_MS) {
          fireCatTap(downX, downY);
        }
      }, 28);
    };

    const onCancel = () => {
      if (settled) return;
      settled = true;
      cleanup();
    };

    cancelPendingTapVsDrag?.();
    cancelPendingTapVsDrag = onCancel;
    completePendingTapOnGlobalMouseUp = onGlobalUp;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    holdTimer = window.setTimeout(beginDrag, TAP_MAX_MS);
  };
  canvas.addEventListener('mousedown', handleCanvasMouseDown);

  // Right-click opens sleek dark glass settings menu
  const handleCanvasContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    if (settings.clickThroughLocked && !altOverride && !e.altKey) return;
    openContextMenu(e.clientX, e.clientY);
  };
  canvas.addEventListener('contextmenu', handleCanvasContextMenu);
  const handleCanvasDblClick = () => {
    if (currentPeekEdge !== 'none' || (engine?.getPeekEdge() ?? 'none') !== 'none') {
      setAllPeekEdge('none');
      scheduleAgentBubbleLayout();
      void invoke('set_peek_edge', { edge: 'none' }).catch(() => {});
    }
  };
  canvas.addEventListener('dblclick', handleCanvasDblClick);

  // Cross-platform browser accelerator blocker (macOS WKWebView & Linux WebKitGTK lack Windows SetAreBrowserAcceleratorKeysEnabled)
  window.addEventListener(
    'keydown',
    (e) => {
      const k = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      const isReload = e.key === 'F5' || (mod && k === 'r');
      const isBrowserChrome = mod && (k === 'p' || k === 'f' || k === 'g' || k === '+' || k === '-' || k === '=' || k === '0');
      const isHistoryNav = e.altKey && !mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight');
      if (isReload || isBrowserChrome || isHistoryNav) {
        e.preventDefault();
      }
    },
    true,
  );

  // Side menu window auto-closes on its own focus loss; do NOT close on main blur (clicking the menu blurs main!)
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.isComposing) {
      closeContextMenu();
    }
  });

  bindInlineMenuActionListeners = () => {
  menuEl?.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>(
      '[data-action], [data-scale], [data-breed], [data-tabletmode], [data-gamepadmode], [data-eyegazemode], [data-kblayout], [data-kborient], [data-pointer], [data-finish], [data-fpscap], [data-lang]',
    );
    if (!target) return;

    const fpsAttr = target.dataset.fpscap;
    if (fpsAttr === '0' || fpsAttr === '30') {
      void applySettingsPatch({ fpsCap: fpsAttr === '30' ? 30 : 0 });
      return;
    }

    const langAttr = target.dataset.lang;
    if (langAttr) {
      void applySettingsPatch({ language: normalizeLanguageSetting(langAttr) });
      return;
    }

    const tabletAttr = target.dataset.tabletmode;
    if (tabletAttr === 'auto' || tabletAttr === 'mouse' || tabletAttr === 'tablet') {
      void applySettingsPatch({ tabletMode: tabletAttr });
      return;
    }

    const gamepadAttr = target.dataset.gamepadmode;
    if (gamepadAttr === 'auto' || gamepadAttr === 'off' || gamepadAttr === 'on') {
      void applySettingsPatch({ gamepadMode: gamepadAttr });
      return;
    }

    const eyeGazeAttr = target.dataset.eyegazemode;
    if (eyeGazeAttr === 'screen' || eyeGazeAttr === 'window') {
      void applySettingsPatch({ eyeGazeMode: eyeGazeAttr });
      return;
    }

    const pointer = target.dataset.pointer;
    if (pointer === 'mouse' || pointer === 'trackpad') {
      void applySettingsPatch({ trackpadEnabled: pointer === 'trackpad' });
      return;
    }

    const finish = target.dataset.finish;
    if (finish === 'black' || finish === 'white') {
      void applySettingsPatch({ whiteKeyboard: finish === 'white' });
      return;
    }

    const kbLayoutAttr = target.dataset.kblayout;
    if (isKeyboardLayoutId(kbLayoutAttr)) {
      void applySettingsPatch({ keyboardLayout: kbLayoutAttr });
      closeContextMenu();
      return;
    }

    const kbOrientAttr = target.dataset.kborient;
    if (kbOrientAttr === 'cat' || kbOrientAttr === 'viewer') {
      void applySettingsPatch({ keyboardOrientation: kbOrientAttr });
      closeContextMenu();
      return;
    }

    const breedAttr = target.dataset.breed;
    if (breedAttr) {
      void applySettingsPatch({ catBreed: breedAttr });
      closeContextMenu();
      return;
    }

    const scaleAttr = target.dataset.scale;
    if (scaleAttr) {
      void applySettingsPatch({ scale: Number(scaleAttr) });
      closeContextMenu();
      return;
    }

    switch (target.dataset.action) {
      case 'toggle-privacy':
        void applySettingsPatch({ privacyPasswordGuard: !(settings.privacyPasswordGuard !== false) });
        break;
      case 'toggle-bubbles':
        void applySettingsPatch({ showKeyBubbles: !settings.showKeyBubbles });
        break;
      case 'toggle-lock':
        void applySettingsPatch({ clickThroughLocked: !settings.clickThroughLocked });
        closeContextMenu();
        break;
      case 'toggle-sound':
        void applySettingsPatch({ soundEnabled: !settings.soundEnabled });
        break;
      case 'toggle-typing-sound':
        void applySettingsPatch({ typingSoundEnabled: !settings.typingSoundEnabled });
        break;
      case 'toggle-mute': {
        const curVol = normalizeVolume(settings.soundVolume);
        const currentlyMuted = Boolean(settings.soundMuted) || curVol <= 0.001;
        if (currentlyMuted) {
          const nextVol = curVol <= 0.001 ? 0.5 : curVol;
          void applySettingsPatch({ soundMuted: false, soundVolume: nextVol });
        } else {
          void applySettingsPatch({ soundMuted: true });
        }
        break;
      }
      case 'toggle-top':
        void applySettingsPatch({ alwaysOnTop: !settings.alwaysOnTop });
        break;
      case 'toggle-yield-fullscreen':
        void applySettingsPatch({ yieldOnFullscreen: !settings.yieldOnFullscreen });
        break;
      case 'toggle-autostart':
        void invoke<AppSettings>('set_autostart_mode', {
          autostart: !settings.autostart,
          autostartAdmin: false,
        })
          .then((saved) => {
            settings = { ...settings, ...saved };
            syncMenuUI();
          })
          .catch(() => {
            syncMenuUI();
          });
        break;
      case 'toggle-autostart-admin':
        if (adminStatus.supported) {
          void invoke<AppSettings>('set_autostart_mode', {
            autostart: true,
            autostartAdmin: !(settings.autostart && settings.autostartAdmin),
          })
            .then((saved) => {
              settings = { ...settings, ...saved };
              syncMenuUI();
            })
            .catch(() => {
              syncMenuUI();
            });
        }
        break;
      case 'toggle-mcp':
        void applySettingsPatch({ mcpEnabled: !settings.mcpEnabled });
        break;
      case 'copy-mcp':
        void copyMcpConfig();
        break;
      case 'copy-hooks':
        void copyAgentHooksConfig();
        break;
      case 'restart-admin':
        if (adminStatus.supported && !adminStatus.elevated) {
          closeContextMenu();
          void invoke('restart_as_admin').catch(() => {});
        }
        break;
      case 'desktop-shortcut':
        void createDesktopShortcut();
        break;
      case 'check-update':
        void triggerManualUpdateCheck();
        break;
      case 'reset-pos':
        void invoke('reset_position');
        closeContextMenu();
        break;
      case 'quit':
        void invoke('quit_app');
        break;
    }
  });
  };

  // On Windows 7/8 (where Microsoft WebView2 does not support DirectComposition alpha),
  // stream the live 2D Canvas RGBA pixels via zero-copy binary IPC to a native Win32
  // UpdateLayeredWindow(ULW_ALPHA) presenter window for true 256-level per-pixel anti-aliased
  // transparency (zero white box, zero jagged edges) on both Aero and Win7 Basic desktops.
  try {
    const useWin7Ulw = await invoke<boolean>('is_win7_ulw_mode');
    if (useWin7Ulw) {
      isWin7Ulw = true;
      applyPetOpacity(settings.opacity);
      activateRenderEngine();
      document.documentElement.classList.add('win7-ulw-mode');
      const petCtx = canvas.getContext('2d');
      let win7Visible = true;
      let frameBusy = false;
      let lastPresentMs = 0;
      let lastFrameKey = '';
      let lastOverlayKey = '';

      const syncWin7Overlay = (focusMenu = false) => {
        const dpr = Math.max(window.devicePixelRatio || 1, 1);
        const physW = Math.max(1, Math.round(window.innerWidth * dpr));
        const physH = Math.max(1, Math.round(window.innerHeight * dpr));
        const rects: number[] = [];

        if (menuEl && !menuEl.classList.contains('hidden')) {
          const r = menuEl.getBoundingClientRect();
          if (r.width > 2 && r.height > 2) {
            rects.push(
              Math.max(0, Math.floor(r.left * dpr)),
              Math.max(0, Math.floor(r.top * dpr)),
              Math.min(physW, Math.ceil(r.right * dpr)),
              Math.min(physH, Math.ceil(r.bottom * dpr)),
              Math.round(12 * dpr),
            );
          }
        }
        if (updateToastEl && !updateToastEl.classList.contains('hidden')) {
          const r = updateToastEl.getBoundingClientRect();
          if (r.width > 2 && r.height > 2) {
            const top = Math.max(0, Math.floor(r.top * dpr));
            const bot = Math.min(physH, Math.ceil(r.bottom * dpr));
            rects.push(
              Math.max(0, Math.floor(r.left * dpr)),
              top,
              Math.min(physW, Math.ceil(r.right * dpr)),
              bot,
              Math.max(8, Math.round((bot - top) / 2)),
            );
          }
        }

        const key = rects.join(',');
        if (!focusMenu && key === lastOverlayKey) return;
        lastOverlayKey = key;
        void invoke('win7_sync_overlay', { rects, focusMenu });
      };
      syncWin7OverlayFn = syncWin7Overlay;

      await listen<{ x: number; y: number }>('kuro-win7-contextmenu', (ev) => {
        openContextMenu(ev.payload.x, ev.payload.y);
      });
      await listen('kuro-win7-close-menu', () => {
        closeContextMenu();
      });
      await listen<boolean>('kuro-win7-visibility', (ev) => {
        win7Visible = Boolean(ev.payload);
        if (win7Visible) {
          lastFrameKey = '';
        }
      });

      const presentWin7Frame = () => {
        if (!win7Visible || frameBusy || !petCtx) return;
        const now = performance.now();
        if (now - lastPresentMs < 28) return;
        const w = canvas.width;
        const h = canvas.height;
        if (w < 8 || h < 8) return;

        const imgData = petCtx.getImageData(0, 0, w, h);
        const u32 = new Uint32Array(
          imgData.data.buffer,
          imgData.data.byteOffset,
          imgData.data.byteLength >>> 2,
        );
        let hash = 2166136261 >>> 0;
        hash = Math.imul(hash ^ w, 16777619) >>> 0;
        hash = Math.imul(hash ^ h, 16777619) >>> 0;
        for (let i = 0; i < u32.length; i++) {
          hash = Math.imul(hash ^ u32[i], 16777619) >>> 0;
        }
        const key = `${w}x${h}:${hash}`;
        if (key === lastFrameKey) return;

        lastFrameKey = key;
        lastPresentMs = now;
        frameBusy = true;
        const payload = new Uint8Array(
          imgData.data.buffer,
          imgData.data.byteOffset,
          imgData.data.byteLength,
        );
        void invoke('win7_present_frame', payload, {
          headers: { 'x-w': String(w), 'x-h': String(h) },
        }).finally(() => {
          frameBusy = false;
        });
      };

      win7AfterRenderHook = presentWin7Frame;
      if (engine) {
        engine.onAfterRender = presentWin7Frame;
      }
      // Kick initial presentation immediately & keep overlay bounds in sync if toast/menu resizes
      setTimeout(presentWin7Frame, 30);
      setInterval(() => syncWin7Overlay(false), 200);
    }
  } catch {
    // Non-Win7 or unsupported: keep native transparency untouched
  }

  // Issue #41 safety reminder: when click-through lock was persisted across restarts,
  // briefly show a one-click [解锁] toast so users can never feel trapped (even at 20%-36% scale).
  if (
    settings.clickThroughLocked &&
    !(settings.obsEnabled && settings.obsHidePet) &&
    !(settings.liveCaptureEnabled && settings.liveHidePet)
  ) {
    showUpdateToast(formatLockedToastText(true), {
      showUnlock: true,
      autoHideMs: 5200,
      kind: 'transient',
    });
  }

  // If the background updater already discovered a release before the webview finished loading, show it.
  try {
    const cachedUpd = await invoke<UpdateInfo | null>('get_cached_update_info');
    if (cachedUpd?.hasUpdate) {
      latestUpdateInfo = cachedUpd;
      setUpdateHint(`⬆ v${cachedUpd.latestVersion}`, 'ready');
      if (updateToastEl.classList.contains('hidden')) {
        showPendingUpdateToast();
      }
    }
  } catch {
    // Ignore if command unavailable
  }
}

void bootstrap();
