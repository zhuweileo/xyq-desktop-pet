import {
  getGameCharacter,
  type GameCharacterExpression,
  type GameCharacterProfile,
} from './gameCharacters';

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export type CharacterEmotionKind =
  | 'none'
  | 'happy'
  | 'angry'
  | 'chin'
  | 'dizzy'
  | 'curious'
  | 'sleep';

export interface GameCharacterLayout {
  logicalW: number;
  charCenterX?: number;
  kbCenterX: number;
  kbCenterY: number;
  kbWidth: number;
  kbHeight: number;
  kbTiltRad: number;
  mouseBtnX: number;
  mouseBtnY: number;
  cursor: { x: number; y: number } | null;
  mouseNX: number;
  mouseLeft: boolean;
  mouseRight: boolean;
  mouseActiveAt: number;
  mouseClickAt: number;
  petEnergy: number;
  privacyMode: boolean;
  privacyTypingAt: number;
  is108: boolean;
  keyboardLayout?: '65' | '98' | '108' | 'macbook';
  peekAmount?: number;
  tabletActive?: boolean;
  tabletNibX?: number;
  tabletNibY?: number;
  tabletDrawing?: boolean;
  gamepadActive?: boolean;
  gamepadLeft?: { x: number; y: number } | null;
  gamepadRight?: { x: number; y: number } | null;
  gamepadBounce?: number;
  asleep?: boolean;
  emotion?: CharacterEmotionKind;
}

interface CharacterLayoutMetrics {
  charX: number;
  baseCharY: number;
  drawW: number;
  mouseShiftTyping: number;
  mouseShiftIdle: number;
  typingShiftAmp: number;
  maxMouseReach: number;
}

function resolveCharacterLayoutMetrics(layout: GameCharacterLayout): CharacterLayoutMetrics {
  const id = layout.keyboardLayout ?? (layout.is108 ? '108' : '65');
  if (id === '108') {
    return {
      charX: 268,
      baseCharY: 434,
      drawW: 282,
      mouseShiftTyping: -84,
      mouseShiftIdle: -118,
      typingShiftAmp: 20,
      maxMouseReach: 102,
    };
  }
  if (id === '98') {
    return {
      charX: 232,
      baseCharY: 434,
      drawW: 278,
      mouseShiftTyping: -62,
      mouseShiftIdle: -82,
      typingShiftAmp: 16,
      maxMouseReach: 96,
    };
  }
  return {
    charX: 192,
    baseCharY: 432,
    drawW: 276,
    mouseShiftTyping: -36,
    mouseShiftIdle: -36,
    typingShiftAmp: 12,
    maxMouseReach: 92,
  };
}

interface HandState {
  x: number;
  y: number;
  tx: number;
  ty: number;
  lastAt: number;
  squash: number;
  heldVks: Set<number>;
}

interface KeyRipple {
  x: number;
  y: number;
  r: number;
  life: number;
  color: string;
}

interface FloatingParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  text: string;
  kind?: 'default' | 'heart' | 'sleep';
  swayPhase?: number;
}

/**
 * Data-driven 2D game character renderer.
 * Renders transparent multi-expression character sprites on Layer 1 with procedural
 * character-themed sleeves, wristbands, chibi hands (keyboard / mouse / trackpad /
 * drawing tablet / gamepad / password privacy cover / edge-peek), cheek blush,
 * and comic emotion overlays.
 */
export class GameCharacterRenderer {
  private profile: GameCharacterProfile;
  private sprites: Record<GameCharacterExpression, HTMLImageElement> | null = null;
  private loadedId = '';

  private lastKeyAt = -10000;
  private keyTimes: number[] = [];
  private typingHeat = 0;
  private blushLevel = 0;
  private moodTier: 0 | 1 | 2 = 0;
  private moodChangedAt = -10000;
  private nextBlinkAt = performance.now() + 3400 + Math.random() * 2600;
  private blinkUntil = 0;

  private bodyShiftX = 0;
  private bodyShiftVel = 0;
  private bodyShiftTarget = 0;
  private bodyTilt = 0;
  private bodyTiltVel = 0;
  private bodyTiltTarget = 0;
  private bodyDiveY = 0;
  private bodyBob = 0;

  private leftHand: HandState = {
    x: 155,
    y: 312,
    tx: 155,
    ty: 312,
    lastAt: -10000,
    squash: 0,
    heldVks: new Set(),
  };
  private rightHand: HandState = {
    x: 235,
    y: 312,
    tx: 235,
    ty: 312,
    lastAt: -10000,
    squash: 0,
    heldVks: new Set(),
  };

  private ripples: KeyRipple[] = [];
  private particles: FloatingParticle[] = [];
  private nextSleepZAt = 0;

  constructor(profile?: GameCharacterProfile) {
    this.profile = profile ?? getGameCharacter(undefined);
  }

  public setCharacter(profile: GameCharacterProfile): void {
    if (profile.id === this.profile.id && this.loadedId === profile.id) {
      this.profile = profile;
      return;
    }
    this.profile = profile;
    this.releaseSprites();
    this.ensureSprites();
  }

  public getCharacter(): GameCharacterProfile {
    return this.profile;
  }

