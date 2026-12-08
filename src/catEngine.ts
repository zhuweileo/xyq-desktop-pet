import {
  KEYBOARD_LAYOUTS,
  getKeyboardLayout,
  normalizeKeyboardLayout,
  type KeySpec,
  type KeyboardLayoutId,
  formatBubbleForVk,
  resolveKeyByVk,
} from './keyboardLayout';
import { macbookFinishes } from './macbookFinish';
import { paintMacBookLegend } from './macbookLegend';
import {
  drawClickMark,
  PAD_DEPTH_RATIO,
  PAD_USABLE,
  padCenterDepth,
  padPosition,
  Trackpad,
  type PadPoint,
} from './trackpad';
import { catAudio } from './audio';
import { t } from './i18n';
import type { CatSkinConfig } from './catSkins';
import {
  GameCharacterRenderer,
  type CharacterEmotionKind,
  type GameCharacterLayout,
} from './gameCharacterRenderer';
import { DEFAULT_CHARACTER_ID, getGameCharacter } from './gameCharacters';
import { GAMEPAD_BTN, type GamepadInputState } from './gamepadTypes';
import type { PetInteractionEvent, PetTapZone } from './petInteraction';
import type { KeyboardOrientation } from './tailKeyTypes';
import { computeDesktop2DViewportTransform } from './cat2dMath';

export const LOGICAL_W = 420;
export const LOGICAL_H = 440;
export type CatBreed = string;
export { type KeyboardOrientation };

interface Vec2 {
  x: number;
  y: number;
}

export type CatHitZone = 'nose' | 'chin' | 'tail' | 'head' | 'body' | null;
export type PeekEdge = 'none' | 'left' | 'right';

interface KeyBubble {
  id: number;
  label: string;
  isSpace: boolean;
  x: number;
  targetX: number;
  y: number;
  targetY: number;
  rot: number;
  createdAt: number;
  lifetime: number;
}

interface KeyAnim {
  pressed: boolean;
  pressAmount: number;
  lastHitAt: number;
}

/**
 * 240Hz sub-stepped second-order damped harmonic spring.
 */
class Spring {
  public x: number;
  public v = 0;
  public hz: number;
  public damping: number;

  constructor(initial = 0, hz = 2.4, damping = 0.72) {
    this.x = initial;
    this.hz = hz;
    this.damping = damping;
  }

  public step(target: number, dt: number): number {
    const w = 2 * Math.PI * this.hz;
    const n = Math.max(1, Math.ceil(dt * 240));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (w * w * (target - this.x) - 2 * this.damping * w * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }

  public kick(dv: number): void {
    this.v += dv;
  }
}

function parseHexRgb(color: string): [number, number, number] | null {
  const c = color.trim();
  const hex = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ];
  }
  const rgb = c.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (rgb) {
    return [parseFloat(rgb[1]), parseFloat(rgb[2]), parseFloat(rgb[3])];
  }
  return null;
}

function isDarkColor(color: string): boolean {
  const rgb = parseHexRgb(color);
  if (!rgb) return false;
  const lum = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
  return lum < 150;
}

type RenderPacingTier = 'action' | 'ambient' | 'idle' | 'sleep';

const ACTION_RENDER_AFTER_MS = 2200;
const AMBIENT_RENDER_AFTER_MS = 1800;
const AMBIENT_FRAME_MS = 44;
const IDLE_FRAME_MS = 66;
const DEEP_SLEEP_FRAME_MS = 100;
const KEYBOARD_HIT_HALF_WIDTH_RATIO = 0.54;
const KEYBOARD_HIT_HALF_HEIGHT_RATIO = 0.56;