  private ensureSprites(): Record<GameCharacterExpression, HTMLImageElement> {
    if (!this.sprites || this.loadedId !== this.profile.id) {
      this.releaseSprites();
      const mk = (src: string) => {
        const img = new Image();
        img.decoding = 'async';
        img.src = src;
        return img;
      };
      this.sprites = {
        idle: mk(this.profile.sprites.idle),
        blink: mk(this.profile.sprites.blink),
        shy: mk(this.profile.sprites.shy),
        happy: mk(this.profile.sprites.happy),
        angry: mk(this.profile.sprites.angry),
        dizzy: mk(this.profile.sprites.dizzy),
        love: mk(this.profile.sprites.love),
      };
      this.loadedId = this.profile.id;
    }
    return this.sprites;
  }

  public releaseSprites(): void {
    if (this.sprites) {
      for (const img of Object.values(this.sprites)) {
        img.src = '';
      }
      this.sprites = null;
    }
    this.loadedId = '';
  }

  public onPrivacyModeChanged(active: boolean): void {
    if (active) {
      this.leftHand.heldVks.clear();
      this.rightHand.heldVks.clear();
      this.ripples.length = 0;
    }
  }

  public onPrivacyTyping(): void {
    this.bodyBob = Math.min(0.65, this.bodyBob + 0.42);
  }

  public resetLeftHandForMouse(): void {
    this.leftHand.lastAt = -10000;
  }

  public onMouseAction(_now: number = performance.now()): void {
    this.bodyBob = Math.min(0.9, this.bodyBob + 0.18);
  }

  public getHandBusyState(now: number): { leftHeld: number; rightHeld: number; rightBusy: boolean } {
    const leftHeld = this.leftHand.heldVks.size;
    const rightHeld = this.rightHand.heldVks.size;
    const rightBusy = rightHeld > 0 || now - this.rightHand.lastAt < 135;
    return { leftHeld, rightHeld, rightBusy };
  }

  public spawnBurst(x: number, y: number, count = 4): void {
    this.spawnParticles(x, y, count);
  }

  public spawnHeartBurst(x: number, y: number, count = 5): void {
    const hearts = ['❤️', '💖', '💕'] as const;
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 58,
        y: y + (Math.random() - 0.5) * 18,
        vx: (Math.random() - 0.5) * 0.45,
        vy: -0.85 - Math.random() * 0.65,
        life: 1,
        text: hearts[Math.floor(Math.random() * hearts.length)],
        kind: 'heart',
        swayPhase: Math.random() * Math.PI * 2,
      });
    }
  }

  public onKeyDown(
    vk: number,
    pt: { x: number; y: number },
    layout: GameCharacterLayout,
    repeat: boolean,
  ): void {
    if (layout.privacyMode || repeat) return;
    const now = performance.now();
    this.lastKeyAt = now;
    this.keyTimes.push(now);
    this.bodyBob = Math.min(1.1, this.bodyBob + 0.72);

    const metrics = resolveCharacterLayoutMetrics(layout);
    const charX = layout.gamepadActive ? layout.kbCenterX : (layout.charCenterX ?? metrics.charX);
    const normX = Math.max(-1, Math.min(1, (pt.x - layout.kbCenterX) / Math.max(1, layout.kbWidth * 0.46)));
    const mouseBusy =
      !layout.gamepadActive &&
      (layout.mouseLeft || layout.mouseRight || now - layout.mouseActiveAt < 900);
    const isLeftSide = pt.x < layout.kbCenterX - 2;

    if (layout.gamepadActive) {
      // During gamepad mode keep hands on the controller; still register subtle typing enthusiasm & ripples.
      this.ripples.push({ x: pt.x, y: pt.y, r: 5, life: 0.9, color: this.profile.accentColor });
      return;
    }

    if (mouseBusy) {
      const shiftBase = metrics.mouseShiftTyping;
      const curCharX = charX + shiftBase;
      const comfortX = Math.max(curCharX - 10, Math.min(curCharX + 94, pt.x));
      const comfortY = Math.min(layout.kbCenterY + 6, pt.y);
      this.rightHand.tx = comfortX;
      this.rightHand.ty = comfortY;
      this.rightHand.lastAt = now;
      this.rightHand.squash = 1;
      this.rightHand.heldVks.add(vk);
    } else {
      this.bodyTiltTarget = normX * 0.088;
      this.bodyShiftTarget = normX * metrics.typingShiftAmp;
      const comfortX =
        charX +
        this.bodyShiftTarget +
        Math.max(-80, Math.min(80, (pt.x - charX) * 0.8));
      const comfortY = Math.min(layout.kbCenterY + 10, pt.y);
      if (isLeftSide) {
        this.leftHand.tx = comfortX;
        this.leftHand.ty = comfortY;
        this.leftHand.lastAt = now;
        this.leftHand.squash = 1;
        this.leftHand.heldVks.add(vk);
      } else {
        this.rightHand.tx = comfortX;
        this.rightHand.ty = comfortY;
        this.rightHand.lastAt = now;
        this.rightHand.squash = 1;
        this.rightHand.heldVks.add(vk);
      }
    }

    this.ripples.push({ x: pt.x, y: pt.y, r: 4, life: 0.85, color: this.profile.accentColor });
  }

  public onKeyUp(vk: number): void {
    this.leftHand.heldVks.delete(vk);
    this.rightHand.heldVks.delete(vk);
  }

  private spawnParticles(x: number, y: number, count: number): void {
    const [pA, pB] = this.profile.particles;
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 44,
        y: y + (Math.random() - 0.5) * 16,
        vx: (Math.random() - 0.5) * 0.9,
        vy: -1.0 - Math.random() * 1.1,
        life: 1,
        text: Math.random() > 0.35 ? pA : pB,
      });
    }
  }

  public getBodyCenterX(layout: GameCharacterLayout): number {
    const metrics = resolveCharacterLayoutMetrics(layout);
    const base = layout.gamepadActive ? layout.kbCenterX : metrics.charX;
    return base + this.bodyShiftX;
  }

  public update(dt: number, now: number, layout: GameCharacterLayout): void {
    this.bodyBob *= Math.exp(-12 * dt);

    const emotion = layout.emotion ?? 'none';
    const isLove = !layout.privacyMode && emotion === 'chin';
    const isHappy =
      !layout.privacyMode &&
      !isLove &&
      (layout.petEnergy > 0.25 || emotion === 'happy');
    const isExpressivePose =
      isHappy || isLove || (!layout.privacyMode && (emotion === 'angry' || emotion === 'dizzy'));
    const isTyping =
      !layout.privacyMode &&
      (now - this.lastKeyAt < 550 ||
        this.leftHand.heldVks.size > 0 ||
        this.rightHand.heldVks.size > 0);
    const mouseMode =
      !layout.privacyMode &&
      !layout.gamepadActive &&
      !isExpressivePose &&
      (layout.mouseLeft || layout.mouseRight || now - layout.mouseActiveAt < 900);

    // 1) Calm 2.8s typing-speed window + hysteresis-locked blush mood
    while (this.keyTimes.length && now - this.keyTimes[0] > 2800) {
      this.keyTimes.shift();
    }
    const typingCPS = this.keyTimes.length / 2.8;
    const heatTarget = layout.privacyMode
      ? 0
      : Math.min(1, Math.max(0, (typingCPS - 2.4) / 5.4));
    if (heatTarget > this.typingHeat) {
      this.typingHeat += (heatTarget - this.typingHeat) * (1 - Math.exp(-2.2 * dt));
    } else {
      this.typingHeat += (heatTarget - this.typingHeat) * (1 - Math.exp(-0.65 * dt));
    }

    const dwell = now - this.moodChangedAt;
    if (this.moodTier === 0) {
      if (this.typingHeat >= 0.40 && dwell >= 1400) {
        this.moodTier = 1;
        this.moodChangedAt = now;
      }
    } else if (this.moodTier === 1) {
      if (this.typingHeat >= 0.78 && dwell >= 1800) {
        this.moodTier = 2;
        this.moodChangedAt = now;
      } else if (this.typingHeat < 0.22 && dwell >= 2200) {
        this.moodTier = 0;
        this.moodChangedAt = now;
      }
    } else if (this.moodTier === 2) {
      if (this.typingHeat < 0.55 && dwell >= 2200) {
        this.moodTier = 1;
        this.moodChangedAt = now;
      }
    }

    const targetBlush = Math.max(
      this.typingHeat * 0.78,
      isHappy ? 0.36 : 0,
      layout.privacyMode ? 0.42 : 0,
      this.moodTier === 1 ? 0.42 : this.moodTier === 2 ? 0.65 : 0,
    );
    this.blushLevel += (targetBlush - this.blushLevel) * (1 - Math.exp(-3.2 * dt));

    // Natural calm blinking every 3.8 - 6.8s
    if (now >= this.nextBlinkAt) {
      this.blinkUntil = now + 135;
      this.nextBlinkAt = now + 3800 + Math.random() * 3000;
    }

    const metrics = resolveCharacterLayoutMetrics(layout);
    const charX = layout.gamepadActive ? layout.kbCenterX : (layout.charCenterX ?? metrics.charX);
    if (isLove && Math.random() < 0.085) {
      this.spawnHeartBurst(charX + this.bodyShiftX, 128, 1);
    } else if (isHappy && Math.random() < 0.055) {
      this.spawnParticles(charX + this.bodyShiftX, 118, 1);
    } else if (!layout.privacyMode && this.moodTier === 2 && Math.random() < 0.022) {
      this.spawnParticles(charX + this.bodyShiftX, 122, 1);
    }

    if ((layout.asleep || emotion === 'sleep') && !layout.privacyMode && now >= this.nextSleepZAt) {
      this.nextSleepZAt = now + 1300;
      this.particles.push({
        x: charX + this.bodyShiftX + 46,
        y: 122,
        vx: 0.28,
        vy: -0.58,
        life: 1.0,
        text: 'Z',
        kind: 'sleep',
      });
    }

    const peekAmt = Math.max(0, Math.min(1, layout.peekAmount ?? 0));
    const isPeeking = peekAmt > 0.08;

    // 2) Body spring physics
    if (isPeeking) {
      this.bodyShiftTarget = 0;
      this.bodyTiltTarget = Math.sin(now * 0.0026) * 0.025;
      this.bodyDiveY *= Math.exp(-10 * dt);
    } else if (layout.privacyMode) {
      this.bodyShiftTarget = 0;
      this.bodyTiltTarget =
        Math.sin(now * 0.0042) * 0.032 +
        (now - layout.privacyTypingAt < 240 ? Math.sin(now * 0.04) * 0.024 : 0);
      this.bodyDiveY *= Math.exp(-9 * dt);
    } else if (emotion === 'angry') {
      this.bodyShiftTarget = Math.sin(now * 0.044) * 5.0;
      this.bodyTiltTarget = Math.sin(now * 0.038) * 0.06;
      this.bodyDiveY *= Math.exp(-10 * dt);
    } else if (emotion === 'dizzy') {
      this.bodyShiftTarget = Math.sin(now * 0.011) * 9.5;
      this.bodyTiltTarget = Math.sin(now * 0.009) * 0.105;
      this.bodyDiveY *= Math.exp(-10 * dt);
    } else if (isLove) {
      this.bodyShiftTarget = Math.sin(now * 0.0046) * 3.0;
      this.bodyTiltTarget = Math.sin(now * 0.0054) * 0.058;
      this.bodyDiveY *= Math.exp(-10 * dt);
    } else if (isHappy) {
      this.bodyShiftTarget = 0;
      this.bodyTiltTarget = Math.sin(now * 0.012) * 0.032;
      this.bodyDiveY *= Math.exp(-10 * dt);
    } else if (emotion === 'curious') {
      this.bodyShiftTarget = 0;
      this.bodyTiltTarget = 0.095;
      this.bodyDiveY *= Math.exp(-10 * dt);
    } else if (layout.gamepadActive) {
      this.bodyShiftTarget = 0;
      const gpSq = layout.gamepadBounce ?? 0;
      this.bodyTiltTarget = Math.sin(now * 0.0055) * 0.035;
      this.bodyDiveY += (gpSq * 4.5 - this.bodyDiveY) * (1 - Math.exp(-14 * dt));
    } else if (mouseMode) {
      const baseShift = metrics.mouseShiftIdle;
      this.bodyShiftTarget = baseShift + (layout.mouseNX - 0.5) * 12;
      this.bodyTiltTarget = -0.09;
      this.bodyDiveY += (7 - this.bodyDiveY) * (1 - Math.exp(-10 * dt));
    } else if (!isTyping) {
      this.bodyShiftTarget = 0;
      this.bodyTiltTarget = 0;
      this.bodyDiveY *= Math.exp(-9 * dt);
    } else {
      this.bodyDiveY *= Math.exp(-9 * dt);
    }

    const shiftAcc = (this.bodyShiftTarget - this.bodyShiftX) * 160 - this.bodyShiftVel * 18;
    this.bodyShiftVel += shiftAcc * dt;
    this.bodyShiftX += this.bodyShiftVel * dt;

    const tiltAcc = (this.bodyTiltTarget - this.bodyTilt) * 180 - this.bodyTiltVel * 17;
    this.bodyTiltVel += tiltAcc * dt;
    this.bodyTilt += this.bodyTiltVel * dt;

    // 3) Ripples & particles
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const rp = this.ripples[i];
      rp.r += 48 * dt;
      rp.life -= 2.8 * dt;
      if (rp.life <= 0) this.ripples.splice(i, 1);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * (dt * 60);
      if (p.kind === 'heart') {
        p.x += Math.sin(now * 0.006 + (p.swayPhase ?? 0)) * 0.32 * (dt * 60);
      }
      p.y += p.vy * (dt * 60);
      const decay = p.kind === 'sleep' || p.text === 'Z' ? 0.011 : p.kind === 'heart' ? 0.016 : 0.022;
      p.life -= decay * (dt * 60);
      if (p.life <= 0) this.particles.splice(i, 1);
    }
  }

  private computeGeom(now: number, layout: GameCharacterLayout) {
    const metrics = resolveCharacterLayoutMetrics(layout);
    const charX = layout.gamepadActive ? layout.kbCenterX : (layout.charCenterX ?? metrics.charX);
    const breathAmp = layout.asleep ? 2.6 : 1.9;
    const breath = Math.sin(now * 0.0032) * breathAmp + this.bodyBob * 3.4 + this.bodyDiveY;
    const charCenterX = charX + this.bodyShiftX;
    const charBaseY = metrics.baseCharY + breath;
    const drawW = metrics.drawW;
    const drawH = drawW * this.profile.aspectRatio;
    const pivotOff = 128;
    const pivotY = charBaseY - pivotOff;

    const spritePointToWorld = (normX: number, normY: number) => {
      const lx = (normX - 0.5) * drawW;
      const ly = normY * drawH - drawH + pivotOff;
      const c = Math.cos(this.bodyTilt);
      const s = Math.sin(this.bodyTilt);
      return {
        x: charCenterX + lx * c - ly * s,
        y: pivotY + lx * s + ly * c,
      };
    };

    return {
      charCenterX,
      charBaseY,
      drawW,
      drawH,
      pivotOff,
      pivotY,
      spritePointToWorld,
    };
  }

  /** Layer 1 (drawn BEFORE keyboard/mouse/gamepad): character sprite + subtle cheek blush. */
  public renderBody(
    ctx: CanvasRenderingContext2D,
    now: number,
    layout: GameCharacterLayout,
    peekAmount = 0,
  ): void {
    const g = this.computeGeom(now, layout);
    const emotion = layout.emotion ?? 'none';
    const isLove = !layout.privacyMode && emotion === 'chin';
    const isHappy =
      !layout.privacyMode &&
      !isLove &&
      (layout.petEnergy > 0.25 || emotion === 'happy');
    const isBlinking = now < this.blinkUntil;
    const peekP = Math.max(0, Math.min(1, peekAmount));

    let exprKey: GameCharacterExpression = 'idle';
    if (layout.privacyMode || layout.asleep || emotion === 'sleep') {
      exprKey = 'blink';
    } else if (emotion === 'angry') {
      exprKey = 'angry';
    } else if (emotion === 'dizzy') {
      exprKey = 'dizzy';
    } else if (emotion === 'chin') {
      exprKey = 'love';
    } else if (isHappy || this.moodTier === 2) {
      exprKey = 'happy';
    } else if (this.moodTier === 1) {
      exprKey = 'shy';
    } else if (isBlinking) {
      exprKey = 'blink';
    }

    const sprites = this.ensureSprites();
    const img = sprites[exprKey] || sprites.idle;
    if (img && img.complete && img.naturalWidth > 0) {
      ctx.save();
      if (peekP < 0.05) {
        const clipBottom = layout.gamepadActive
          ? layout.kbCenterY - 26
          : layout.kbCenterY - layout.kbHeight * 0.36;
        ctx.beginPath();
        ctx.rect(0, 0, layout.logicalW, clipBottom);
        ctx.clip();
      }
      ctx.translate(g.charCenterX, g.pivotY);
      ctx.rotate(this.bodyTilt);
      ctx.scale(1 + this.bodyBob * 0.018, 1 - this.bodyBob * 0.014);
      ctx.drawImage(img, -g.drawW * 0.5, -g.drawH + g.pivotOff, g.drawW, g.drawH);

      // Subtle dynamic cheek blush only when typing fast / flustered (skip sprites with calibrated blush baked in)
      if (
        this.blushLevel > 0.14 &&
        exprKey !== 'shy' &&
        exprKey !== 'love' &&
        exprKey !== 'angry' &&
        exprKey !== 'dizzy'
      ) {
        const { cheekLeft, cheekRight } = this.profile.anchors;
        const cheeks = [
          {
            x: (cheekLeft.u - 0.5) * g.drawW,
            y: cheekLeft.v * g.drawH - g.drawH + g.pivotOff,
          },
          {
            x: (cheekRight.u - 0.5) * g.drawW,
            y: cheekRight.v * g.drawH - g.drawH + g.pivotOff,
          },
        ];
        for (const ch of cheeks) {
          const rX = 11 + this.blushLevel * 4;
          const rY = 5.8 + this.blushLevel * 2;
          const grad = ctx.createRadialGradient(ch.x, ch.y, 1, ch.x, ch.y, rX);
          grad.addColorStop(0, `rgba(255, 108, 128, ${(this.blushLevel * 0.34).toFixed(3)})`);
          grad.addColorStop(0.6, `rgba(255, 130, 148, ${(this.blushLevel * 0.14).toFixed(3)})`);
          grad.addColorStop(1, 'rgba(255, 130, 148, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.ellipse(ch.x, ch.y, rX, rY, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  /** Layer 3 (drawn AFTER desk peripherals): key ripples, character arms/hands, particles, emotion icons. */
  public renderForeground(
    ctx: CanvasRenderingContext2D,
    dt: number,
    now: number,
    layout: GameCharacterLayout,
  ): void {
    const g = this.computeGeom(now, layout);
    const { shoulderLeft, shoulderRight, eyeLeft, eyeRight } = this.profile.anchors;
    const shL = g.spritePointToWorld(shoulderLeft.u, shoulderLeft.v);
    const shR = g.spritePointToWorld(shoulderRight.u, shoulderRight.v);

    const emotion = layout.emotion ?? 'none';
    const isLove = !layout.privacyMode && emotion === 'chin';
    const isHappy =
      !layout.privacyMode &&
      !isLove &&
      (layout.petEnergy > 0.25 || emotion === 'happy');
    const isExpressivePose =
      isHappy || isLove || (!layout.privacyMode && (emotion === 'angry' || emotion === 'dizzy'));
    const mouseMode =
      !layout.privacyMode &&
      !layout.gamepadActive &&
      !isExpressivePose &&
      (layout.mouseLeft || layout.mouseRight || now - layout.mouseActiveAt < 900);

    // 1) Key impact ripples
    for (const rp of this.ripples) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, rp.life * 0.7);
      ctx.strokeStyle = rp.color;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.ellipse(rp.x, rp.y, rp.r, rp.r * 0.56, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 2) Chibi arms & hands
    const leftTyping =
      !layout.privacyMode &&
      !layout.gamepadActive &&
      !mouseMode &&
      (now - this.leftHand.lastAt < 380 || this.leftHand.heldVks.size > 0);
    const rightTyping =
      !layout.privacyMode &&
      !layout.gamepadActive &&
      (now - this.rightHand.lastAt < 380 || this.rightHand.heldVks.size > 0);

    let lTargetX: number;
    let lTargetY: number;
    let rTargetX: number;
    let rTargetY: number;
    let holdingStylus = false;

    if (layout.privacyMode) {
      const eyeL = g.spritePointToWorld(eyeLeft.u, eyeLeft.v);
      const eyeR = g.spritePointToWorld(eyeRight.u, eyeRight.v);
      const shyBob = Math.sin(now * 0.008) * 1.4;
      lTargetX = eyeL.x;
      lTargetY = eyeL.y + shyBob;
      rTargetX = eyeR.x;
      rTargetY = eyeR.y - shyBob;
    } else if (layout.gamepadActive && layout.gamepadLeft && layout.gamepadRight) {
      lTargetX = layout.gamepadLeft.x;
      lTargetY = layout.gamepadLeft.y;
      rTargetX = layout.gamepadRight.x;
      rTargetY = layout.gamepadRight.y;
    } else if (isLove) {
      const sway = Math.sin(now * 0.009) * 2.8;
      lTargetX = shL.x + 11;
      lTargetY = shL.y - 10 + sway;
      rTargetX = shR.x - 11;
      rTargetY = shR.y - 10 - sway;
    } else if (isHappy) {
      const cheer = Math.sin(now * 0.016) * 5.8;
      lTargetX = shL.x - 18;
      lTargetY = shL.y + 2 + cheer;
      rTargetX = shR.x + 18;
      rTargetY = shR.y + 2 - cheer;
    } else if (!layout.privacyMode && emotion === 'angry') {
      const poundL = Math.max(0, Math.sin(now * 0.030)) * 18;
      const poundR = Math.max(0, -Math.sin(now * 0.030)) * 18;
      lTargetX = shL.x - 14;
      lTargetY = shL.y + 26 - poundL;
      rTargetX = shR.x + 14;
      rTargetY = shR.y + 26 - poundR;
    } else if (!layout.privacyMode && emotion === 'dizzy') {
      lTargetX = shL.x - 20 + Math.cos(now * 0.009) * 8;
      lTargetY = shL.y + 12 + Math.sin(now * 0.009) * 7;
      rTargetX = shR.x + 20 - Math.cos(now * 0.009) * 8;
      rTargetY = shR.y + 12 - Math.sin(now * 0.009) * 7;
    } else {
      if (mouseMode) {
        if (layout.tabletActive && layout.tabletNibX !== undefined && layout.tabletNibY !== undefined) {
          lTargetX = layout.tabletNibX + 8.5;
          lTargetY = layout.tabletNibY - 12.5 + (layout.mouseLeft ? 3.2 : 0);
          holdingStylus = true;
        } else {
          const pressOff = layout.mouseLeft || layout.mouseRight ? 2.5 : 0;
          lTargetX = layout.mouseBtnX;
          lTargetY = layout.mouseBtnY + pressOff;
        }
      } else if (leftTyping) {
        lTargetX = this.leftHand.tx;
        lTargetY = this.leftHand.ty;
      } else {
        lTargetX = shL.x - 15;
        lTargetY = shL.y + 34;
      }
      if (rightTyping) {
        rTargetX = this.rightHand.tx;
        rTargetY = this.rightHand.ty;
      } else {
        rTargetX = shR.x + 15;
        rTargetY = shR.y + 34;
      }
    }

    const hLerp = 1 - Math.exp(-26 * dt);
    this.leftHand.x += (lTargetX - this.leftHand.x) * hLerp;
    this.leftHand.y += (lTargetY - this.leftHand.y) * hLerp;
    this.rightHand.x += (rTargetX - this.rightHand.x) * hLerp;
    this.rightHand.y += (rTargetY - this.rightHand.y) * hLerp;
    this.leftHand.squash *= Math.exp(-14 * dt);
    this.rightHand.squash *= Math.exp(-14 * dt);

    const maxMouseReach = resolveCharacterLayoutMetrics(layout).maxMouseReach;
    this.drawCharacterArm(
      ctx,
      shL.x,
      shL.y,
      this.leftHand.x,
      this.leftHand.y,
      'left',
      this.leftHand.squash,
      mouseMode ? maxMouseReach : layout.gamepadActive ? 96 : 74,
      holdingStylus,
    );
    this.drawCharacterArm(
      ctx,
      shR.x,
      shR.y,
      this.rightHand.x,
      this.rightHand.y,
      'right',
      this.rightHand.squash,
      mouseMode ? 86 : layout.gamepadActive ? 96 : 74,
      false,
    );

    // 3) Floating particles & emotion symbols
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.font = p.text === 'Z' ? 'bold 13px sans-serif' : '14px sans-serif';
      if (p.text === 'Z') {
        ctx.fillStyle = '#a5b4fc';
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.lineWidth = 2.4;
        ctx.strokeText(p.text, p.x, p.y);
      }
      ctx.fillText(p.text, p.x, p.y);
      ctx.restore();
    }

    if (!layout.privacyMode && emotion !== 'none') {
      const headTop = g.spritePointToWorld(0.66, 0.14);
      const headLeftTop = g.spritePointToWorld(0.32, 0.18);
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (emotion === 'angry') {
        const pulse = 1 + Math.sin(now * 0.028) * 0.14;
        ctx.translate(headTop.x + 8, headTop.y + 6);
        ctx.scale(pulse, pulse);
        ctx.font = '18px sans-serif';
        ctx.fillText('💢', 0, 0);
      } else if (emotion === 'dizzy') {
        const baseAng = now * 0.0065;
        const orbitIcons = ['💫', '⭐', '✨'] as const;
        for (let i = 0; i < orbitIcons.length; i++) {
          const a = baseAng + (i * Math.PI * 2) / orbitIcons.length;
          const ox = g.charCenterX + Math.cos(a) * 30;
          const oy = headTop.y - 4 + Math.sin(a) * 7;
          const depthScale = 0.78 + 0.28 * Math.sin(a);
          ctx.save();
          ctx.translate(ox, oy);
          ctx.scale(depthScale, depthScale);
          ctx.font = '15px sans-serif';
          ctx.fillText(orbitIcons[i], 0, 0);
          ctx.restore();
        }
      } else if (emotion === 'chin') {
        const bobL = Math.sin(now * 0.007) * 3.5;
        const bobR = Math.cos(now * 0.007) * 3.5;
        const pulseL = 0.94 + Math.sin(now * 0.011) * 0.10;
        const pulseR = 0.94 + Math.cos(now * 0.011) * 0.10;
        ctx.save();
        ctx.translate(headLeftTop.x - 4, headLeftTop.y + bobL);
        ctx.scale(pulseL, pulseL);
        ctx.font = '16px sans-serif';
        ctx.fillText('💖', 0, 0);
        ctx.restore();
        ctx.save();
        ctx.translate(headTop.x + 10, headTop.y + 8 + bobR);
        ctx.scale(pulseR, pulseR);
        ctx.font = '17px sans-serif';
        ctx.fillText('💖', 0, 0);
        ctx.restore();
      } else if (emotion === 'curious') {
        ctx.font = 'bold 17px sans-serif';
        ctx.fillStyle = '#fde047';
        ctx.strokeStyle = '#3d1b18';
        ctx.lineWidth = 3;
        ctx.strokeText('?', headTop.x + 8, headTop.y + 4);
        ctx.fillText('?', headTop.x + 8, headTop.y + 4);
      }
      ctx.restore();
    }
  }

  private drawCharacterArm(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    targetX: number,
    targetY: number,
    side: 'left' | 'right',
    squash: number,
    maxLen: number,
    holdingStylus: boolean,
  ): void {
    const st = this.profile.armStyle;
    const dx = targetX - sx;
    const dy = targetY - sy;
    const rawLen = Math.max(1, Math.hypot(dx, dy));
    const len = Math.min(rawLen, maxLen);
    const ux = dx / rawLen;
    const uy = dy / rawLen;
    const px = sx + ux * len;
    const py = sy + uy * len;
    const nx = -uy;
    const ny = ux;
    const ang = Math.atan2(dy, dx);
    const sgn = side === 'left' ? -1 : 1;

    // 1) Short colored sleeve segment near shoulder
    const sleeveLen = Math.min(len * 0.42, 24);
    const slx = sx + ux * sleeveLen;
    const sly = sy + uy * sleeveLen;
    const midX = (sx + px) * 0.5 + nx * (sgn * 2.2);
    const midY = (sy + py) * 0.5 + ny * (sgn * 2.2);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Warm forearm from shoulder to wrist
    const wristDist = Math.max(10, len - 7);
    const wx = sx + ux * wristDist;
    const wy = sy + uy * wristDist;
    const rSh = 8.4;
    const rWrist = 7.2;

    ctx.fillStyle = st.forearmColor;
    ctx.strokeStyle = st.outlineColor;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(sx + nx * rSh, sy + ny * rSh);
    ctx.quadraticCurveTo(midX + nx * 8.2, midY + ny * 8.2, wx + nx * rWrist, wy + ny * rWrist);
    ctx.lineTo(wx - nx * rWrist, wy - ny * rWrist);
    ctx.quadraticCurveTo(midX - nx * 8.2, midY - ny * 8.2, sx - nx * rSh, sy - ny * rSh);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Short character-side sleeve cap (matches asymmetric tunic: off-white left / blue right)
    const sleeveGrad = ctx.createLinearGradient(sx, sy, slx, sly);
    sleeveGrad.addColorStop(0, side === 'left' ? st.leftSleeveTop : st.rightSleeveTop);
    sleeveGrad.addColorStop(1, side === 'left' ? st.leftSleeveBot : st.rightSleeveBot);
    const rSl = 9.4;
    ctx.fillStyle = sleeveGrad;
    ctx.beginPath();
    ctx.moveTo(sx + nx * rSh, sy + ny * rSh);
    ctx.lineTo(slx + nx * rSl, sly + ny * rSl);
    ctx.lineTo(slx - nx * rSl, sly - ny * rSl);
    ctx.lineTo(sx - nx * rSh, sy - ny * rSh);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Crimson wuxia wrapped wristguard near the hand
    const bandDist = Math.max(8, wristDist - 3.5);
    ctx.save();
    ctx.translate(sx + ux * bandDist, sy + uy * bandDist);
    ctx.rotate(ang + Math.PI / 2);
    ctx.fillStyle = st.wristbandColor;
    ctx.strokeStyle = st.outlineColor;
    ctx.lineWidth = 1.8;
    drawRoundRect(ctx, -8.0, -5.2, 16.0, 10.4, 3.2);
    ctx.fill();
    ctx.stroke();
    // Diagonal wrap cord lines & gold accent
    ctx.strokeStyle = st.wristbandAccent;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-5.5, -2.5);
    ctx.lineTo(5.5, 2.5);
    ctx.moveTo(-5.5, 2.2);
    ctx.lineTo(5.5, -2.2);
    ctx.stroke();
    ctx.restore();

    // Stylus pen when drawing on tablet
    if (holdingStylus) {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(0.45);
      ctx.fillStyle = '#1f2937';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.3;
      drawRoundRect(ctx, -2.1, -24, 4.2, 34, 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = this.profile.accentColor;
      ctx.fillRect(-1.5, -14, 3, 4);
      ctx.fillStyle = '#e5e7eb';
      ctx.beginPath();
      ctx.moveTo(-1.8, 10);
      ctx.lineTo(1.8, 10);
      ctx.lineTo(0, 15.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Plump chibi hand
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(ang);
    ctx.fillStyle = st.handColor;
    ctx.strokeStyle = st.outlineColor;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.ellipse(0, 0, 8.2 * (1 + squash * 0.14), 7.9 * (1 - squash * 0.10), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = st.handShadowColor;
    ctx.beginPath();
    ctx.ellipse(1.6, 2.4, 4.4, 2.0, 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.beginPath();
    ctx.arc(-2.1, -2.1, 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  /**
   * Layer 4: Draws two character hands with crimson wrist wraps gripping the left/right screen edge
   * above and below the peeking head (`midY ± 72`).
   */
  public renderEdgePeekHands(
    ctx: CanvasRenderingContext2D,
    edgeX: number,
    midY: number,
    isLeft: boolean,
    peekP: number,
    now: number,
  ): void {
    const alpha = Math.max(0, Math.min(1, (peekP - 0.22) / 0.38));
    if (alpha <= 0.001) return;

    const st = this.profile.armStyle;
    const dir = isLeft ? 1 : -1;
    const slide = (1 - Math.min(1, peekP)) * 24;

    ctx.save();
    ctx.globalAlpha *= alpha;

    for (const side of [-1, 1] as const) {
      const bob = Math.sin(now * 0.0032 + (side < 0 ? 0 : Math.PI)) * 1.4;
      const py = midY + side * 72 + bob;
      const anchorX = edgeX - dir * slide;

      ctx.save();
      ctx.translate(anchorX, py);
      ctx.scale(dir, 1);

      ctx.fillStyle = 'rgba(24, 18, 22, 0.15)';
      ctx.beginPath();
      ctx.ellipse(12.8, 2.2, 10.2, 8.0, 0, 0, Math.PI * 2);
      ctx.fill();

      // Short sleeve stub emerging from border
      const sleeveGrad = ctx.createLinearGradient(-18, 0, 2, 0);
      sleeveGrad.addColorStop(0, side < 0 ? st.leftSleeveTop : st.rightSleeveTop);
      sleeveGrad.addColorStop(1, side < 0 ? st.leftSleeveBot : st.rightSleeveBot);
      ctx.fillStyle = sleeveGrad;
      ctx.strokeStyle = st.outlineColor;
      ctx.lineWidth = 2.0;
      drawRoundRect(ctx, -18, -8.5, 20, 17, 4);
      ctx.fill();
      ctx.stroke();

      // Crimson wrapped wristguard right at edge
      ctx.fillStyle = st.wristbandColor;
      ctx.strokeStyle = st.outlineColor;
      ctx.lineWidth = 1.8;
      drawRoundRect(ctx, -1.5, -7.8, 9.0, 15.6, 3);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = st.wristbandAccent;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0.5, -4.5);
      ctx.lineTo(5.5, 4.5);
      ctx.moveTo(0.5, 4.5);
      ctx.lineTo(5.5, -4.5);
      ctx.stroke();

      // Chibi hand gripping inward
      ctx.fillStyle = st.handColor;
      ctx.strokeStyle = st.outlineColor;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.ellipse(14.0, 0, 8.2, 7.8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = st.handShadowColor;
      ctx.beginPath();
      ctx.ellipse(14.8, 2.8, 5.0, 2.2, 0.12, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.beginPath();
      ctx.arc(12.0, -2.2, 2.1, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    ctx.restore();
  }
}