export class KuroCatEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private rafId: number | null = null;
  private idleFrameTimer: number | null = null;
  private pacingTier: RenderPacingTier = 'action';
  private directRafPrevMs = 0;
  private lastRenderMs = 0;
  private lastRenderPerfMs = 0;
  private vsyncMs = 16.67;
  private vsyncSamples = 0;
  private highRefreshHits = 0;
  private gameActive = false;
  private kbCacheCanvas: HTMLCanvasElement | null = null;
  private kbCacheKey = '';
  private lastActionAt = 0;
  private lastAmbientAt = 0;
  private lastTime = 0;
  private elapsed = 0;

  public showKeyBubbles = true;
  public privacyMode = false;
  public onAfterRender: (() => void) | null = null;
  public onDeepSleep: (() => void) | null = null;
  public onInteractionSync: ((ev: PetInteractionEvent) => void) | null = null;
  public catBreed: CatBreed = DEFAULT_CHARACTER_ID;
  public keyboardLayout: KeyboardLayoutId = '65';
  public keyboardOrientation: KeyboardOrientation = 'cat';

  private whiteKeyboard = false;
  private renderScale = 1.0;
  private chromaKeyBg: string | null = null;
  private embedded = false;
  private fpsCap = 0;
  private eyeGazeMode: 'screen' | 'window' = 'screen';
  private lastDt = 1 / 60;

  private readonly character: GameCharacterRenderer;
  private skinAccentColor: string;
  private skinAccentSideColor: string;

  private readonly pad = new Trackpad();
  private readonly padWidth = 80;

  private logicalW = 420;
  private logicalH = 440;
  private charCenterX = 192;
  private kbCenterX = 234;
  private kbCenterY = 353;
  private kbWidth = 266;
  private kbHeight = 74;
  private kbTiltRad = (3.4 * Math.PI) / 180;

  private mouseVisible = true;
  private tabletActive = false;
  private gamepadActive = false;
  private gpTarget: GamepadInputState = { lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0, buttons: 0 };
  private gpSmLx = 0;
  private gpSmLy = 0;
  private gpSmRx = 0;
  private gpSmRy = 0;
  private gpSmLt = 0;
  private gpSmRt = 0;
  private gpBtnAnim = new Float32Array(12);
  private gpLastButtons = 0;
  private gpLastLtActive = false;
  private gpLastRtActive = false;
  private gpLastInputAt = -10000;
  private gpInputLive = false;
  private gpBounce = 0;
  private gpTapL = 0;
  private gpTapR = 0;
  private gpClock = 0;

  private tabletPenX = 0;
  private tabletPenY = 0;
  private tabletTargetPenX = 0;
  private tabletTargetPenY = 0;
  private tabletStrokes: Array<{ u: number; v: number; at: number; breakLine: boolean }> = [];
  private tabletWasDrawing = false;

  private mouseBaseX = 72;
  private mouseBaseY = 322;
  private mouseOffsetX = 0;
  private mouseOffsetY = 0;
  private mouseTargetOffsetX = 0;
  private mouseTargetOffsetY = 0;
  private mouseLeftDown = false;
  private mouseRightDown = false;
  private mouseMiddleDown = false;
  private mouseDownAt: Record<'left' | 'right' | 'middle', number> = {
    left: 0,
    right: 0,
    middle: 0,
  };
  private mouseLeftPress = 0;
  private mouseRightPress = 0;
  private mouseMiddlePress = 0;
  private lastMouseClickAt = -10000;
  private mouseScrollFlash = 0;
  private lastMouseMoveAt = -10000;
  private lastMouseNX = 0.5;
  private lastMouseNY = 0.5;
  private lastCursorEyeAt = -10000;
  private lastGlobalMouseAt = -10000;
  private mouseBadges: Array<{
    id: number;
    label: string;
    color: string;
    x: number;
    y: number;
    createdAt: number;
    lifetime: number;
  }> = [];

  private cursorRelX = 0.5;
  private cursorRelY = 0.5;
  private hasPointerPosition = false;
  private cursorOverCat = false;

  private squashSpring = new Spring(0, 2.6, 0.54);
  private deskHopSpring = new Spring(0, 9.2, 0.34);
  private peekSpring = new Spring(0, 4.4, 0.72);
  private peekHoverSpring = new Spring(0, 5.8, 0.74);

  private deskHopY = 0;
  private kbBounce = 0;
  private privacyClose = 0;
  private privacyTypingAt = -10000;

  private lastInputAt = performance.now();
  private asleep = false;
  private sleepTrimSent = false;
  private wakeAt = -10000;

  private activeEmotion: CharacterEmotionKind = 'none';
  private activeEmotionUntil = -10000;
  private petEnergy = 0;
  private lastDizzySfxAt = -10000;

  private isDragging = false;
  private scruffDragVelX = 0;
  private scruffShakeXDir: -1 | 0 | 1 = 0;
  private scruffShakeXOpp = 0;
  private scruffShakeXTimes: number[] = [];
  private scruffShakeYDir: -1 | 0 | 1 = 0;
  private scruffShakeYOpp = 0;
  private scruffShakeYTimes: number[] = [];
  private scruffShakeLastAt = -10000;

  private pointerSamples: Array<{ t: number; dist: number }> = [];
  private lastPointerSampleX: number | null = null;
  private lastPointerSampleY: number | null = null;
  private lastPointerSampleAt = -10000;

  private lastPetCursorX: number | null = null;
  private lastPetCursorY: number | null = null;
  private petAnchorX: number | null = null;
  private petAnchorY: number | null = null;
  private petStrokeDirX = 0;
  private petStrokeDirY = 0;
  private petStrokeTravel = 0;
  private petReverseTravel = 0;
  private petStrokeCount = 0;
  private lastPetMoveAt = -10000;

  private peekEdge: PeekEdge = 'none';
  private peekPreviewEdge: PeekEdge = 'none';
  private peekVisualEdge: 'left' | 'right' = 'left';
  private peekAmount = 0;
  private peekHover = 0;
  private peekTransform = { tx: 0, ty: 0, rot: 0, pivotX: 192, pivotY: 180 };

  private lastAnyKeyAt = -10000;
  private heldKeys = new Map<
    number,
    { side: 'left' | 'right'; specId: string; x: number; y: number; at: number }
  >();
  private keyAnims = new Map<string, KeyAnim>();
  private bubbles: KeyBubble[] = [];
  private nextBubbleId = 1;

  constructor(canvas: HTMLCanvasElement, options?: { embedded?: boolean }) {
    this.canvas = canvas;
    this.embedded = Boolean(options?.embedded);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize 2D canvas context');
    this.ctx = ctx;

    const initialProfile = getGameCharacter(DEFAULT_CHARACTER_ID);
    this.character = new GameCharacterRenderer(initialProfile);
    this.skinAccentColor = initialProfile.accentColor;
    this.skinAccentSideColor = initialProfile.accentSideColor;

    for (const layout of Object.values(KEYBOARD_LAYOUTS)) {
      for (const k of layout.keys) {
        if (!this.keyAnims.has(k.id)) {
          this.keyAnims.set(k.id, { pressed: false, pressAmount: 0, lastHitAt: -10000 });
        }
      }
    }

    this.syncLayoutPositions();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  private get padDepth(): number {
    const layout = getKeyboardLayout(this.keyboardLayout);
    const unitWidth = this.kbWidth / layout.totalUnits;
    const unitDepth = this.kbHeight / layout.totalRows;
    return (this.padWidth * PAD_DEPTH_RATIO * unitDepth) / unitWidth;
  }

  private deskWidthScale(y: number): number {
    return 0.995 + (0.08 * y) / this.kbHeight;
  }

  private get padCenterX(): number {
    return -(this.kbWidth + this.padWidth) / 2 - 7;
  }

  private get padCenterY(): number {
    return padCenterDepth(this.kbHeight, this.padDepth);
  }

  private get padShear(): number {
    return (this.padCenterX * 0.08) / this.kbHeight;
  }

  private get padTravel(): number {
    return this.pad.pressed || this.mouseLeftDown || this.mouseRightDown ? 0.8 : 0;
  }

  public setTrackpad(enabled: boolean): void {
    if (this.pad.enabled === enabled) return;
    this.pad.setEnabled(enabled);
    this.syncLayoutPositions();
    this.wakeAction();
  }

  public onTrackpad(points: readonly PadPoint[]): void {
    if (!this.pad.enabled) return;
    const now = performance.now();
    this.pad.setContacts(points, now);
    if (points.length) {
      this.wakeCharacter(now, false);
      this.lastMouseMoveAt = now;
      this.character.onMouseAction(now);
    }
    this.wakeAction(now);
  }

  private padOffset(point = this.pad.target) {
    const p = padPosition(
      point,
      this.keyboardOrientation === 'cat',
      this.padWidth * PAD_USABLE,
      this.padDepth * PAD_USABLE,
    );
    return {
      x: p.x * this.deskWidthScale(this.padCenterY + p.y) + this.padShear * p.y,
      y: p.y + this.padTravel,
    };
  }

  private padWorldPoint(point = this.pad.target) {
    const p = this.padOffset(point);
    const c = Math.cos(this.kbTiltRad);
    const s = Math.sin(this.kbTiltRad);
    return {
      x: this.mouseBaseX + p.x * c - p.y * s,
      y: this.mouseBaseY + this.deskHopY + p.x * s + p.y * c,
    };
  }

  public syncPrivacyLabel(): void {
    if (this.privacyMode || this.privacyClose > 0.01) {
      this.wakeAction();
    }
  }

  public setPrivacyMode(active: boolean): void {
    this.wakeAction();
    this.privacyMode = active;
    this.character.onPrivacyModeChanged(active);
    if (active) {
      this.activeEmotion = 'none';
      this.activeEmotionUntil = -10000;
      this.resetScruffShakeDetector();
      this.heldKeys.clear();
      this.bubbles.length = 0;
      for (const anim of this.keyAnims.values()) {
        anim.pressed = false;
        anim.pressAmount = 0;
      }
    }
  }

  public onPrivacyTyping(): void {
    this.privacyTypingAt = performance.now();
    this.wakeAction(this.privacyTypingAt);
    const peekCalm = 1 - Math.max(0, Math.min(1, this.peekAmount));
    if (peekCalm > 0.2) {
      this.character.onPrivacyTyping();
    }
  }

  public setRenderScale(scale: number): void {
    this.renderScale = Math.max(0.2, Math.min(1.5, scale));
    this.wakeAction();
  }

  public setChromaKeyBg(hex: string | null): void {
    const next = typeof hex === 'string' && hex.trim() ? hex.trim() : null;
    if (this.chromaKeyBg === next) return;
    this.chromaKeyBg = next;
    this.kbCacheKey = '';
    this.wakeAction();
  }

  public getLogicalSize(): { w: number; h: number } {
    return { w: this.logicalW, h: this.logicalH };
  }

  private getViewportTransform(): { offsetX: number; offsetY: number; uniformScale: number } {
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    if (this.embedded) {
      const baseFit = Math.min((cw * 0.86) / this.logicalW, (ch * 0.86) / this.logicalH);
      const effectiveMul =
        this.renderScale <= 1.0 ? this.renderScale : 1.0 + (this.renderScale - 1.0) * 0.30;
      const uniformScale = baseFit * effectiveMul;
      const drawW = this.logicalW * uniformScale;
      const drawH = this.logicalH * uniformScale;
      return {
        offsetX: (cw - drawW) * 0.5,
        offsetY: (ch - drawH) * 0.52,
        uniformScale,
      };
    }
    const parent = this.canvas.parentElement;
    const stageCssW = Math.max(
      1,
      parent?.clientWidth || this.canvas.clientWidth || window.innerWidth,
    );
    return computeDesktop2DViewportTransform({
      canvasWidth: cw,
      canvasHeight: ch,
      stageCssWidth: stageCssW,
      logicalWidth: this.logicalW,
      logicalHeight: this.logicalH,
      renderScale: this.renderScale,
    });
  }

  public getKeyboardClientBounds(): DOMRect {
    const rect = this.canvas.getBoundingClientRect();
    const { offsetX, offsetY, uniformScale } = this.getViewportTransform();
    const scaleX = rect.width / this.canvas.width;
    const scaleY = rect.height / this.canvas.height;
    const sin = Math.abs(Math.sin(this.kbTiltRad));
    const cos = Math.abs(Math.cos(this.kbTiltRad));
    const halfWidth = this.kbWidth * KEYBOARD_HIT_HALF_WIDTH_RATIO;
    const halfHeight = this.kbHeight * KEYBOARD_HIT_HALF_HEIGHT_RATIO;
    const boundX = (halfWidth * cos + halfHeight * sin) * uniformScale;
    const boundY = (halfWidth * sin + halfHeight * cos) * uniformScale;
    const centerX = offsetX + this.kbCenterX * uniformScale;
    const centerY = offsetY + this.kbCenterY * uniformScale;
    return new DOMRect(
      rect.left + (centerX - boundX) * scaleX,
      rect.top + (centerY - boundY) * scaleY,
      2 * boundX * scaleX,
      2 * boundY * scaleY,
    );
  }

  public hitTestKeyAtClientPoint(clientX: number, clientY: number): KeySpec | null {
    if (this.privacyMode || this.gamepadActive || this.peekAmount > 0.35 || this.isDragging) {
      return null;
    }
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return null;
    const scaleX = this.canvas.width / rect.width;
    const scaleY = this.canvas.height / rect.height;
    const canvasX = (clientX - rect.left) * scaleX;
    const canvasY = (clientY - rect.top) * scaleY;
    const { offsetX, offsetY, uniformScale } = this.getViewportTransform();
    if (uniformScale <= 0.001) return null;

    const lx = (canvasX - offsetX) / uniformScale;
    const ly = (canvasY - offsetY) / uniformScale;

    const dx = lx - this.kbCenterX;
    const dy = ly - (this.kbCenterY + this.kbBounce * 1.1 + this.deskHopY);
    const cos = Math.cos(-this.kbTiltRad);
    const sin = Math.sin(-this.kbTiltRad);
    const kx = dx * cos - dy * sin;
    const ky = dx * sin + dy * cos;

    const padX = 7;
    const padY = 6;
    const innerW = this.kbWidth - padX * 2;
    const innerH = this.kbHeight - padY * 2;
    if (
      Math.abs(kx) > this.kbWidth * KEYBOARD_HIT_HALF_WIDTH_RATIO ||
      Math.abs(ky) > this.kbHeight * KEYBOARD_HIT_HALF_HEIGHT_RATIO
    ) {
      return null;
    }

    const layout = getKeyboardLayout(this.keyboardLayout);
    const isCatFacing = this.keyboardOrientation === 'cat';
    const isCompactWide = this.keyboardLayout === '108' || this.keyboardLayout === '98';
    const rowH = innerH / layout.totalRows;
    const unitW = innerW / layout.totalUnits;
    const gap = isCompactWide ? 0.85 : 0.9;
    const hitPad = 0.75;

    for (const key of layout.keys) {
      const rY = key.rowY ?? key.row;
      const rSpan = key.rowSpan ?? 1;
      const screenRowTop = isCatFacing ? layout.totalRows - (rY + rSpan) : rY;
      const screenUStart = isCatFacing
        ? layout.totalUnits - (key.uStart + key.uWidth)
        : key.uStart;
      const rowCenterFrac = (screenRowTop + rSpan * 0.5) / layout.totalRows;
      const depthScale = 0.94 + rowCenterFrac * 0.09;

      const rawX = -innerW / 2 + screenUStart * unitW + gap * 0.5;
      const rawW = key.uWidth * unitW - gap;
      const x = rawX * depthScale;
      const w = rawW * depthScale;
      const y = -innerH / 2 + screenRowTop * rowH + gap * 0.5;
      const h = rSpan * rowH - gap - 0.8;

      if (
        kx >= x - hitPad &&
        kx <= x + w + hitPad &&
        ky >= y - hitPad &&
        ky <= y + h + hitPad
      ) {
        return key;
      }
    }
    return null;
  }

  public clientToLogical(clientX: number, clientY: number): Vec2 | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return null;
    const scaleX = this.canvas.width / rect.width;
    const scaleY = this.canvas.height / rect.height;
    const canvasX = (clientX - rect.left) * scaleX;
    const canvasY = (clientY - rect.top) * scaleY;
    const { offsetX, offsetY, uniformScale } = this.getViewportTransform();
    if (uniformScale <= 0.001) return null;
    const rawX = (canvasX - offsetX) / uniformScale;
    const rawY = (canvasY - offsetY) / uniformScale;
    if (this.peekAmount > 0.01) {
      const { tx, ty, rot, pivotX, pivotY } = this.peekTransform;
      const dx = rawX - (pivotX + tx);
      const dy = rawY - (pivotY + ty);
      const cos = Math.cos(-rot);
      const sin = Math.sin(-rot);
      return {
        x: pivotX + dx * cos - dy * sin,
        y: pivotY + dx * sin + dy * cos,
      };
    }
    return { x: rawX, y: rawY };
  }

  public setPeekEdge(edge: PeekEdge): void {
    const next: PeekEdge = edge === 'left' || edge === 'right' ? edge : 'none';
    const hadPreview = this.peekPreviewEdge !== 'none';
    this.peekPreviewEdge = 'none';
    if (next !== this.peekEdge) {
      this.peekEdge = next;
      if (next !== 'none') {
        this.peekVisualEdge = next;
        this.asleep = false;
        this.peekSpring.kick(1.4);
      } else {
        this.squashSpring.kick(2.6);
        catAudio.playSoftLand();
      }
      this.wakeAction();
    } else if (hadPreview) {
      this.wakeAction();
    }
  }

  public setPeekPreview(edge: PeekEdge): void {
    const next: PeekEdge = edge === 'left' || edge === 'right' ? edge : 'none';
    if (next !== this.peekPreviewEdge) {
      this.peekPreviewEdge = next;
      if (next !== 'none') {
        this.peekVisualEdge = next;
      }
      this.wakeAction();
    }
  }

  public getPeekEdge(): PeekEdge {
    return this.peekEdge;
  }

  private getCharacterPivotX(): number {
    return this.gamepadActive ? this.kbCenterX : this.charCenterX;
  }

  private computePeekTransform2D(): {
    tx: number;
    ty: number;
    rot: number;
    pivotX: number;
    pivotY: number;
  } {
    const p = Math.max(0, Math.min(1, this.peekAmount));
    const pivotX = this.getCharacterPivotX();
    const pivotY = 180;
    if (p <= 0.001) {
      return { tx: 0, ty: 0, rot: 0, pivotX, pivotY };
    }
    const { offsetX, offsetY, uniformScale } = this.getViewportTransform();
    const s = Math.max(0.001, uniformScale);
    const leftEdge = -offsetX / s;
    const rightEdge = (this.canvas.width - offsetX) / s;
    const topEdge = -offsetY / s;
    const bottomEdge = (this.canvas.height - offsetY) / s;
    const midY = (topEdge + bottomEdge) * 0.5;
    const extraPop = this.peekHover * 14;
    const edgeInset = 64;
    const tiltRad = 1.18;

    let goalTx = 0;
    let goalTy = 0;
    let goalRot = 0;
    if (this.peekVisualEdge === 'left') {
      goalTx = leftEdge + edgeInset + extraPop - pivotX;
      goalTy = midY - pivotY;
      goalRot = tiltRad;
    } else {
      goalTx = rightEdge - edgeInset - extraPop - pivotX;
      goalTy = midY - pivotY;
      goalRot = -tiltRad;
    }
    return {
      tx: goalTx * p,
      ty: goalTy * p,
      rot: goalRot * p,
      pivotX,
      pivotY,
    };
  }

  public logicalToCssPoint(lx: number, ly: number): { x: number; y: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return null;
    let vx = lx;
    let vy = ly;
    if (this.peekAmount > 0.01) {
      const { tx, ty, rot, pivotX, pivotY } = this.peekTransform;
      const dx = lx - pivotX;
      const dy = ly - pivotY;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      vx = pivotX + tx + dx * cos - dy * sin;
      vy = pivotY + ty + dx * sin + dy * cos;
    }
    const { offsetX, offsetY, uniformScale } = this.getViewportTransform();
    const cx = offsetX + vx * uniformScale;
    const cy = offsetY + vy * uniformScale;
    return {
      x: (cx / Math.max(1, this.canvas.width)) * rect.width,
      y: (cy / Math.max(1, this.canvas.height)) * rect.height,
    };
  }

  public getCatHitZonesLogical(): {
    nose: { x: number; y: number; rx: number; ry: number };
    chin: { x: number; y: number; rx: number; ry: number };
    head: { x: number; y: number; rx: number; ry: number };
    body: { x: number; y: number; rx: number; ry: number };
    tailPts: Vec2[];
  } {
    const cx = this.getCharacterPivotX();
    return {
      nose: { x: cx, y: 204, rx: 18, ry: 15 },
      chin: { x: cx, y: 234, rx: 32, ry: 18 },
      head: { x: cx, y: 175, rx: 84, ry: 88 },
      body: { x: cx, y: 286, rx: 68, ry: 50 },
      tailPts: [],
    };
  }

  public hitTestCatZoneLogical(lx: number, ly: number): CatHitZone {
    const z = this.getCatHitZonesLogical();
    const inEllipse = (c: { x: number; y: number; rx: number; ry: number }) => {
      const dx = (lx - c.x) / c.rx;
      const dy = (ly - c.y) / c.ry;
      return dx * dx + dy * dy <= 1.0;
    };
    if (this.peekAmount > 0.35) {
      return inEllipse(z.head) ? 'head' : null;
    }
    if (inEllipse(z.nose)) return 'nose';
    if (inEllipse(z.chin)) return 'chin';
    if (inEllipse(z.head)) return 'head';
    if (inEllipse(z.body)) return 'body';
    return null;
  }

  public hitTestCatZoneAtClientPoint(clientX: number, clientY: number): CatHitZone {
    const pt = this.clientToLogical(clientX, clientY);
    if (!pt) return null;
    return this.hitTestCatZoneLogical(pt.x, pt.y);
  }

  public onCatTapAtClientPoint(clientX: number, clientY: number): CatHitZone {
    const zone = this.hitTestCatZoneAtClientPoint(clientX, clientY);
    if (!zone || this.privacyMode) return zone;
    this.applyRemoteTap(zone);
    return zone;
  }

  public applyRemoteTap(zone: PetTapZone): void {
    if (!zone || this.privacyMode) return;
    if (zone === 'chin') {
      this.triggerChinScratchDemo(2200);
      catAudio.playHappyChime();
    } else {
      this.triggerHappyDemo(1800);
      catAudio.playTapBlip();
    }
  }

  public applyRemotePet(zone: 'head' | 'chin', _petX = 0): void {
    if (this.privacyMode) return;
    const now = performance.now();
    this.wakeCharacter(now);
    if (zone === 'chin') {
      this.triggerChinScratchDemo(2200);
    } else {
      this.petEnergy = Math.min(1, Math.max(this.petEnergy + 0.34, 0.72));
      this.character.spawnBurst(this.getCharacterPivotX(), 150, 2);
    }
    this.wakeAction(now);
  }

  public setDragging(dragging: boolean, velX = 0): void {
    const now = performance.now();
    const wasActive = this.isDragging;
    this.isDragging = Boolean(dragging);
    if (dragging) {
      this.wakeCharacter(now);
      this.scruffDragVelX = Math.max(-2.8, Math.min(2.8, velX));
      if (!wasActive) {
        this.resetScruffShakeDetector();
        this.squashSpring.kick(-1.4);
      }
      this.wakeAction(now);
    } else {
      this.scruffDragVelX = 0;
      this.resetScruffShakeDetector();
      if (wasActive) {
        this.squashSpring.kick(2.4);
        catAudio.playSoftLand();
      }
      this.wakeAction(now);
    }
  }

  public updateDragVelocity(velX: number, velY = 0): void {
    if (!this.isDragging) return;
    const clampedX = Math.max(-2.8, Math.min(2.8, velX));
    const clampedY = Math.max(-2.8, Math.min(2.8, velY));
    this.scruffDragVelX = this.scruffDragVelX * 0.4 + clampedX * 0.6;
    if (!this.privacyMode) {
      this.recordScruffShake(clampedX, clampedY, performance.now());
    }
    this.wakeAction();
  }

  private resetScruffShakeDetector(): void {
    this.scruffShakeXDir = 0;
    this.scruffShakeXOpp = 0;
    this.scruffShakeXTimes = [];
    this.scruffShakeYDir = 0;
    this.scruffShakeYOpp = 0;
    this.scruffShakeYTimes = [];
    this.scruffShakeLastAt = -10000;
  }

  private recordScruffShake(velX: number, velY: number, now: number): void {
    if (now - this.scruffShakeLastAt > 700) {
      this.scruffShakeXDir = 0;
      this.scruffShakeXOpp = 0;
      this.scruffShakeYDir = 0;
      this.scruffShakeYOpp = 0;
    }
    this.scruffShakeLastAt = now;

    const checkAxis = (
      vel: number,
      dir: -1 | 0 | 1,
      opp: number,
      times: number[],
    ): { dir: -1 | 0 | 1; opp: number; times: number[]; triggered: boolean } => {
      const mag = Math.abs(vel);
      if (mag < 0.08) return { dir, opp, times, triggered: false };
      const sign: -1 | 1 = vel > 0 ? 1 : -1;
      if (dir === 0) {
        const nextOpp = opp + mag;
        if (nextOpp >= 0.80) return { dir: sign, opp: 0, times, triggered: false };
        return { dir: 0, opp: nextOpp, times, triggered: false };
      }
      if (sign === dir) {
        return { dir, opp: Math.max(0, opp - mag * 0.5), times, triggered: false };
      }
      const nextOpp = opp + mag;
      if (nextOpp >= 1.15) {
        const lastTs = times.length > 0 ? times[times.length - 1] : -10000;
        const recent = times.filter((ts) => now - ts <= 2400);
        if (now - lastTs >= 90) {
          recent.push(now);
        }
        const triggered = recent.length >= 3;
        return {
          dir: sign,
          opp: 0,
          times: triggered ? recent.slice(-2) : recent,
          triggered,
        };
      }
      return { dir, opp: nextOpp, times, triggered: false };
    };

    const rx = checkAxis(velX, this.scruffShakeXDir, this.scruffShakeXOpp, this.scruffShakeXTimes);
    this.scruffShakeXDir = rx.dir;
    this.scruffShakeXOpp = rx.opp;
    this.scruffShakeXTimes = rx.times;

    const ry = checkAxis(velY, this.scruffShakeYDir, this.scruffShakeYOpp, this.scruffShakeYTimes);
    this.scruffShakeYDir = ry.dir;
    this.scruffShakeYOpp = ry.opp;
    this.scruffShakeYTimes = ry.times;

    if (rx.triggered || ry.triggered) {
      this.triggerDizzyDemo(3800);
      this.onInteractionSync?.({ kind: 'emotion', emotion: 'dizzy', source: 'desktop' });
    }
  }

  public getStateSummary(): { mood: string; activeIdle: string | null; peekEdge: PeekEdge } {
    const previewActive = this.peekPreviewEdge !== 'none';
    const profile = this.character.getCharacter();
    let mood = `${profile.name} 待机中 ${profile.emoji}`;
    if (this.privacyMode) mood = '隐私保护中 🙈';
    else if (previewActive) {
      mood = this.peekVisualEdge === 'left' ? '松手贴左边探头 👀' : '松手贴右边探头 👀';
    } else if (this.peekAmount > 0.45) {
      mood = this.peekVisualEdge === 'left' ? '左侧贴边探头 👀' : '右侧贴边探头 👀';
    } else if (this.activeEmotion === 'angry') mood = '傲娇生气 💢';
    else if (this.activeEmotion === 'dizzy') mood = '晕头转向 💫';
    else if (this.activeEmotion === 'chin') mood = '心动比心 💖';
    else if (this.activeEmotion === 'happy' || this.petEnergy > 0.35) {
      mood = '开心雀跃 ✨';
    } else if (this.activeEmotion === 'curious') mood = '好奇歪头 ?';
    else if (this.asleep || this.activeEmotion === 'sleep') mood = '打瞌睡 Zzz';
    return { mood, activeIdle: null, peekEdge: this.peekEdge };
  }

  private syncLayoutPositions(): void {
    if (this.keyboardLayout === '108') {
      this.logicalW = 540;
      this.logicalH = 456;
      this.charCenterX = 268;
      this.kbCenterX = 290;
      this.kbCenterY = 356;
      this.kbWidth = 398;
      this.kbHeight = 96;
      this.kbTiltRad = (2.4 * Math.PI) / 180;
      this.mouseBaseX = 54;
      this.mouseBaseY = 332;
    } else if (this.keyboardLayout === '98') {
      this.logicalW = 480;
      this.logicalH = 450;
      this.charCenterX = 232;
      this.kbCenterX = 264;
      this.kbCenterY = 355;
      this.kbWidth = 342;
      this.kbHeight = 96;
      this.kbTiltRad = (2.8 * Math.PI) / 180;
      this.mouseBaseX = 62;
      this.mouseBaseY = 328;
    } else {
      this.logicalW = 420;
      this.logicalH = 440;
      this.charCenterX = 192;
      this.kbCenterX = 234;
      this.kbCenterY = 353;
      this.kbWidth = 266;
      this.kbHeight = this.keyboardLayout === 'macbook' ? 88 : 74;
      this.kbTiltRad = (3.4 * Math.PI) / 180;
      this.mouseBaseX = 72;
      this.mouseBaseY = 322;
    }

    if (!this.mouseVisible && !this.tabletActive) {
      this.kbCenterX = this.logicalW * 0.5;
      this.charCenterX = this.logicalW * 0.5;
    } else if (this.pad.enabled && !this.tabletActive) {
      this.kbCenterX += 24;
      const x = this.padCenterX * this.deskWidthScale(this.padCenterY);
      const y = this.padCenterY;
      const c = Math.cos(this.kbTiltRad);
      const s = Math.sin(this.kbTiltRad);
      this.mouseBaseX = this.kbCenterX + c * x - s * y;
      this.mouseBaseY = this.kbCenterY + s * x + c * y;
    }
    this.peekTransform = this.computePeekTransform2D();
  }

  public setCatAppearance(breedId: string, skin?: CatSkinConfig | null): void {
    const profile = getGameCharacter(breedId);
    this.catBreed = profile.id;
    this.character.setCharacter(profile);
    this.skinAccentColor = skin?.accentColor || profile.accentColor;
    this.skinAccentSideColor = skin?.accentSideColor || profile.accentSideColor;
    this.syncLayoutPositions();
    this.wakeAction();
  }

  public setTabletActive(active: boolean): void {
    const next = Boolean(active);
    if (next !== this.tabletActive) {
      this.tabletActive = next;
      if (!next) {
        this.tabletStrokes.length = 0;
        this.tabletWasDrawing = false;
      }
      this.syncLayoutPositions();
      this.wakeAction();
    }
  }

  public setMouseVisible(visible: boolean): void {
    const next = Boolean(visible);
    if (this.mouseVisible === next) return;
    this.mouseVisible = next;
    if (!next) {
      this.mouseLeftDown = false;
      this.mouseRightDown = false;
      this.mouseMiddleDown = false;
      this.mouseLeftPress = 0;
      this.mouseRightPress = 0;
      this.mouseMiddlePress = 0;
      this.mouseScrollFlash = 0;
      this.lastMouseMoveAt = -10000;
      this.lastMouseClickAt = -10000;
      this.mouseBadges.length = 0;
    }
    this.syncLayoutPositions();
    this.wakeAction();
  }

  public setGamepadActive(active: boolean): void {
    const next = Boolean(active);
    if (next !== this.gamepadActive) {
      this.gamepadActive = next;
      if (!next) {
        this.gpTarget = { lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0, buttons: 0 };
        this.gpInputLive = false;
        this.gpLastButtons = 0;
        this.gpLastLtActive = false;
        this.gpLastRtActive = false;
        this.gpBounce = 0;
        this.gpTapL = 0;
        this.gpTapR = 0;
      } else {
        this.squashSpring.kick(1.2);
      }
      this.peekTransform = this.computePeekTransform2D();
      this.wakeAction();
    }
  }

  public onGamepadState(state: GamepadInputState): void {
    const lx = Math.max(-1, Math.min(1, Number(state.lx) || 0));
    const ly = Math.max(-1, Math.min(1, Number(state.ly) || 0));
    const rx = Math.max(-1, Math.min(1, Number(state.rx) || 0));
    const ry = Math.max(-1, Math.min(1, Number(state.ry) || 0));
    const lt = Math.max(0, Math.min(1, Number(state.lt) || 0));
    const rt = Math.max(0, Math.min(1, Number(state.rt) || 0));
    const buttons = (Number(state.buttons) || 0) & 0xffff;
    this.gpTarget = { active: state.active, lx, ly, rx, ry, lt, rt, buttons };

    const hasInput =
      buttons !== 0 ||
      Math.abs(lx) >= 0.04 ||
      Math.abs(ly) >= 0.04 ||
      Math.abs(rx) >= 0.04 ||
      Math.abs(ry) >= 0.04 ||
      lt >= 0.04 ||
      rt >= 0.04;
    this.gpInputLive = hasInput;
    const newlyPressed = buttons & ~this.gpLastButtons;
    const ltNow = lt > 0.18;
    const rtNow = rt > 0.18;
    const ltNew = ltNow && !this.gpLastLtActive;
    const rtNew = rtNow && !this.gpLastRtActive;
    this.gpLastButtons = buttons;
    this.gpLastLtActive = ltNow;
    this.gpLastRtActive = rtNow;
    if ((newlyPressed & (GAMEPAD_BTN.A | GAMEPAD_BTN.B | GAMEPAD_BTN.X | GAMEPAD_BTN.Y | GAMEPAD_BTN.RB)) !== 0 || rtNew) {
      this.gpTapL = 1;
      this.gpBounce = Math.min(1, this.gpBounce + 0.55);
    }
    if ((newlyPressed & (GAMEPAD_BTN.UP | GAMEPAD_BTN.DOWN | GAMEPAD_BTN.LEFT | GAMEPAD_BTN.RIGHT | GAMEPAD_BTN.LB)) !== 0 || ltNew) {
      this.gpTapR = 1;
      this.gpBounce = Math.min(1, this.gpBounce + 0.55);
    }
    if (hasInput) {
      const now = performance.now();
      this.gpLastInputAt = now;
      this.wakeCharacter(now);
      if (newlyPressed !== 0 || ltNew || rtNew) {
        this.squashSpring.kick(0.75);
      }
      this.wakeAction(now);
    }
  }

  public setKeyboardConfig(layout: KeyboardLayoutId, orientation: KeyboardOrientation, white = false): void {
    this.whiteKeyboard = white && layout === 'macbook';
    const nextLayout: KeyboardLayoutId = normalizeKeyboardLayout(layout);
    const nextOrientation: KeyboardOrientation = orientation === 'viewer' ? 'viewer' : 'cat';
    const layoutChanged = this.keyboardLayout !== nextLayout;
    this.keyboardLayout = nextLayout;
    this.keyboardOrientation = nextOrientation;

    this.syncLayoutPositions();

    if (layoutChanged) {
      for (const anim of this.keyAnims.values()) {
        anim.pressed = false;
        anim.pressAmount = 0;
      }
      this.heldKeys.clear();
    }
    this.wakeAction();
  }

  public setFpsCap(cap: number): void {
    this.fpsCap = cap === 30 ? 30 : cap === 60 ? 60 : 0;
  }

  public setEyeGazeMode(mode: 'screen' | 'window'): void {
    this.eyeGazeMode = mode === 'window' ? 'window' : 'screen';
    this.wakeAmbient(performance.now());
  }

  public resize(): void {
    const dpr = Math.min(2, Math.max(window.devicePixelRatio || 1, 1));
    const parent = this.canvas.parentElement;
    const cssW = Math.max(
      1,
      this.embedded
        ? (this.canvas.clientWidth || 420)
        : (parent?.clientWidth || this.canvas.clientWidth || window.innerWidth),
    );
    const cssH = Math.max(
      1,
      this.embedded
        ? (this.canvas.clientHeight || 440)
        : (parent?.clientHeight || this.canvas.clientHeight || window.innerHeight),
    );
    const nextW = Math.round(cssW * dpr);
    const nextH = Math.round(cssH * dpr);
    if (this.canvas.width !== nextW || this.canvas.height !== nextH) {
      this.canvas.width = nextW;
      this.canvas.height = nextH;
    }
    this.wakeAction();
  }

  public start(): void {
    if (this.rafId !== null || this.idleFrameTimer !== null) return;
    const now = performance.now();
    this.lastTime = now;
    this.lastActionAt = now;
    this.lastAmbientAt = now;
    this.lastRenderMs = 0;
    this.lastRenderPerfMs = 0;
    this.directRafPrevMs = 0;
    this.pacingTier = 'action';
    this.rafId = requestAnimationFrame(this.renderFrame);
  }

  public stop(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.idleFrameTimer !== null) window.clearTimeout(this.idleFrameTimer);
    this.rafId = null;
    this.idleFrameTimer = null;
    this.pacingTier = 'action';
    this.directRafPrevMs = 0;
    this.lastRenderMs = 0;
    this.lastRenderPerfMs = 0;
  }

  public releaseCachedResources(): void {
    this.character.releaseSprites();
    if (this.kbCacheCanvas) {
      this.kbCacheCanvas.width = 0;
      this.kbCacheCanvas.height = 0;
      this.kbCacheCanvas = null;
      this.kbCacheKey = '';
    }
    this.canvas.width = 0;
    this.canvas.height = 0;
  }

  public setGameActive(active: boolean): void {
    const next = Boolean(active);
    if (this.gameActive === next) return;
    this.gameActive = next;
    if (!next && this.idleFrameTimer !== null && this.pacingTier === 'action') {
      window.clearTimeout(this.idleFrameTimer);
      this.idleFrameTimer = null;
      this.rafId = requestAnimationFrame(this.renderFrame);
    }
  }

  private computePacingTier(now: number): RenderPacingTier {
    const wakeElapsed = now - this.wakeAt;
    const peekTransitioning =
      this.peekPreviewEdge !== 'none'
        ? Math.abs(this.peekAmount - 0.90) > 0.02 || Math.abs(this.peekSpring.v) > 0.02
        : (this.peekAmount > 0.01 && this.peekAmount < 0.99) || Math.abs(this.peekSpring.v) > 0.02;
    const hasActiveAction =
      now - this.lastActionAt < ACTION_RENDER_AFTER_MS ||
      this.heldKeys.size > 0 ||
      this.mouseLeftDown ||
      this.mouseRightDown ||
      this.mouseMiddleDown ||
      this.tabletStrokes.length > 0 ||
      (this.gamepadActive && (this.gpInputLive || now - this.gpLastInputAt < 1200)) ||
      this.bubbles.length > 0 ||
      this.mouseBadges.length > 0 ||
      this.petEnergy > 0.12 ||
      this.activeEmotion !== 'none' ||
      this.isDragging ||
      peekTransitioning ||
      (this.privacyClose > 0.01 && this.privacyClose < 0.99) ||
      (this.privacyMode && now - this.privacyTypingAt < 450) ||
      (wakeElapsed >= 0 && wakeElapsed < 650) ||
      Math.abs(this.deskHopY) > 0.15;
    if (hasActiveAction) return 'action';

    if (this.asleep) return 'sleep';

    const hasAmbientMotion =
      now - this.lastAmbientAt < AMBIENT_RENDER_AFTER_MS ||
      (this.peekHover > 0.01 && this.peekHover < 0.99) ||
      Math.abs(this.peekHoverSpring.v) > 0.02 ||
      (this.peekAmount > 0.01 && this.peekAmount < 0.99) ||
      this.character.isGazeSettling();
    if (hasAmbientMotion) return 'ambient';

    return 'idle';
  }

  private getTargetIntervalMs(tier: RenderPacingTier, eco30: boolean): number {
    switch (tier) {
      case 'action':
        return eco30 ? 33.33 : 16.67;
      case 'ambient':
        return AMBIENT_FRAME_MS;
      case 'idle':
        return IDLE_FRAME_MS;
      case 'sleep':
        return DEEP_SLEEP_FRAME_MS;
    }
  }

  private scheduleNextFrame(tier: RenderPacingTier, sleepMs: number): void {
    this.rafId = null;
    this.pacingTier = tier;
    if (this.idleFrameTimer !== null) {
      window.clearTimeout(this.idleFrameTimer);
    }
    this.idleFrameTimer = window.setTimeout(() => {
      this.idleFrameTimer = null;
      this.rafId = requestAnimationFrame(this.renderFrame);
    }, sleepMs);
  }

  private readonly renderFrame = (now: number): void => {
    const frameId = this.rafId;
    const workStart = performance.now();

    if (this.directRafPrevMs > 0) {
      const gap = now - this.directRafPrevMs;
      if (gap >= 3.2 && gap <= 25) {
        if (gap < 13.5) {
          this.highRefreshHits = Math.min(4, this.highRefreshHits + 1);
          if (this.highRefreshHits >= 2) {
            this.vsyncMs = Math.min(this.vsyncMs, gap);
          }
        } else {
          this.highRefreshHits = Math.max(0, this.highRefreshHits - 1);
          if (this.highRefreshHits === 0) {
            this.vsyncMs = this.vsyncSamples === 0 ? gap : this.vsyncMs * 0.75 + gap * 0.25;
          }
        }
        if (this.vsyncSamples < 8) {
          this.vsyncSamples += 1;
        }
      }
    }

    const gameEcoActive = this.gameActive && this.fpsCap !== 60;
    const eco30 = gameEcoActive || this.fpsCap === 30;
    const preTier = this.computePacingTier(now);
    const minIntervalMs =
      preTier === 'action'
        ? eco30
          ? Math.max(20, 33.33 - this.vsyncMs * 0.45)
          : this.vsyncMs < 13.5
            ? Math.max(10, 16.67 - this.vsyncMs * 0.45)
            : 0
        : preTier === 'ambient'
          ? 36
          : preTier === 'idle'
            ? 56
            : 85;

    if (this.lastRenderMs > 0 && minIntervalMs > 0) {
      const sinceLast = now - this.lastRenderMs;
      if (sinceLast >= 0 && sinceLast < minIntervalMs) {
        if (preTier === 'action' && !gameEcoActive) {
          this.pacingTier = 'action';
          this.directRafPrevMs = now;
          this.rafId = requestAnimationFrame(this.renderFrame);
        } else {
          const preTargetMs =
            preTier === 'action' && gameEcoActive ? 42 : this.getTargetIntervalMs(preTier, eco30);
          const remainingMs = preTargetMs - sinceLast;
          this.directRafPrevMs = 0;
          this.scheduleNextFrame(
            preTier,
            Math.max(4, Math.round(remainingMs - this.vsyncMs * 0.35)),
          );
        }
        return;
      }
    }

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.lastRenderMs = now;
    this.lastRenderPerfMs = workStart;
    this.update(dt, now);
    this.render(now);
    this.onAfterRender?.();

    if (this.rafId !== frameId) return;

    if (this.asleep) {
      if (!this.sleepTrimSent) {
        this.sleepTrimSent = true;
        this.onDeepSleep?.();
      }
    } else {
      this.sleepTrimSent = false;
    }

    const tier = this.computePacingTier(now);
    if (tier === 'action' && !gameEcoActive) {
      this.pacingTier = 'action';
      this.directRafPrevMs = now;
      this.rafId = requestAnimationFrame(this.renderFrame);
      return;
    }

    this.directRafPrevMs = 0;
    const workMs = performance.now() - workStart;
    const targetMs =
      tier === 'action' && gameEcoActive ? 42 : this.getTargetIntervalMs(tier, eco30);
    const sleepMs = Math.max(
      tier === 'action' && gameEcoActive ? 8 : 4,
      Math.round(targetMs - workMs - this.vsyncMs * 0.35),
    );
    this.scheduleNextFrame(tier, sleepMs);
  };

  private wakeAction(now = performance.now()): void {
    this.lastActionAt = Math.max(this.lastActionAt, now);
    this.lastAmbientAt = Math.max(this.lastAmbientAt, now);
    if (this.idleFrameTimer === null || this.pacingTier === 'action') return;
    window.clearTimeout(this.idleFrameTimer);
    this.idleFrameTimer = null;
    this.pacingTier = 'action';
    this.rafId = requestAnimationFrame(this.renderFrame);
  }

  private wakeAmbient(now = performance.now()): void {
    this.lastAmbientAt = Math.max(this.lastAmbientAt, now);
    if (
      this.idleFrameTimer === null ||
      this.pacingTier === 'action' ||
      this.pacingTier === 'ambient'
    ) {
      return;
    }
    if (now - this.lastRenderPerfMs < AMBIENT_FRAME_MS - 6) return;
    window.clearTimeout(this.idleFrameTimer);
    this.idleFrameTimer = null;
    this.pacingTier = 'ambient';
    this.rafId = requestAnimationFrame(this.renderFrame);
  }

  private wakeCharacter(now = performance.now(), highActivity = true): void {
    const wasAsleep = this.asleep;
    const recentlyWoken = wasAsleep || now - this.wakeAt < 1200;
    if (highActivity || recentlyWoken) {
      this.wakeAction(now);
    } else {
      this.wakeAmbient(now);
    }
    if (wasAsleep) {
      this.wakeAt = now;
    }
    this.asleep = false;
    if (this.activeEmotion === 'sleep') {
      this.activeEmotion = 'none';
      this.activeEmotionUntil = -10000;
    }
    this.lastInputAt = now;
  }

  private recordPointerSpeed(nx: number, ny: number, now: number): void {
    if (this.privacyMode) return;
    const gapMs = now - this.lastPointerSampleAt;
    if (
      this.lastPointerSampleX !== null &&
      this.lastPointerSampleY !== null &&
      gapMs > 0 &&
      gapMs <= 140
    ) {
      const dist = Math.hypot(nx - this.lastPointerSampleX, ny - this.lastPointerSampleY);
      if (dist > 0.0015 && dist < 0.45) {
        this.pointerSamples.push({ t: now, dist });
      }
    }
    this.lastPointerSampleX = nx;
    this.lastPointerSampleY = ny;
    this.lastPointerSampleAt = now;
  }

  public onPointerSpeedSample(sx: number, sy: number): void {
    this.recordPointerSpeed(sx, sy, performance.now());
  }

  public triggerCuriousDemo(durationMs = 3500): void {
    const now = performance.now();
    this.wakeCharacter(now);
    this.activeEmotion = 'curious';
    this.activeEmotionUntil = now + durationMs;
    this.wakeAction(now);
  }

  public triggerCrossDemo(): void {
    const now = performance.now();
    this.wakeCharacter(now);
    this.petEnergy = 0;
    this.activeEmotion = 'angry';
    this.activeEmotionUntil = now + 3200;
    this.squashSpring.kick(-1.5);
    this.wakeAction(now);
  }

  public triggerSleepDemo(): void {
    const now = performance.now();
    this.asleep = true;
    this.petEnergy = 0;
    this.activeEmotion = 'sleep';
    this.activeEmotionUntil = -10000;
    this.lastInputAt = now - 90_000;
    this.wakeAction(now);
  }

  public triggerHappyDemo(durationMs = 2600): void {
    const now = performance.now();
    this.wakeCharacter(now);
    this.activeEmotion = 'happy';
    this.activeEmotionUntil = now + durationMs;
    this.petEnergy = Math.max(this.petEnergy, Math.min(3.5, 0.8 + durationMs / 1000));
    this.character.spawnBurst(this.getCharacterPivotX(), 145, 4);
    this.wakeAction(now);
  }

  public triggerWakeDemo(): void {
    const now = performance.now();
    this.wakeCharacter(now);
    this.petEnergy = 0;
    this.activeEmotion = 'none';
    this.activeEmotionUntil = -10000;
    this.wakeAction(now);
  }

  public triggerTailPatDemo(): void {
    const vk = 0x0d;
    this.onKeyDown(vk, false);
    window.setTimeout(() => this.onKeyUp(vk), 170);
  }

  public triggerDizzyDemo(durationMs = 3800): void {
    if (this.privacyMode) return;
    const now = performance.now();
    this.wakeCharacter(now);
    this.petEnergy = 0;
    this.activeEmotion = 'dizzy';
    this.activeEmotionUntil = now + durationMs;
    if (now - this.lastDizzySfxAt > 2400) {
      this.lastDizzySfxAt = now;
      catAudio.playDizzy();
    }
    this.wakeAction(now);
  }

  public triggerChinScratchDemo(durationMs = 2800): void {
    if (this.privacyMode) return;
    const now = performance.now();
    this.wakeCharacter(now);
    this.activeEmotion = 'chin';
    this.activeEmotionUntil = now + durationMs;
    this.petEnergy = Math.max(this.petEnergy, Math.min(3.5, 0.8 + durationMs / 1100));
    this.character.spawnHeartBurst(this.getCharacterPivotX(), 142, 5);
    this.wakeAction(now);
  }

  // ---- Input event handlers ----

  public onKeyDown(vk: number, repeat: boolean, fromDirectClick = false): void {
    if (this.privacyMode) {
      if (!repeat) this.onPrivacyTyping();
      return;
    }
    const now = performance.now();
    const spec = resolveKeyByVk(vk, this.keyboardLayout);
    if (!spec) return;
    if (fromDirectClick && !repeat) {
      this.lastMouseMoveAt = -10000;
      this.mouseLeftDown = false;
    }
    this.wakeCharacter(now);

    const anim = this.keyAnims.get(spec.id);
    if (anim) {
      anim.pressed = true;
      anim.pressAmount = 1;
      anim.lastHitAt = now;
    }

    if (repeat) {
      this.lastAnyKeyAt = now;
      const held = this.heldKeys.get(vk);
      if (held) held.at = now;
      return;
    }

    this.lastAnyKeyAt = now;
    this.kbBounce = Math.min(1, this.kbBounce + 0.45);
    this.squashSpring.kick(1.5);

    const keyPt = this.getKeyWorldCenter(spec);
    const side: 'left' | 'right' = keyPt.x < this.kbCenterX - 2 ? 'left' : 'right';
    const clampedTarget = this.clampToKeyboardSurface(keyPt);
    this.heldKeys.set(vk, {
      side,
      specId: spec.id,
      x: clampedTarget.x,
      y: clampedTarget.y,
      at: now,
    });

    const charLayout = this.buildCharacterLayout();
    this.character.onKeyDown(vk, clampedTarget, charLayout, repeat);

    if (this.showKeyBubbles && !this.gamepadActive) {
      const label = formatBubbleForVk(vk, spec);
      if (label) {
        this.spawnBubble(label, spec.id === 'space', clampedTarget.x, now);
      }
    }
  }

  public onKeyUp(vk: number): void {
    this.character.onKeyUp(vk);
    this.heldKeys.delete(vk);
    if (this.privacyMode) return;
    const spec = resolveKeyByVk(vk, this.keyboardLayout);
    if (!spec) return;
    this.wakeAction();
    let stillHeldSameSpec = false;
    for (const h of this.heldKeys.values()) {
      if (h.specId === spec.id) {
        stillHeldSameSpec = true;
        break;
      }
    }
    if (!stillHeldSameSpec) {
      const anim = this.keyAnims.get(spec.id);
      if (anim) anim.pressed = false;
    }
  }

  public onGlobalMouseMove(nx: number, ny: number): void {
    const now = performance.now();
    const moveDelta = Math.hypot(nx - this.lastMouseNX, ny - this.lastMouseNY);

    const jitterThreshold = this.asleep ? 0.006 : 0.0028;
    if (moveDelta < jitterThreshold) {
      return;
    }

    this.lastMouseNX = nx;
    this.lastMouseNY = ny;
    this.lastCursorEyeAt = now;
    this.lastGlobalMouseAt = now;

    if (!this.mouseVisible && !this.tabletActive) {
      if (!this.asleep) {
        this.wakeAmbient(now);
      }
      return;
    }

    const typingNow = now - this.lastAnyKeyAt < 500 || this.heldKeys.size > 0;
    if (typingNow && moveDelta < 0.015) {
      return;
    }

    this.wakeCharacter(now, false);
    if (!this.embedded) {
      this.recordPointerSpeed(nx, ny, now);
    }
    if (this.pad.enabled && !this.tabletActive) {
      this.pad.onPointerMove(nx, ny, now);
    }
    this.mouseTargetOffsetX = (nx - 0.5) * 14;
    this.mouseTargetOffsetY = (ny - 0.5) * 11;
    this.tabletTargetPenX = (Math.max(0, Math.min(1, nx)) - 0.5) * 2;
    this.tabletTargetPenY = (Math.max(0, Math.min(1, ny)) - 0.5) * 2;
    this.lastMouseMoveAt = now;
  }

  private getMouseButtonColors(): { left: string; right: string; middle: string } {
    const primary = this.skinAccentColor;
    const scroll = this.skinAccentSideColor;
    const isWarmAccent = /^#(f[a-f0-9][89a-c]|ff[789a-c]|e[5-9a-f][2-6a-c])/i.test(primary);
    const rightColor = isWarmAccent ? '#58c7ff' : '#ff7b3b';
    return { left: primary, right: rightColor, middle: scroll };
  }

  private spawnMouseBadge(button: 'left' | 'right' | 'middle', now: number): void {
    if (this.pad.enabled && !this.tabletActive) return;
    if (!this.showKeyBubbles) return;
    const colors = this.getMouseButtonColors();
    const label = button === 'left' ? 'LMB' : button === 'right' ? 'RMB' : 'MMB';
    const color = button === 'left' ? colors.left : button === 'right' ? colors.right : colors.middle;
    const mx = this.mouseBaseX + this.mouseOffsetX;
    const my = this.mouseBaseY + this.mouseOffsetY;
    const sideShift = button === 'left' ? 10 : button === 'right' ? -10 : 0;

    if (this.mouseBadges.length >= 2) {
      this.mouseBadges.shift();
    }
    this.mouseBadges.push({
      id: this.nextBubbleId++,
      label,
      color,
      x: Math.max(24, mx + sideShift),
      y: my - 30,
      createdAt: now,
      lifetime: 560,
    });
  }

  public onMouseDown(button: string, point?: PadPoint): void {
    if (!this.mouseVisible && !this.tabletActive) return;
    if (this.pad.enabled && !this.tabletActive) this.pad.press(point);
    const now = performance.now();
    this.wakeCharacter(now);
    this.squashSpring.kick(1.2);
    if (button === 'left') {
      this.mouseLeftDown = true;
      this.mouseDownAt.left = now;
      this.mouseLeftPress = 1;
      this.spawnMouseBadge('left', now);
    } else if (button === 'right') {
      this.mouseRightDown = true;
      this.mouseDownAt.right = now;
      this.mouseRightPress = 1;
      this.spawnMouseBadge('right', now);
    } else if (button === 'middle') {
      this.mouseMiddleDown = true;
      this.mouseDownAt.middle = now;
      this.mouseMiddlePress = 1;
      this.spawnMouseBadge('middle', now);
    }

    this.lastMouseMoveAt = now;
    this.lastMouseClickAt = now;
    this.character.resetLeftHandForMouse();
    this.character.onMouseAction(now);
  }

  public onMouseUp(button: string): void {
    if (!this.mouseVisible && !this.tabletActive) return;
    this.wakeAction();
    if (button === 'left') {
      this.mouseLeftDown = false;
      this.mouseDownAt.left = 0;
    } else if (button === 'right') {
      this.mouseRightDown = false;
      this.mouseDownAt.right = 0;
    } else if (button === 'middle') {
      this.mouseMiddleDown = false;
      this.mouseDownAt.middle = 0;
    }
  }

  public onMouseWheel(delta = 0): void {
    if (!this.mouseVisible && !this.tabletActive) return;
    const now = performance.now();
    if (this.pad.enabled && !this.tabletActive && delta !== 0) {
      this.pad.onScroll(delta, now);
    }
    this.wakeCharacter(now);
    this.mouseScrollFlash = 1;
    this.lastMouseMoveAt = now;
    this.lastMouseClickAt = now;
    this.character.resetLeftHandForMouse();
    this.character.onMouseAction(now);
  }

  private resetPetStrokes(): void {
    this.lastPetCursorX = null;
    this.lastPetCursorY = null;
    this.petAnchorX = null;
    this.petAnchorY = null;
    this.petStrokeDirX = 0;
    this.petStrokeDirY = 0;
    this.petStrokeTravel = 0;
    this.petReverseTravel = 0;
    this.petStrokeCount = 0;
  }

  private isCursorNearPeekHead(relX: number, relY: number): boolean {
    if (this.peekAmount <= 0.35) return false;
    const { tx, ty, rot, pivotX, pivotY } = this.peekTransform;
    if (this.embedded) {
      const lx = relX * this.logicalW;
      const ly = relY * this.logicalH;
      if (this.hitTestCatZoneLogical(lx, ly) !== 'head') return false;
      const { offsetX, offsetY, uniformScale } = this.getViewportTransform();
      const s = Math.max(0.001, uniformScale);
      const leftEdge = -offsetX / s;
      const rightEdge = (this.canvas.width - offsetX) / s;
      const topEdge = -offsetY / s;
      const bottomEdge = (this.canvas.height - offsetY) / s;
      const dx = lx - pivotX;
      const dy = ly - pivotY;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const vx = pivotX + tx + dx * cos - dy * sin;
      const vy = pivotY + ty + dx * sin + dy * cos;
      return vx >= leftEdge && vx <= rightEdge && vy >= topEdge && vy <= bottomEdge;
    }
    if (relX < 0 || relX > 1 || relY < 0 || relY > 1) return false;
    const rawX = relX * this.logicalW;
    const rawY = relY * this.logicalH;
    const dx = rawX - (pivotX + tx);
    const dy = rawY - (pivotY + ty);
    const cos = Math.cos(-rot);
    const sin = Math.sin(-rot);
    const lx = pivotX + dx * cos - dy * sin;
    const ly = pivotY + dx * sin + dy * cos;
    return this.hitTestCatZoneLogical(lx, ly) === 'head';
  }

  public onWindowCursor(
    relX: number,
    relY: number,
    overCat: boolean,
    input: 'pointer' | 'touch' = 'pointer',
  ): void {
    const now = performance.now();
    const cursorDelta = Math.hypot(relX - this.cursorRelX, relY - this.cursorRelY);
    const hasPointerPosition = input === 'pointer';
    const effectiveOverCat =
      overCat || (hasPointerPosition && this.isCursorNearPeekHead(relX, relY));
    if (
      relX !== this.cursorRelX ||
      relY !== this.cursorRelY ||
      effectiveOverCat !== this.cursorOverCat ||
      hasPointerPosition !== this.hasPointerPosition
    ) {
      if (!(this.asleep && !effectiveOverCat)) {
        this.wakeAmbient(now);
      }
      if (cursorDelta > 0.0015) {
        this.lastCursorEyeAt = now;
      }
    }
    this.hasPointerPosition = hasPointerPosition;
    this.cursorRelX = relX;
    this.cursorRelY = relY;
    this.cursorOverCat = effectiveOverCat;

    if (effectiveOverCat && !this.mouseLeftDown && !this.mouseRightDown) {
      const px = relX * this.logicalW;
      const py = relY * this.logicalH;
      if (this.lastPetCursorX !== null && this.lastPetCursorY !== null) {
        const dx = px - this.lastPetCursorX;
        const dy = py - this.lastPetCursorY;
        const dist = Math.hypot(dx, dy);
        if (dist > 1.5 && dist < 80) {
          this.lastPetMoveAt = now;
          const MIN_STROKE_PX = 14;
          const REQUIRED_STROKES = 2;

          if (this.petAnchorX === null || this.petAnchorY === null) {
            this.petAnchorX = this.lastPetCursorX;
            this.petAnchorY = this.lastPetCursorY;
          }

          if (this.petStrokeDirX === 0 && this.petStrokeDirY === 0) {
            const vx = px - this.petAnchorX;
            const vy = py - this.petAnchorY;
            const segLen = Math.hypot(vx, vy);
            if (segLen >= MIN_STROKE_PX) {
              this.petStrokeDirX = vx / segLen;
              this.petStrokeDirY = vy / segLen;
              this.petStrokeTravel = segLen;
              this.petReverseTravel = 0;
            }
          } else {
            const ux = dx / dist;
            const uy = dy / dist;
            const dot = ux * this.petStrokeDirX + uy * this.petStrokeDirY;
            if (dot >= 0.35) {
              this.petStrokeTravel += dist;
              this.petReverseTravel = Math.max(0, this.petReverseTravel - dist * 0.5);
            } else {
              this.petReverseTravel += dist;
              if (this.petStrokeTravel >= MIN_STROKE_PX && this.petReverseTravel >= MIN_STROKE_PX) {
                this.petStrokeCount += 1;
                this.petStrokeDirX = ux;
                this.petStrokeDirY = uy;
                this.petStrokeTravel = this.petReverseTravel;
                this.petReverseTravel = 0;
                this.petAnchorX = this.lastPetCursorX;
                this.petAnchorY = this.lastPetCursorY;
              }
            }
          }

          if (this.petStrokeCount >= REQUIRED_STROKES) {
            const zone = this.hitTestCatZoneLogical(px, py);
            if (zone === 'chin') {
              this.triggerChinScratchDemo(2200);
              this.onInteractionSync?.({ kind: 'pet', zone: 'chin' });
            } else {
              this.petEnergy = Math.min(1, this.petEnergy + dist * 0.015);
              this.wakeCharacter(now);
              this.onInteractionSync?.({ kind: 'pet', zone: 'head' });
            }
          }
        }
      } else {
        this.petAnchorX = px;
        this.petAnchorY = py;
      }
      this.lastPetCursorX = px;
      this.lastPetCursorY = py;
    } else {
      this.resetPetStrokes();
    }
  }

  // ---- Keyboard projection & bubbles ----

  private projectKeyboardPoint(uCol: number, rowPos: number): Vec2 {
    const layout = getKeyboardLayout(this.keyboardLayout);
    const isCatFacing = this.keyboardOrientation === 'cat';
    const screenU = isCatFacing ? layout.totalUnits - uCol : uCol;
    const screenRow = isCatFacing ? layout.totalRows - rowPos : rowPos;

    const padX = 7;
    const padY = 6;
    const innerW = this.kbWidth - padX * 2;
    const innerH = this.kbHeight - padY * 2;
    const localX = -innerW / 2 + (screenU / layout.totalUnits) * innerW;
    const localY = -innerH / 2 + (screenRow / layout.totalRows) * innerH;

    const depthFactor = 0.94 + (screenRow / layout.totalRows) * 0.09;
    const px = localX * depthFactor;
    const py = localY;

    const cos = Math.cos(this.kbTiltRad);
    const sin = Math.sin(this.kbTiltRad);
    return {
      x: this.kbCenterX + px * cos - py * sin,
      y: this.kbCenterY + px * sin + py * cos,
    };
  }

  private getKeyWorldCenter(spec: KeySpec): Vec2 {
    const layout = getKeyboardLayout(this.keyboardLayout);
    const isCatFacing = this.keyboardOrientation === 'cat';
    const uClamped = Math.max(0.65, Math.min(layout.totalUnits - 0.65, spec.uStart + spec.uWidth * 0.5));
    const rY = spec.rowY ?? spec.row;
    const rSpan = spec.rowSpan ?? 1;
    let rowPos = rY + rSpan * 0.5;
    if (isCatFacing && rY <= 0.1) {
      rowPos = rY + 0.68;
    } else if (!isCatFacing && rY + rSpan >= layout.totalRows - 0.1) {
      rowPos = rY + rSpan - (rSpan < 1 ? rSpan / 2 : 0.68);
    }
    return this.projectKeyboardPoint(uClamped, rowPos);
  }

  private clampToKeyboardSurface(pt: Vec2): Vec2 {
    const dx = pt.x - this.kbCenterX;
    const dy = pt.y - this.kbCenterY;
    const cos = Math.cos(-this.kbTiltRad);
    const sin = Math.sin(-this.kbTiltRad);
    const lx = dx * cos - dy * sin;
    const ly = dx * sin + dy * cos;

    const maxX = this.kbWidth * 0.5 - 15;
    const minY = -this.kbHeight * 0.5 + 8;
    const maxY = this.kbHeight * 0.5 - 14;
    const cx = Math.max(-maxX, Math.min(maxX, lx));
    const cy = Math.max(minY, Math.min(maxY, ly));

    const rcos = Math.cos(this.kbTiltRad);
    const rsin = Math.sin(this.kbTiltRad);
    return {
      x: this.kbCenterX + cx * rcos - cy * rsin,
      y: this.kbCenterY + cx * rsin + cy * rcos,
    };
  }

  private spawnBubble(label: string, isSpace: boolean, keyX: number, now: number): void {
    if (this.bubbles.length >= 6) {
      this.bubbles.shift();
    }
    const minX = this.keyboardLayout === '108' ? 145 : this.keyboardLayout === '98' ? 136 : 125;
    const maxX = this.logicalW - 105;
    const baseX = Math.max(minX, Math.min(maxX, keyX * 0.45 + this.kbCenterX * 0.55));
    const staggerY = 258 + ((this.nextBubbleId % 3) - 1) * 10 + (Math.random() - 0.5) * 6;
    this.bubbles.push({
      id: this.nextBubbleId++,
      label,
      isSpace,
      x: baseX,
      targetX: baseX,
      y: 292,
      targetY: staggerY,
      rot: ((Math.random() - 0.5) * 4.5 * Math.PI) / 180,
      createdAt: now,
      lifetime: 940,
    });
    this.layoutBubbles();
  }

  private layoutBubbles(): void {
    const count = this.bubbles.length;
    if (count === 0) return;

    const widths = this.bubbles.map((b) => (b.isSpace ? 40 : Math.max(25, b.label.length * 7.5 + 14)));
    const gap = 3.5;
    const totalW = widths.reduce((a, b) => a + b, 0) + gap * (count - 1);
    const anchor = this.kbCenterX + 12;
    const leftBound = this.keyboardLayout === '108' ? 140 : this.keyboardLayout === '98' ? 133 : 126;
    const rightBound = this.logicalW - 82;
    let cursor = Math.max(leftBound, Math.min(rightBound - totalW, anchor - totalW * 0.5));

    for (let i = 0; i < count; i++) {
      const w = widths[i];
      this.bubbles[i].targetX = cursor + w * 0.5;
      cursor += w + gap;
    }
  }

  private buildCharacterLayout(): GameCharacterLayout {
    const mx = this.mouseBaseX + this.mouseOffsetX;
    const my = this.mouseBaseY + this.mouseOffsetY;
    const localBtnX = this.mouseLeftDown ? -6.5 : this.mouseRightDown ? 6.5 : 0;
    const localBtnY = -10.5;
    const ang = this.kbTiltRad + Math.PI;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const padPoint = this.padWorldPoint();

    let cursorPt: { x: number; y: number } | null = null;
    if (this.hasPointerPosition) {
      const rawX = this.cursorRelX * this.logicalW;
      const rawY = this.cursorRelY * this.logicalH;
      if (this.peekAmount > 0.01) {
        const { tx, ty, rot, pivotX, pivotY } = this.peekTransform;
        const dx = rawX - (pivotX + tx);
        const dy = rawY - (pivotY + ty);
        const cos = Math.cos(-rot);
        const sin = Math.sin(-rot);
        cursorPt = {
          x: pivotX + dx * cos - dy * sin,
          y: pivotY + dx * sin + dy * cos,
        };
      } else {
        cursorPt = { x: rawX, y: rawY };
      }
    }

    const tabletMetrics = this.tabletActive ? this.getTablet2DMetrics() : null;
    const gamepadLimbs = this.gamepadActive ? this.computeGamepad2DLimbs() : null;

    return {
      logicalW: this.logicalW,
      charCenterX: this.charCenterX,
      kbCenterX: this.kbCenterX,
      kbCenterY: this.kbCenterY,
      kbWidth: this.kbWidth,
      kbHeight: this.kbHeight,
      kbTiltRad: this.kbTiltRad,
      mouseBtnX:
        this.pad.enabled && !this.tabletActive
          ? padPoint.x
          : mx + localBtnX * c - localBtnY * s,
      mouseBtnY:
        this.pad.enabled && !this.tabletActive
          ? padPoint.y
          : my + localBtnX * s + localBtnY * c,
      cursor: cursorPt,
      mouseNX: this.eyeGazeMode === 'screen' ? this.lastMouseNX : this.cursorRelX,
      mouseNY: this.eyeGazeMode === 'screen' ? this.lastMouseNY : this.cursorRelY,
      screenMouseNX: this.lastMouseNX,
      screenMouseNY: this.lastMouseNY,
      eyeGazeMode: this.eyeGazeMode,
      lastCursorEyeAt: this.lastCursorEyeAt,
      lastGlobalMouseAt: this.lastGlobalMouseAt,
      mouseLeft: this.mouseVisible || this.tabletActive ? this.mouseLeftDown : false,
      mouseRight: this.mouseVisible || this.tabletActive ? this.mouseRightDown : false,
      mouseActiveAt: this.mouseVisible || this.tabletActive ? this.lastMouseMoveAt : -10000,
      mouseClickAt: this.mouseVisible || this.tabletActive ? this.lastMouseClickAt : -10000,
      petEnergy: this.petEnergy,
      privacyMode: this.privacyMode,
      privacyTypingAt: this.privacyTypingAt,
      is108: this.keyboardLayout === '108',
      keyboardLayout: this.keyboardLayout,
      peekAmount: Math.max(0, Math.min(1, this.peekAmount)),
      tabletActive: this.tabletActive,
      tabletNibX: tabletMetrics?.nibX,
      tabletNibY: tabletMetrics?.nibY,
      tabletDrawing: this.tabletActive && this.mouseLeftDown && !this.privacyMode,
      gamepadActive: this.gamepadActive,
      gamepadLeft: gamepadLimbs?.left ?? null,
      gamepadRight: gamepadLimbs?.right ?? null,
      gamepadBounce: this.gpBounce,
      asleep: this.asleep,
      emotion: this.activeEmotion,
    };
  }

  // ---- Simulation update ----

  private update(dt: number, now: number): void {
    this.elapsed += dt;
    this.lastDt = dt;

    if (this.activeEmotionUntil > 0 && now >= this.activeEmotionUntil) {
      this.activeEmotion = 'none';
      this.activeEmotionUntil = -10000;
    }

    const MOUSE_STUCK_FALLBACK_MS = 10_000;
    const lastMouseActivity = Math.max(this.lastMouseMoveAt, this.lastMouseClickAt);
    if (
      this.mouseLeftDown &&
      now - Math.max(lastMouseActivity, this.mouseDownAt.left) > MOUSE_STUCK_FALLBACK_MS
    ) {
      this.mouseLeftDown = false;
      this.mouseDownAt.left = 0;
    }
    if (
      this.mouseRightDown &&
      now - Math.max(lastMouseActivity, this.mouseDownAt.right) > MOUSE_STUCK_FALLBACK_MS
    ) {
      this.mouseRightDown = false;
      this.mouseDownAt.right = 0;
    }
    if (
      this.mouseMiddleDown &&
      now - Math.max(lastMouseActivity, this.mouseDownAt.middle) > MOUSE_STUCK_FALLBACK_MS
    ) {
      this.mouseMiddleDown = false;
      this.mouseDownAt.middle = 0;
    }

    const KEY_HOLD_STALE_MS = 15_000;
    for (const [vk, held] of this.heldKeys) {
      if (now - held.at > KEY_HOLD_STALE_MS) {
        this.heldKeys.delete(vk);
        this.character.onKeyUp(vk);
        const anim = this.keyAnims.get(held.specId);
        if (anim) anim.pressed = false;
      }
    }

    if (this.petStrokeCount > 0 && now - this.lastPetMoveAt > 2200) {
      this.resetPetStrokes();
    }

    const mLerp = 1 - Math.exp(-28 * dt);
    this.mouseOffsetX += (this.mouseTargetOffsetX - this.mouseOffsetX) * mLerp;
    this.mouseOffsetY += (this.mouseTargetOffsetY - this.mouseOffsetY) * mLerp;
    if (!this.mouseLeftDown && this.mouseLeftPress > 0) {
      this.mouseLeftPress = Math.max(0, this.mouseLeftPress - dt * 5.8);
    }
    if (!this.mouseRightDown && this.mouseRightPress > 0) {
      this.mouseRightPress = Math.max(0, this.mouseRightPress - dt * 5.8);
    }
    if (!this.mouseMiddleDown && this.mouseMiddlePress > 0) {
      this.mouseMiddlePress = Math.max(0, this.mouseMiddlePress - dt * 5.8);
    }
    this.mouseScrollFlash = Math.max(0, this.mouseScrollFlash - dt * 4.5);
    this.mouseBadges = this.mouseBadges.filter((b) => now - b.createdAt < b.lifetime);

    const previewWanted = this.peekPreviewEdge !== 'none';
    const peekWanted = previewWanted || (this.peekEdge !== 'none' && !this.isDragging);
    const peekGoal = previewWanted ? 0.90 : peekWanted ? 1.0 : 0.0;
    this.peekAmount = Math.max(0, Math.min(1.06, this.peekSpring.step(peekGoal, dt)));
    const peekHoverWanted = (peekWanted && !this.privacyMode && this.cursorOverCat) || previewWanted ? 1 : 0;
    this.peekHover = Math.max(0, Math.min(1, this.peekHoverSpring.step(peekHoverWanted, dt)));
    this.peekTransform = this.computePeekTransform2D();

    const sleepAfterMs = this.embedded ? 20_000 : 28_000;
    const idleMs = now - this.lastInputAt;
    const blockingSleep =
      this.isDragging ||
      peekWanted ||
      this.petEnergy >= 0.15 ||
      this.activeEmotion !== 'none' ||
      (this.pad.enabled && this.pad.points.length > 0);
    if (!this.privacyMode && !this.asleep && !blockingSleep && idleMs > sleepAfterMs) {
      this.asleep = true;
    }

    while (this.pointerSamples.length > 0 && now - this.pointerSamples[0].t > 220) {
      this.pointerSamples.shift();
    }
    const pointerSpeed =
      this.pointerSamples.reduce((acc, s) => acc + s.dist, 0) / 0.22;
    if (
      !this.asleep &&
      !this.privacyMode &&
      this.activeEmotion === 'none' &&
      now - this.lastAnyKeyAt > 900 &&
      this.pointerSamples.length >= 4 &&
      pointerSpeed > 0.92
    ) {
      this.activeEmotion = 'curious';
      this.activeEmotionUntil = now + 2200;
    }

    this.squashSpring.step(0, dt);
    this.deskHopY = this.deskHopSpring.step(0, dt);
    this.kbBounce = Math.max(0, this.kbBounce - dt * 15);
    this.petEnergy = Math.max(0, this.petEnergy - dt * (this.cursorOverCat ? 0.22 : 1.15));

    const wantPrivacy = this.privacyMode ? 1 : 0;
    this.privacyClose += (wantPrivacy - this.privacyClose) * (1 - Math.exp(-14 * dt));

    if (this.tabletActive) {
      const penFollow = 1 - Math.exp(-18 * dt);
      this.tabletPenX += (this.tabletTargetPenX - this.tabletPenX) * penFollow;
      this.tabletPenY += (this.tabletTargetPenY - this.tabletPenY) * penFollow;
      const drawingNow =
        this.mouseLeftDown &&
        !this.privacyMode &&
        !this.gamepadActive &&
        (now - this.lastMouseMoveAt < 900 || this.mouseLeftDown);
      if (drawingNow) {
        const u = Math.max(0.05, Math.min(0.95, 0.5 + this.tabletPenX * 0.39));
        const v = Math.max(0.05, Math.min(0.95, 0.5 + this.tabletPenY * 0.37));
        const prev = this.tabletStrokes.length > 0 ? this.tabletStrokes[this.tabletStrokes.length - 1] : null;
        if (!prev || !this.tabletWasDrawing || Math.hypot(u - prev.u, v - prev.v) >= 0.014) {
          this.tabletStrokes.push({ u, v, at: now, breakLine: !this.tabletWasDrawing });
          if (this.tabletStrokes.length > 72) {
            this.tabletStrokes.shift();
          }
        }
      }
      this.tabletWasDrawing = drawingNow;
      while (this.tabletStrokes.length > 0 && now - this.tabletStrokes[0].at > 1380) {
        this.tabletStrokes.shift();
      }
    }

    if (this.gamepadActive) {
      this.gpClock += dt;
      const stickFollow = 1 - Math.exp(-30 * dt);
      this.gpSmLx += (this.gpTarget.lx - this.gpSmLx) * stickFollow;
      this.gpSmLy += (this.gpTarget.ly - this.gpSmLy) * stickFollow;
      this.gpSmRx += (this.gpTarget.rx - this.gpSmRx) * stickFollow;
      this.gpSmRy += (this.gpTarget.ry - this.gpSmRy) * stickFollow;
      this.gpSmLt += (this.gpTarget.lt - this.gpSmLt) * stickFollow;
      this.gpSmRt += (this.gpTarget.rt - this.gpSmRt) * stickFollow;

      const btnDown = 1 - Math.exp(-48 * dt);
      const btnUp = 1 - Math.exp(-20 * dt);
      for (let i = 0; i < 12; i++) {
        const down = (this.gpTarget.buttons & (1 << i)) !== 0 ? 1 : 0;
        const cur = this.gpBtnAnim[i];
        const next = cur + (down - cur) * (down ? btnDown : btnUp);
        this.gpBtnAnim[i] = !down && next < 0.002 ? 0 : next;
      }
      this.gpBounce = Math.max(0, this.gpBounce - dt * 5.4);
      this.gpTapL = Math.max(0, this.gpTapL - dt * 9.0);
      this.gpTapR = Math.max(0, this.gpTapR - dt * 9.0);
    }

    for (const anim of this.keyAnims.values()) {
      if (!anim.pressed && anim.pressAmount > 0) {
        anim.pressAmount = Math.max(0, anim.pressAmount - dt * 5.0);
      }
    }

    const beforeLen = this.bubbles.length;
    this.bubbles = this.bubbles.filter((b) => now - b.createdAt < b.lifetime);
    if (this.bubbles.length !== beforeLen) {
      this.layoutBubbles();
    }
    for (const b of this.bubbles) {
      const age = (now - b.createdAt) / b.lifetime;
      b.x += (b.targetX - b.x) * (1 - Math.exp(-18 * dt));
      const desiredY = b.targetY - age * 10;
      b.y += (desiredY - b.y) * (1 - Math.exp(-16 * dt));
    }

    this.character.update(dt, now, this.buildCharacterLayout());
  }

  // ---- High-fidelity 5-layer 2D Game Character rendering ----

  private render(now: number): void {
    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    if (this.chromaKeyBg) {
      ctx.fillStyle = this.chromaKeyBg;
      ctx.fillRect(0, 0, cw, ch);
    } else {
      ctx.clearRect(0, 0, cw, ch);
    }

    ctx.save();
    const { offsetX, offsetY, uniformScale } = this.getViewportTransform();
    ctx.translate(offsetX, offsetY);
    ctx.scale(uniformScale, uniformScale);

    const layout = this.buildCharacterLayout();
    const peekP = Math.max(0, Math.min(1, this.peekAmount));

    // Layer 1: Game Character sprite & cheek blush (with clean edge-peek transform)
    ctx.save();
    if (peekP > 0.004) {
      const { tx, ty, rot, pivotX, pivotY } = this.peekTransform;
      ctx.translate(pivotX + tx, pivotY + ty);
      ctx.rotate(rot);
      ctx.translate(-pivotX, -pivotY);
    }
    this.character.renderBody(ctx, now, layout, peekP);
    ctx.restore();

    // Layer 2: Desk peripherals (2D Gamepad OR Tablet/Mouse/Trackpad + Mechanical Keyboard)
    if (peekP < 0.78) {
      if (this.gamepadActive) {
        this.drawGamepad2D(ctx, peekP);
      } else {
        ctx.save();
        if (peekP > 0.01) {
          ctx.globalAlpha = Math.max(0, 1 - peekP * 1.35);
          ctx.translate(0, peekP * 54);
        }
        if (this.tabletActive) {
          this.drawDrawingTablet(ctx);
          // Resting stylus only when character is not actively holding stylus to draw
          const mouseModeNow =
            !this.privacyMode &&
            this.petEnergy <= 0.25 &&
            this.activeEmotion !== 'happy' &&
            this.activeEmotion !== 'chin' &&
            this.activeEmotion !== 'angry' &&
            this.activeEmotion !== 'dizzy' &&
            (this.mouseLeftDown || this.mouseRightDown || now - this.lastMouseMoveAt < 900);
          if (!mouseModeNow) {
            this.drawTabletStylus(ctx, peekP);
          }
        } else if (this.mouseVisible) {
          this.drawMiniMouse(ctx);
        }
        this.drawKeyboard(ctx);
        if (!this.tabletActive && this.mouseVisible) {
          this.drawPadClick(ctx);
        }
        ctx.restore();
      }
    }

    // Layer 3: Foreground sleeves, crimson wrist wraps, chibi hands, particles & emotion FX
    if (peekP < 0.35) {
      ctx.save();
      if (peekP > 0.004) {
        const { tx, ty, rot, pivotX, pivotY } = this.peekTransform;
        ctx.translate(pivotX + tx, pivotY + ty);
        ctx.rotate(rot);
        ctx.translate(-pivotX, -pivotY);
      }
      if (peekP > 0.01) {
        ctx.globalAlpha = Math.max(0, 1 - peekP * 3.0);
      }
      this.character.renderForeground(ctx, this.lastDt, now, layout);
      ctx.restore();
    }

    // Layer 4: Edge-peek chibi hands gripping the left/right border
    if (peekP > 0.22) {
      const s = Math.max(0.001, uniformScale);
      const leftEdge = -offsetX / s;
      const rightEdge = (cw - offsetX) / s;
      const topEdge = -offsetY / s;
      const bottomEdge = (ch - offsetY) / s;
      const midY = (topEdge + bottomEdge) * 0.5;
      const isLeft = this.peekVisualEdge === 'left';
      const edgeX = isLeft ? leftEdge : rightEdge;
      this.character.renderEdgePeekHands(ctx, edgeX, midY, isLeft, peekP, now);
    }

    // Layer 5: Floating keycap bubbles & mouse click badges
    if (this.showKeyBubbles && !this.privacyMode && !this.gamepadActive && peekP < 0.4) {
      this.drawKeyBubbles(ctx);
      this.drawMouseBadges(ctx);
    }

    ctx.restore();
  }

  // ---- Peripherals rendering ----

  private getTablet2DMetrics(): {
    cx: number;
    cy: number;
    w: number;
    h: number;
    tilt: number;
    padLeft: number;
    padTop: number;
    padW: number;
    padH: number;
    nibX: number;
    nibY: number;
  } {
    const cx = this.keyboardLayout === '108' ? 48 : this.keyboardLayout === '98' ? 46 : 48;
    const cy = this.mouseBaseY + this.deskHopY * 1.35 + 4;
    const w = 68;
    const h = 50;
    const tilt = -0.055;
    const padLeft = -16;
    const padTop = -19;
    const padW = 46;
    const padH = 38;
    const localNibX = padLeft + padW * 0.5 + this.tabletPenX * (padW * 0.39);
    const localNibY = padTop + padH * 0.5 + this.tabletPenY * (padH * 0.37);
    const c = Math.cos(tilt);
    const s = Math.sin(tilt);
    return {
      cx,
      cy,
      w,
      h,
      tilt,
      padLeft,
      padTop,
      padW,
      padH,
      nibX: cx + localNibX * c - localNibY * s,
      nibY: cy + localNibX * s + localNibY * c,
    };
  }

  private drawDrawingTablet(ctx: CanvasRenderingContext2D): void {
    const tm = this.getTablet2DMetrics();
    const colors = this.getMouseButtonColors();
    const now = performance.now();
    const lPress = this.mouseLeftPress;
    const rPress = this.mouseRightPress;

    ctx.save();
    ctx.translate(tm.cx, tm.cy);
    ctx.rotate(tm.tilt);

    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    this.roundRect(ctx, -tm.w * 0.5 + 1.5, -tm.h * 0.5 + 3.2, tm.w, tm.h, 7);
    ctx.fill();

    const bodyGrad = ctx.createLinearGradient(0, -tm.h * 0.5, 0, tm.h * 0.5);
    bodyGrad.addColorStop(0.0, '#2c303b');
    bodyGrad.addColorStop(1.0, '#1e212a');
    ctx.fillStyle = bodyGrad;
    this.roundRect(ctx, -tm.w * 0.5, -tm.h * 0.5, tm.w, tm.h, 6.5);
    ctx.fill();

    const ledOn = Math.max(lPress, rPress * 0.6) > 0.1;
    ctx.fillStyle = ledOn ? colors.left : '#535b6e';
    this.roundRect(ctx, -tm.w * 0.5 + 4.5, -tm.h * 0.5 + 5.0, 8.5, 2.6, 1.3);
    ctx.fill();

    for (let i = 0; i < 4; i++) {
      const ky = -13.5 + i * 8.6;
      ctx.fillStyle = '#484f60';
      this.roundRect(ctx, -tm.w * 0.5 + 4.5, ky, 8.5, 6.2, 1.8);
      ctx.fill();
      ctx.strokeStyle = 'rgba(18, 20, 26, 0.72)';
      ctx.lineWidth = 0.85;
      ctx.stroke();
    }

    ctx.fillStyle = '#363c4b';
    this.roundRect(ctx, tm.padLeft, tm.padTop, tm.padW, tm.padH, 3.6);
    ctx.fill();

    ctx.save();
    this.roundRect(ctx, tm.padLeft, tm.padTop, tm.padW, tm.padH, 3.6);
    ctx.clip();

    ctx.strokeStyle = 'rgba(218, 226, 245, 0.36)';
    ctx.lineWidth = 1.1;
    ctx.lineCap = 'round';
    const inset = 3.2;
    const tick = 4.2;
    const x0 = tm.padLeft + inset;
    const y0 = tm.padTop + inset;
    const x1 = tm.padLeft + tm.padW - inset;
    const y1 = tm.padTop + tm.padH - inset;
    for (const [cx, cy, sx, sy] of [
      [x0, y0, 1, 1],
      [x1, y0, -1, 1],
      [x0, y1, 1, -1],
      [x1, y1, -1, -1],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * tick, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + sy * tick);
      ctx.stroke();
    }

    if (this.tabletStrokes.length > 1) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 1; i < this.tabletStrokes.length; i++) {
        const p0 = this.tabletStrokes[i - 1];
        const p1 = this.tabletStrokes[i];
        if (p1.breakLine) continue;
        const alpha = Math.max(0, 1 - (now - p1.at) / 1350);
        if (alpha <= 0.01) continue;
        const sx0 = tm.padLeft + p0.u * tm.padW;
        const sy0 = tm.padTop + p0.v * tm.padH;
        const sx1 = tm.padLeft + p1.u * tm.padW;
        const sy1 = tm.padTop + p1.v * tm.padH;
        ctx.globalAlpha = alpha * 0.38;
        ctx.strokeStyle = colors.left;
        ctx.lineWidth = 3.8;
        ctx.beginPath();
        ctx.moveTo(sx0, sy0);
        ctx.lineTo(sx1, sy1);
        ctx.stroke();

        ctx.globalAlpha = alpha * 0.96;
        ctx.strokeStyle = colors.left;
        ctx.lineWidth = 1.85;
        ctx.beginPath();
        ctx.moveTo(sx0, sy0);
        ctx.lineTo(sx1, sy1);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    ctx.strokeStyle = '#15171d';
    ctx.lineWidth = 1.55;
    this.roundRect(ctx, -tm.w * 0.5, -tm.h * 0.5, tm.w, tm.h, 6.5);
    ctx.stroke();

    ctx.restore();
  }

  private drawTabletStylus(ctx: CanvasRenderingContext2D, peekP: number): void {
    const tm = this.getTablet2DMetrics();
    const colors = this.getMouseButtonColors();

    ctx.save();
    if (peekP > 0.01) {
      ctx.globalAlpha = Math.max(0, 1 - peekP * 1.35);
      ctx.translate(0, peekP * 54);
    }
    ctx.translate(tm.cx + 4, tm.cy + 8);
    ctx.rotate(-1.26);

    ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
    ctx.beginPath();
    ctx.ellipse(2, 1.5, 4.2, 1.8, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f2f4f8';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-1.3, -3.5);
    ctx.lineTo(1.3, -3.5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#171920';
    ctx.beginPath();
    ctx.moveTo(-1.3, -3.5);
    ctx.lineTo(-3.1, -10.5);
    ctx.lineTo(3.1, -10.5);
    ctx.lineTo(1.3, -3.5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = colors.left;
    ctx.fillRect(-3.2, -12.8, 6.4, 2.4);

    ctx.fillStyle = '#565e73';
    this.roundRect(ctx, -3.3, -41.5, 6.6, 29.0, 3.1);
    ctx.fill();
    ctx.fillStyle = 'rgba(216, 226, 245, 0.34)';
    this.roundRect(ctx, -2.0, -39.5, 1.5, 25.0, 0.75);
    ctx.fill();

    ctx.fillStyle = '#252a36';
    ctx.fillRect(-3.3, -23.0, 6.6, 10.2);
    ctx.fillStyle = '#9aa4bc';
    this.roundRect(ctx, 1.4, -21.5, 1.7, 5.4, 0.85);
    ctx.fill();

    ctx.strokeStyle = '#13151b';
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-3.3, -10.5);
    ctx.lineTo(-3.3, -38.5);
    ctx.arc(0, -38.5, 3.3, Math.PI, 0);
    ctx.lineTo(3.3, -10.5);
    ctx.closePath();
    ctx.stroke();

    ctx.restore();
  }

  private getGamepad2DAnchor(): { cx: number; cy: number; scaleX: number; scaleY: number } {
    const baseScale = 1.12;
    const sq = this.gpBounce * 0.048;
    return {
      cx: this.kbCenterX,
      cy: this.kbCenterY - 8 + this.deskHopY * 0.45 + sq * 4.5,
      scaleX: baseScale * (1 + sq * 0.32),
      scaleY: baseScale * (1 - sq * 0.65),
    };
  }

  private computeGamepad2DLimbs(): {
    left: { x: number; y: number };
    right: { x: number; y: number };
  } {
    const a = this.getGamepad2DAnchor();
    const toScreen = (px: number, py: number) => ({
      x: a.cx - px * a.scaleX,
      y: a.cy - py * a.scaleY,
    });

    const btns = this.gpTarget.buttons;
    const lsActive = Math.hypot(this.gpSmLx, this.gpSmLy) > 0.05;
    const rsActive = Math.hypot(this.gpSmRx, this.gpSmRy) > 0.05;
    const dpadBits = btns & (GAMEPAD_BTN.UP | GAMEPAD_BTN.DOWN | GAMEPAD_BTN.LEFT | GAMEPAD_BTN.RIGHT);
    const dpadActive = dpadBits !== 0;
    const abxyBits = btns & (GAMEPAD_BTN.A | GAMEPAD_BTN.B | GAMEPAD_BTN.X | GAMEPAD_BTN.Y);
    const abxyActive = abxyBits !== 0;
    const lbActive = (btns & GAMEPAD_BTN.LB) !== 0;
    const rbActive = (btns & GAMEPAD_BTN.RB) !== 0;
    const ltActive = this.gpSmLt > 0.08;
    const rtActive = this.gpSmRt > 0.08;

    const dpadPt = () => {
      let dx = 0;
      let dy = 0;
      let n = 0;
      if (btns & GAMEPAD_BTN.UP) { dy -= 7.2; n++; }
      if (btns & GAMEPAD_BTN.DOWN) { dy += 7.2; n++; }
      if (btns & GAMEPAD_BTN.LEFT) { dx -= 7.2; n++; }
      if (btns & GAMEPAD_BTN.RIGHT) { dx += 7.2; n++; }
      if (n > 0) { dx /= n; dy /= n; }
      return toScreen(-19 + dx, 13 + dy);
    };

    const abxyPt = () => {
      let dx = 0;
      let dy = 0;
      let n = 0;
      if (btns & GAMEPAD_BTN.A) { dy += 10.5; n++; }
      if (btns & GAMEPAD_BTN.B) { dx += 10.5; n++; }
      if (btns & GAMEPAD_BTN.X) { dx -= 10.5; n++; }
      if (btns & GAMEPAD_BTN.Y) { dy -= 10.5; n++; }
      if (n > 0) { dx /= n; dy /= n; }
      return toScreen(37 + dx, -5 + dy);
    };

    const lsPt = () => toScreen(-37 + this.gpSmLx * 6.8, -5 - this.gpSmLy * 6.8);
    const rsPt = () => toScreen(19 + this.gpSmRx * 6.8, 13 - this.gpSmRy * 6.8);

    let right: { x: number; y: number };
    if (lsActive) {
      right = lsPt();
    } else if (dpadActive) {
      const p = dpadPt();
      right = { x: p.x, y: p.y - Math.sin(this.gpTapR * Math.PI) * 7.5 };
    } else if (lbActive || ltActive) {
      const aimLt = ltActive && !lbActive;
      const p = toScreen(-38, aimLt ? -40.5 : -34.5);
      right = { x: p.x, y: p.y - Math.sin(this.gpTapR * Math.PI) * 5.5 };
    } else {
      right = toScreen(-44, 14);
    }

    let left: { x: number; y: number };
    if (abxyActive) {
      const p = abxyPt();
      left = { x: p.x, y: p.y - Math.sin(this.gpTapL * Math.PI) * 8.5 };
    } else if (rsActive) {
      left = rsPt();
    } else if (rbActive || rtActive) {
      const aimRt = rtActive && !rbActive;
      const p = toScreen(38, aimRt ? -40.5 : -34.5);
      left = { x: p.x, y: p.y - Math.sin(this.gpTapL * Math.PI) * 5.5 };
    } else {
      left = toScreen(44, 14);
    }

    return { left, right };
  }

  private traceGamepad2DPath(ctx: CanvasRenderingContext2D, sx: number, sy: number): void {
    ctx.beginPath();
    ctx.moveTo(0, -34 * sy);
    ctx.bezierCurveTo(18 * sx, -34 * sy, 31 * sx, -38 * sy, 46 * sx, -35 * sy);
    ctx.bezierCurveTo(60 * sx, -31 * sy, 68 * sx, -16 * sy, 71 * sx, 5 * sy);
    ctx.bezierCurveTo(75 * sx, 25 * sy, 73 * sx, 46 * sy, 59 * sx, 50 * sy);
    ctx.bezierCurveTo(47 * sx, 54 * sy, 39 * sx, 44 * sy, 33 * sx, 29 * sy);
    ctx.bezierCurveTo(27 * sx, 19 * sy, 16 * sx, 18 * sy, 0, 18 * sy);
    ctx.bezierCurveTo(-16 * sx, 18 * sy, -27 * sx, 19 * sy, -33 * sx, 29 * sy);
    ctx.bezierCurveTo(-39 * sx, 44 * sy, -47 * sx, 54 * sy, -59 * sx, 50 * sy);
    ctx.bezierCurveTo(-73 * sx, 46 * sy, -75 * sx, 25 * sy, -71 * sx, 5 * sy);
    ctx.bezierCurveTo(-68 * sx, -16 * sy, -60 * sx, -31 * sy, -46 * sx, -35 * sy);
    ctx.bezierCurveTo(-31 * sx, -38 * sy, -18 * sx, -34 * sy, 0, -34 * sy);
    ctx.closePath();
  }

  private drawGamepad2D(ctx: CanvasRenderingContext2D, peekP: number): void {
    const anchor = this.getGamepad2DAnchor();
    const colors = this.getMouseButtonColors();
    const accent = colors.left;

    ctx.save();
    if (peekP > 0.01) {
      ctx.globalAlpha = Math.max(0, 1 - peekP * 1.35);
      ctx.translate(0, peekP * 54);
    }

    if (!this.chromaKeyBg) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
      ctx.beginPath();
      ctx.ellipse(anchor.cx, anchor.cy + 44 * anchor.scaleY, 82 * anchor.scaleX, 13 * anchor.scaleY, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.translate(anchor.cx, anchor.cy);
    ctx.scale(anchor.scaleX, anchor.scaleY);
    ctx.rotate(Math.PI);

    const bumperActiveCol = '#22d3ee';
    const triggerActiveCol = '#ff6b2b';
    const drawTrigger = (side: -1 | 1, amt: number) => {
      const active = amt > 0.08;
      ctx.save();
      ctx.translate(side * 38, -41.5 + amt * 4.0);
      ctx.rotate(side * 0.14);
      ctx.fillStyle = active ? triggerActiveCol : '#202634';
      this.roundRect(ctx, -11.5, -6.0, 23, 12.0, 5.2);
      ctx.fill();
      ctx.strokeStyle = active ? '#ffedd5' : '#13161e';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
    };
    drawTrigger(-1, this.gpSmLt);
    drawTrigger(1, this.gpSmRt);

    const drawBumper = (side: -1 | 1, amt: number) => {
      const active = amt > 0.08;
      ctx.save();
      ctx.translate(side * 38, -35.2 + amt * 3.0);
      ctx.rotate(side * 0.14);
      ctx.fillStyle = active ? bumperActiveCol : '#343c4e';
      this.roundRect(ctx, -16.5, -5.2, 33, 10.4, 4.8);
      ctx.fill();
      ctx.strokeStyle = active ? '#e0f2fe' : '#141720';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
    };
    drawBumper(-1, this.gpBtnAnim[4]);
    drawBumper(1, this.gpBtnAnim[5]);

    ctx.fillStyle = '#141822';
    this.roundRect(ctx, -6, -37.2, 12, 3.6, 1.5);
    ctx.fill();

    ctx.save();
    ctx.translate(0, -4.5);
    this.traceGamepad2DPath(ctx, 1.0, 1.0);
    ctx.fillStyle = '#232834';
    ctx.fill();
    ctx.strokeStyle = '#13161e';
    ctx.lineWidth = 2.0;
    ctx.stroke();
    ctx.restore();

    this.traceGamepad2DPath(ctx, 0.965, 0.955);
    const faceGrad = ctx.createLinearGradient(0, 48, 0, -36);
    faceGrad.addColorStop(0, '#faf9f4');
    faceGrad.addColorStop(0.55, '#f2f0e8');
    faceGrad.addColorStop(1, '#dedbd0');
    ctx.fillStyle = faceGrad;
    ctx.fill();
    ctx.strokeStyle = '#181c26';
    ctx.lineWidth = 1.85;
    ctx.stroke();

    for (const s of [-1, 1] as const) {
      ctx.save();
      ctx.translate(s * 57, 23);
      ctx.rotate(s * -0.22);
      ctx.fillStyle = '#2d3240';
      this.roundRect(ctx, -6.5, -15, 13, 30, 6);
      ctx.fill();
      ctx.restore();
    }

    const anyBtn = Math.max(...this.gpBtnAnim);
    ctx.fillStyle = '#252a36';
    ctx.beginPath();
    ctx.arc(0, -11, 6.2, 0, Math.PI * 2);
    ctx.fill();
    const ledGlow = 0.72 + 0.16 * Math.sin(this.gpClock * 3.4) + anyBtn * 0.25;
    ctx.save();
    ctx.globalAlpha = Math.min(1, ledGlow);
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(0, -11, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const drawMiniBtn = (x: number, amt: number) => {
      ctx.fillStyle = amt > 0.08 ? accent : '#343a4b';
      this.roundRect(ctx, x - 4.5, -13 + amt * 1.2, 9, 4.2, 2.0);
      ctx.fill();
    };
    drawMiniBtn(-14, this.gpBtnAnim[11]);
    drawMiniBtn(14, this.gpBtnAnim[10]);

    const drawStick = (cx: number, cy: number, sx: number, sy: number) => {
      const mag = Math.min(1, Math.hypot(sx, sy));
      ctx.fillStyle = '#1c202a';
      ctx.beginPath();
      ctx.arc(cx, cy, 13.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#9aa4b8';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      const kx = cx + sx * 6.8;
      const ky = cy - sy * 6.8;
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.beginPath();
      ctx.arc(kx + 1.0, ky + 2.0, 10.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#2c3240';
      ctx.beginPath();
      ctx.arc(kx, ky, 10.0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = mag > 0.12 ? accent : '#5a647a';
      ctx.lineWidth = mag > 0.12 ? 2.1 : 1.5;
      ctx.stroke();

      ctx.fillStyle = '#202531';
      ctx.beginPath();
      ctx.arc(kx, ky, 6.2, 0, Math.PI * 2);
      ctx.fill();
    };
    drawStick(-37, -5, this.gpSmLx, this.gpSmLy);
    drawStick(19, 13, this.gpSmRx, this.gpSmRy);

    const dpx = -19;
    const dpy = 13;
    ctx.fillStyle = '#d8d5cb';
    ctx.beginPath();
    ctx.arc(dpx, dpy, 12.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#262b38';
    this.roundRect(ctx, dpx - 4.2, dpy - 11.2, 8.4, 22.4, 2.4);
    ctx.fill();
    this.roundRect(ctx, dpx - 11.2, dpy - 4.2, 22.4, 8.4, 2.4);
    ctx.fill();

    const drawDpadGlow = (x: number, y: number, w: number, h: number, amt: number) => {
      if (amt <= 0.05) return;
      ctx.save();
      ctx.globalAlpha = Math.min(1, amt * 0.95);
      ctx.fillStyle = accent;
      this.roundRect(ctx, x, y, w, h, 2.0);
      ctx.fill();
      ctx.restore();
    };
    drawDpadGlow(dpx - 3.6, dpy - 10.6, 7.2, 7.2, this.gpBtnAnim[6]);
    drawDpadGlow(dpx - 3.6, dpy + 3.4, 7.2, 7.2, this.gpBtnAnim[7]);
    drawDpadGlow(dpx - 10.6, dpy - 3.6, 7.2, 7.2, this.gpBtnAnim[8]);
    drawDpadGlow(dpx + 3.4, dpy - 3.6, 7.2, 7.2, this.gpBtnAnim[9]);

    const abx = 37;
    const aby = -5;
    const abxy: Array<{ idx: number; ch: string; dx: number; dy: number; bg: string; fg: string }> = [
      { idx: 0, ch: 'A', dx: 0, dy: 10.5, bg: '#22c55e', fg: '#ffffff' },
      { idx: 1, ch: 'B', dx: 10.5, dy: 0, bg: '#ef4444', fg: '#ffffff' },
      { idx: 2, ch: 'X', dx: -10.5, dy: 0, bg: '#3b82f6', fg: '#ffffff' },
      { idx: 3, ch: 'Y', dx: 0, dy: -10.5, bg: '#facc15', fg: '#1e222d' },
    ];
    for (const b of abxy) {
      const amt = this.gpBtnAnim[b.idx];
      const bx = abx + b.dx;
      const by = aby + b.dy + amt * 1.4;
      if (amt > 0.08) {
        ctx.save();
        ctx.globalAlpha = amt * 0.55;
        ctx.fillStyle = b.bg;
        ctx.beginPath();
        ctx.arc(bx, by, 7.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = '#242936';
      ctx.beginPath();
      ctx.arc(bx, by + 0.8, 5.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = b.bg;
      ctx.beginPath();
      ctx.arc(bx, by, 4.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '900 6.8px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = b.fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.ch, bx, by + 0.4);
    }

    const drawShoulderCallout = (
      x: number,
      y: number,
      label: 'LB' | 'RB' | 'LT' | 'RT',
      isTrigger: boolean,
      amt: number,
    ) => {
      if (amt <= 0.08) return;
      const pop = Math.min(1, (amt - 0.08) / 0.25);
      ctx.save();
      ctx.translate(x, y - pop * 3.5);
      ctx.rotate(Math.PI);
      const sc = 0.85 + 0.18 * pop;
      ctx.scale(sc, sc);
      ctx.globalAlpha = pop;
      const pw = isTrigger ? 26 : 24;
      const ph = isTrigger ? 14 : 12.5;
      ctx.fillStyle = isTrigger ? '#7c2d12' : '#0c4a6e';
      this.roundRect(ctx, -pw / 2 - 1.4, -ph / 2 - 1.4, pw + 2.8, ph + 2.8, 6.2);
      ctx.fill();
      ctx.fillStyle = isTrigger ? '#ff6b2b' : '#22d3ee';
      this.roundRect(ctx, -pw / 2, -ph / 2, pw, ph, 5.2);
      ctx.fill();
      ctx.strokeStyle = isTrigger ? '#ffedd5' : '#e0f2fe';
      ctx.lineWidth = 1.0;
      ctx.stroke();
      ctx.font = '900 7.8px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = isTrigger ? '#ffffff' : '#082f49';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 0, isTrigger ? -1.4 : 0.4);
      if (isTrigger) {
        const bw = pw - 6;
        ctx.fillStyle = 'rgba(67, 20, 7, 0.72)';
        this.roundRect(ctx, -bw / 2, 3.2, bw, 2.2, 1.1);
        ctx.fill();
        ctx.fillStyle = '#fef08a';
        this.roundRect(ctx, -bw / 2, 3.2, Math.max(2.2, bw * Math.min(1, amt)), 2.2, 1.1);
        ctx.fill();
      }
      ctx.restore();
    };
    const leftBoth = this.gpBtnAnim[4] > 0.08 && this.gpSmLt > 0.08;
    const rightBoth = this.gpBtnAnim[5] > 0.08 && this.gpSmRt > 0.08;
    drawShoulderCallout(-38, leftBoth ? -45 : -53, 'LB', false, this.gpBtnAnim[4]);
    drawShoulderCallout(-38, leftBoth ? -60.5 : -55, 'LT', true, this.gpSmLt);
    drawShoulderCallout(38, rightBoth ? -45 : -53, 'RB', false, this.gpBtnAnim[5]);
    drawShoulderCallout(38, rightBoth ? -60.5 : -55, 'RT', true, this.gpSmRt);

    ctx.restore();
  }

  private drawPadClick(ctx: CanvasRenderingContext2D): void {
    const mark = this.pad.clickMark();
    if (!mark || this.privacyMode) return;
    const p = this.padWorldPoint(mark.point);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(this.kbTiltRad);
    const flatten = this.padDepth / (this.padWidth * PAD_DEPTH_RATIO);
    ctx.transform(1, 0, this.padShear * flatten, flatten, 0, 0);
    ctx.globalAlpha *= mark.opacity;
    drawClickMark(ctx, 6.8 * mark.scale);
    ctx.restore();
  }

  private drawMiniMouse(ctx: CanvasRenderingContext2D): void {
    if (this.pad.enabled) {
      const down = this.pad.pressed || this.mouseLeftDown || this.mouseRightDown;
      ctx.save();
      ctx.translate(this.mouseBaseX, this.mouseBaseY + this.deskHopY);
      ctx.rotate(this.kbTiltRad);
      const w = this.padWidth;
      const d = this.padDepth;
      const glassY = -d / 2 + 0.4 + this.padTravel;
      ctx.save();
      ctx.transform(1, 0, this.padShear, 1, 0, 0);
      const outline = (inset: number, drop: number, radius: number) => {
        const half = w / 2 - inset;
        const y0 = -d / 2 + inset;
        const y1 = d / 2 - inset;
        this.trapezoidPath(
          ctx,
          half * this.deskWidthScale(this.padCenterY + y0),
          half * this.deskWidthScale(this.padCenterY + y1),
          y0 + drop,
          y1 + drop,
          radius,
        );
      };
      ctx.fillStyle = 'rgba(37,43,51,.18)';
      outline(0, 2.8, 6.3);
      ctx.fill();
      const metal = ctx.createLinearGradient(-w / 2, 0, w / 2, d / 2);
      metal.addColorStop(0, '#c6cbd0');
      metal.addColorStop(0.55, '#b2b7bc');
      metal.addColorStop(1, '#939aa1');
      ctx.fillStyle = metal;
      outline(0, 0, 6.3);
      ctx.fill();
      const glass = ctx.createLinearGradient(0, glassY, w * 0.22, d / 2);
      glass.addColorStop(0, '#fdfdfc');
      glass.addColorStop(1, down ? '#dfe3e5' : '#e9ecee');
      ctx.fillStyle = glass;
      outline(0.8, this.padTravel - 0.4, 5.7);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#167486';
      for (const touch of this.pad.points) {
        const p = this.padOffset(touch);
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, 2.85, (2.85 * d) / (w * PAD_DEPTH_RATIO), 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      return;
    }

    const mx = this.mouseBaseX + this.mouseOffsetX;
    const my = this.mouseBaseY + this.mouseOffsetY + this.deskHopY * 1.35;
    const rx = 18.5;
    const ry = 23.0;
    const lPress = this.mouseLeftPress;
    const rPress = this.mouseRightPress;
    const mPress = Math.max(this.mouseMiddlePress, this.mouseScrollFlash);
    const colors = this.getMouseButtonColors();

    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(-0.06);

    ctx.save();
    if (!this.chromaKeyBg) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 3.5;
    }
    ctx.fillStyle = '#c8cac4';
    ctx.beginPath();
    ctx.ellipse(0, 1.8, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const palmGrad = ctx.createLinearGradient(0, -ry, 0, 2);
    palmGrad.addColorStop(0.0, '#ecece7');
    palmGrad.addColorStop(1.0, '#f4f4f0');
    ctx.fillStyle = palmGrad;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, 0, rx - 0.5, ry - 0.5, 0, 0, Math.PI * 2);
    ctx.clip();

    const traceSeam = () => {
      ctx.moveTo(-rx - 2, -0.8);
      ctx.quadraticCurveTo(0, 1.8, rx + 2, -0.8);
    };

    ctx.beginPath();
    ctx.moveTo(0, 0.5);
    ctx.quadraticCurveTo(rx * 0.52, 0.4, rx + 2, -0.8);
    ctx.lineTo(rx + 2, ry + 2);
    ctx.lineTo(0, ry + 2);
    ctx.closePath();
    ctx.fillStyle = lPress > 0.08 ? colors.left : '#fafaf7';
    ctx.fill();
    if (lPress > 0.08) {
      ctx.fillStyle = `rgba(18, 22, 28, ${(0.18 * lPress).toFixed(3)})`;
      ctx.fillRect(0, -1, rx + 2, 3.8);
      ctx.fillRect(0, -1, 2.2, ry + 2);
    }

    ctx.beginPath();
    ctx.moveTo(-rx - 2, -0.8);
    ctx.quadraticCurveTo(-rx * 0.52, 0.4, 0, 0.5);
    ctx.lineTo(0, ry + 2);
    ctx.lineTo(-rx - 2, ry + 2);
    ctx.closePath();
    ctx.fillStyle = rPress > 0.08 ? colors.right : '#fafaf7';
    ctx.fill();
    if (rPress > 0.08) {
      ctx.fillStyle = `rgba(18, 22, 28, ${(0.18 * rPress).toFixed(3)})`;
      ctx.fillRect(-rx - 2, -1, rx + 2, 3.8);
      ctx.fillRect(-2.2, -1, 2.2, ry + 2);
    }

    ctx.strokeStyle = 'rgba(42, 45, 52, 0.56)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    traceSeam();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(42, 45, 52, 0.66)';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(0, 0.6);
    ctx.lineTo(0, ry + 1);
    ctx.stroke();

    ctx.fillStyle = '#2d2f36';
    this.roundRect(ctx, -2.5, 4.2, 5.0, 9.4, 2.5);
    ctx.fill();

    ctx.fillStyle = mPress > 0.12 ? colors.middle : '#6b6f78';
    this.roundRect(ctx, -1.7, 5.0 + this.mouseMiddlePress * 0.8, 3.4, 7.6, 1.7);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(-1.0, 8.8 + this.mouseMiddlePress * 0.8);
    ctx.lineTo(1.0, 8.8 + this.mouseMiddlePress * 0.8);
    ctx.stroke();

    const leftInk = lPress > 0.12 ? (isDarkColor(colors.left) ? '#ffffff' : '#14161a') : 'rgba(72, 76, 86, 0.56)';
    const rightInk = rPress > 0.12 ? (isDarkColor(colors.right) ? '#ffffff' : '#14161a') : 'rgba(72, 76, 86, 0.56)';
    ctx.font = '800 7.6px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = leftInk;
    ctx.fillText('L', 7.4, 14.0 + lPress * 0.9);
    ctx.fillStyle = rightInk;
    ctx.fillText('R', -7.4, 14.0 + rPress * 0.9);

    ctx.restore();

    ctx.strokeStyle = '#2b2d34';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }

  private drawKeyboard(ctx: CanvasRenderingContext2D): void {
    const layout = getKeyboardLayout(this.keyboardLayout);
    const isCatFacing = this.keyboardOrientation === 'cat';
    const mac = layout.id === 'macbook';
    const finish = macbookFinishes[this.whiteKeyboard ? 'white' : 'black'];
    const isDenseLayout = this.keyboardLayout === '108' || this.keyboardLayout === '98';
    const padX = 7;
    const padY = 6;
    const innerW = this.kbWidth - padX * 2;
    const innerH = this.kbHeight - padY * 2;

    ctx.save();
    ctx.translate(this.kbCenterX, this.kbCenterY + this.kbBounce * 1.1 + this.deskHopY);
    ctx.rotate(this.kbTiltRad);

    const topHalfW = (this.kbWidth * this.deskWidthScale(-this.kbHeight / 2)) / 2;
    const botHalfW = (this.kbWidth * this.deskWidthScale(this.kbHeight / 2)) / 2;
    const halfH = this.kbHeight / 2;
    const rowH = innerH / layout.totalRows;
    const unitW = innerW / layout.totalUnits;
    const gap = isDenseLayout ? 0.85 : 0.9;
    const pressedInk = isDarkColor(this.skinAccentColor) ? '#ffffff' : '#111214';

    const drawSingleKey = (
      targetCtx: CanvasRenderingContext2D,
      key: KeySpec,
      press: number,
    ) => {
      const rY = key.rowY ?? key.row;
      const rSpan = key.rowSpan ?? 1;
      const screenRowTop = isCatFacing ? layout.totalRows - (rY + rSpan) : rY;
      const screenUStart = isCatFacing
        ? layout.totalUnits - (key.uStart + key.uWidth)
        : key.uStart;

      const rowCenterFrac = (screenRowTop + rSpan * 0.5) / layout.totalRows;
      const depthScale = 0.94 + rowCenterFrac * 0.09;

      const rawX = -innerW / 2 + screenUStart * unitW + gap * 0.5;
      const rawW = key.uWidth * unitW - gap;
      const x = rawX * depthScale;
      const w = rawW * depthScale;
      const y = -innerH / 2 + screenRowTop * rowH + gap * 0.5 + press * 2.0;
      const h = rSpan * rowH - gap - 0.8;

      let topColor = mac ? finish.top : '#f8f8f5';
      let sideColor = mac ? finish.side : '#d0d2cc';
      if (press > 0.14) {
        topColor = this.skinAccentColor;
        sideColor = this.skinAccentSideColor;
      } else if (key.accent === 'orange') {
        topColor = '#f4a524';
        sideColor = '#c27a10';
      } else if (key.accent === 'mod') {
        topColor = '#efefeb';
        sideColor = '#c7c9c3';
      }

      if (press > 0.01) {
        targetCtx.fillStyle = mac ? finish.plate : '#d4d6d1';
        targetCtx.fillRect(x - 0.4, -innerH / 2 + screenRowTop * rowH + gap * 0.5 - 0.4, w + 0.8, h + 3.8);
      }

      targetCtx.fillStyle = sideColor;
      this.roundRect(targetCtx, x, y + 1.4, w, h, 1.8);
      targetCtx.fill();

      targetCtx.fillStyle = topColor;
      this.roundRect(targetCtx, x, y, w, h - 0.9, 1.8);
      targetCtx.fill();

      if (mac) {
        targetCtx.save();
        targetCtx.translate(x + w / 2, y + (h - 0.9) / 2);
        paintMacBookLegend(
          targetCtx,
          key,
          w,
          h - 0.9,
          isCatFacing,
          press > 0.14 ? pressedInk : finish.ink,
        );
        targetCtx.restore();
        return;
      }

      const legend = key.id === 'space' ? '' : key.id === 'esc' ? 'Esc' : key.label;
      if (legend) {
        const isWideWord = legend.length >= 3;
        const fontSize = isDenseLayout
          ? isWideWord
            ? 5.0
            : legend.length === 2
              ? 5.8
              : 7.2
          : isWideWord
            ? 5.6
            : legend.length === 2
              ? 6.4
              : 7.8;
        targetCtx.save();
        targetCtx.translate(x + w * 0.5, y + (h - 0.9) * 0.50);
        if (isCatFacing) {
          targetCtx.rotate(Math.PI);
        }
        targetCtx.font = `700 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
        targetCtx.fillStyle =
          press > 0.14
            ? pressedInk
            : key.accent === 'orange'
              ? '#ffffff'
              : '#2c2f36';
        targetCtx.textAlign = 'center';
        targetCtx.textBaseline = 'middle';
        targetCtx.fillText(legend, 0, 0);
        targetCtx.restore();
      }
    };

    const { uniformScale } = this.getViewportTransform();
    const cacheScale = Math.min(2.5, Math.max(1.5, Math.ceil(uniformScale * 2) / 2));
    const padMargin = 20;
    const cacheLogW = Math.ceil(botHalfW * 2 + padMargin * 2);
    const cacheLogH = Math.ceil(this.kbHeight + padMargin * 2);
    const nextKey = `${this.keyboardLayout}|${this.whiteKeyboard}|${this.keyboardOrientation}|${this.kbWidth}|${this.kbHeight}|${cacheScale}|${this.chromaKeyBg ? 1 : 0}`;

    if (!this.kbCacheCanvas || this.kbCacheKey !== nextKey) {
      if (!this.kbCacheCanvas) this.kbCacheCanvas = document.createElement('canvas');
      this.kbCacheCanvas.width = Math.round(cacheLogW * cacheScale);
      this.kbCacheCanvas.height = Math.round(cacheLogH * cacheScale);
      const cg = this.kbCacheCanvas.getContext('2d');
      if (cg) {
        cg.clearRect(0, 0, this.kbCacheCanvas.width, this.kbCacheCanvas.height);
        cg.save();
        cg.scale(cacheScale, cacheScale);
        cg.translate(cacheLogW * 0.5, cacheLogH * 0.5);

        cg.save();
        if (!this.chromaKeyBg) {
          cg.shadowColor = 'rgba(0, 0, 0, 0.34)';
          cg.shadowBlur = 11;
          cg.shadowOffsetY = 5;
        }
        cg.fillStyle = '#191a1e';
        this.trapezoidPath(cg, topHalfW, botHalfW, -halfH + 3.5, halfH + 5.5, 6.5);
        cg.fill();
        cg.restore();

        cg.fillStyle = mac ? finish.shell : '#24262c';
        cg.strokeStyle = '#363840';
        cg.lineWidth = 1.1;
        this.trapezoidPath(cg, topHalfW, botHalfW, -halfH, halfH, 6.5);
        cg.fill();
        cg.stroke();

        cg.fillStyle = mac ? finish.plate : '#d4d6d1';
        this.trapezoidPath(cg, topHalfW - 5, botHalfW - 5, -halfH + 4, halfH - 4, 3.5);
        cg.fill();

        for (const key of layout.keys) {
          drawSingleKey(cg, key, 0);
        }
        cg.restore();
        this.kbCacheKey = nextKey;
      }
    }

    if (this.kbCacheCanvas) {
      ctx.drawImage(this.kbCacheCanvas, -cacheLogW * 0.5, -cacheLogH * 0.5, cacheLogW, cacheLogH);
      for (const key of layout.keys) {
        const anim = this.keyAnims.get(key.id);
        const press = anim ? anim.pressAmount : 0;
        if (press > 0.01) {
          drawSingleKey(ctx, key, press);
        }
      }
    }

    if (this.privacyClose > 0.08) {
      ctx.save();
      ctx.globalAlpha = this.privacyClose;
      ctx.fillStyle = 'rgba(15, 20, 32, 0.74)';
      this.trapezoidPath(ctx, topHalfW - 2, botHalfW - 2, -halfH + 1.5, halfH - 1.5, 5.5);
      ctx.fill();
      ctx.strokeStyle = 'rgba(244, 114, 182, 0.45)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.font =
        '700 11.5px "Segoe UI", "PingFang SC", "Microsoft YaHei", "Yu Gothic UI", "Malgun Gothic", "Noto Sans", sans-serif';
      ctx.fillStyle = '#fbcfe8';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const dots = performance.now() - this.privacyTypingAt < 350 ? ' • • •' : '';
      const label = t('privacy.keys_hidden');
      ctx.fillText(label + dots, 0, 0, Math.max(80, topHalfW * 1.88));
      ctx.restore();
    }

    ctx.restore();
  }

  private drawKeyBubbles(ctx: CanvasRenderingContext2D): void {
    const now = performance.now();

    for (const b of this.bubbles) {
      const age = now - b.createdAt;
      const tNorm = Math.min(1, age / b.lifetime);

      let scale = 1;
      if (tNorm < 0.11) {
        const p = tNorm / 0.11;
        scale = 0.62 + Math.sin(p * Math.PI * 0.65) * 0.44;
      } else if (tNorm > 0.76) {
        scale = 1 - ((tNorm - 0.76) / 0.24) * 0.1;
      }
      const alpha = tNorm < 0.72 ? 1 : Math.max(0, 1 - (tNorm - 0.72) / 0.28);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(b.x, b.y);
      ctx.rotate(b.rot);
      ctx.scale(scale, scale);

      ctx.font = '700 12px "Segoe UI", system-ui, sans-serif';
      const textW = ctx.measureText(b.label).width;
      const boxW = b.isSpace ? 40 : Math.max(24, textW + 13);
      const boxH = 24;
      const bx = -boxW / 2;
      const by = -boxH / 2;

      if (!this.chromaKeyBg) {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.22)';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 2;
      }

      ctx.fillStyle = '#c8cac6';
      this.roundRect(ctx, bx, by + 2.2, boxW, boxH, 5.5);
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = 'rgba(38, 40, 46, 0.42)';
      ctx.lineWidth = 1.05;
      this.roundRect(ctx, bx, by, boxW, boxH - 1.3, 5.5);
      ctx.fill();
      ctx.stroke();

      if (b.isSpace) {
        ctx.strokeStyle = '#222429';
        ctx.lineWidth = 1.55;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(-9, -1);
        ctx.lineTo(-9, 2.0);
        ctx.lineTo(9, 2.0);
        ctx.lineTo(9, -1);
        ctx.stroke();
      } else {
        ctx.fillStyle = '#1e2025';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.label, 0, -0.5);
      }

      ctx.restore();
    }
  }

  private drawMouseBadges(ctx: CanvasRenderingContext2D): void {
    const now = performance.now();
    for (let i = 0; i < this.mouseBadges.length; i++) {
      const b = this.mouseBadges[i];
      const tNorm = Math.min(1, (now - b.createdAt) / b.lifetime);
      let scale = 1;
      if (tNorm < 0.14) {
        scale = 0.65 + Math.sin((tNorm / 0.14) * Math.PI * 0.65) * 0.42;
      } else if (tNorm > 0.72) {
        scale = 1 - ((tNorm - 0.72) / 0.28) * 0.12;
      }
      const alpha = tNorm < 0.68 ? 1 : Math.max(0, 1 - (tNorm - 0.68) / 0.32);
      const liftY = tNorm * 14 + (this.mouseBadges.length - 1 - i) * 18;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(b.x, b.y - liftY);
      ctx.scale(scale, scale);

      const boxW = 34;
      const boxH = 19;
      const bx = -boxW / 2;
      const by = -boxH / 2;

      if (!this.chromaKeyBg) {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.24)';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 1.5;
      }

      ctx.fillStyle = '#22242a';
      this.roundRect(ctx, bx, by + 1.6, boxW, boxH, 5);
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.fillStyle = b.color;
      ctx.strokeStyle = 'rgba(20, 22, 28, 0.45)';
      ctx.lineWidth = 1.0;
      this.roundRect(ctx, bx, by, boxW, boxH - 1.0, 5);
      ctx.fill();
      ctx.stroke();

      ctx.font = '800 9.5px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = isDarkColor(b.color) ? '#ffffff' : '#14161a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.label, 0, -0.3);

      ctx.restore();
    }
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  private trapezoidPath(
    ctx: CanvasRenderingContext2D,
    topHalfW: number,
    botHalfW: number,
    topY: number,
    botY: number,
    r: number,
  ): void {
    ctx.beginPath();
    ctx.moveTo(-topHalfW + r, topY);
    ctx.lineTo(topHalfW - r, topY);
    ctx.quadraticCurveTo(topHalfW, topY, topHalfW + 1, topY + r);
    ctx.lineTo(botHalfW, botY - r);
    ctx.quadraticCurveTo(botHalfW, botY, botHalfW - r, botY);
    ctx.lineTo(-botHalfW + r, botY);
    ctx.quadraticCurveTo(-botHalfW, botY, -botHalfW, botY - r);
    ctx.lineTo(-topHalfW - 1, topY + r);
    ctx.quadraticCurveTo(-topHalfW, topY, -topHalfW + r, topY);
    ctx.closePath();
  }
}
