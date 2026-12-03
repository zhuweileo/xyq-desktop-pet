export type TypingSoundSlot =
  | 'k0'
  | 'k1'
  | 'k2'
  | 'k3'
  | 'k4'
  | 'k5'
  | 'k6'
  | 'k7'
  | 'up0'
  | 'up1'
  | 'up2'
  | 'up3'
  | 'space0'
  | 'space1'
  | 'space_up'
  | 'enter'
  | 'enter_up'
  | 'backspace'
  | 'mouse_down0'
  | 'mouse_up0'
  | 'mouse_down1';

const KEY_DOWN_SLOTS: readonly TypingSoundSlot[] = ['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7'];
const KEY_UP_SLOTS: readonly TypingSoundSlot[] = ['up0', 'up1', 'up2', 'up3'];
const ALL_TYPING_SLOTS: readonly TypingSoundSlot[] = [
  'k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7',
  'up0', 'up1', 'up2', 'up3',
  'space0', 'space1', 'space_up',
  'enter', 'enter_up', 'backspace',
  'mouse_down0', 'mouse_up0', 'mouse_down1',
];
const TYPING_SOUND_URLS = import.meta.glob<string>('./assets/audio/typing/*.mp3', {
  eager: true,
  import: 'default',
  query: '?url',
});

function getTypingSoundUrl(slot: TypingSoundSlot): string | undefined {
  return TYPING_SOUND_URLS[`./assets/audio/typing/${slot}.mp3`];
}

class CharacterAudio {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private typingSoundEnabled = false;
  private masterVolume = 1.0;
  private muted = false;
  private outputGain: GainNode | null = null;
  private deviceWatcherAttached = false;
  private visibilityWatcherAttached = false;
  private pendingRebuildOnActivity = false;
  private lastHealthRealMs = 0;
  private lastHealthCtxTime = 0;
  private suspendedSinceMs = 0;
  private lastForcedRebuildMs = 0;
  private rebuildTimer: number | null = null;
  private idleCloseTimer: number | null = null;
  private typingBuffers: Map<TypingSoundSlot, AudioBuffer> | null = null;
  private typingDecodePromise: Promise<void> | null = null;
  private typingDecodeFailedCtx: AudioContext | null = null;
  private typingDecodeRetryAfterMs = 0;
  private keyDownIndex = 0;
  private keyUpIndex = 0;
  private spaceIndex = 0;

  private getEffectiveVolume(): number {
    return this.muted ? 0 : this.masterVolume;
  }

  private isEffectivelyMuted(): boolean {
    return this.muted || this.masterVolume <= 0.001;
  }

  private syncOutputGain(): void {
    const out = this.outputGain;
    const ctx = this.ctx;
    if (!out || !ctx || (ctx.state as string) === 'closed') return;
    const target = this.getEffectiveVolume();
    try {
      const now = ctx.currentTime;
      if (Number.isFinite(now)) {
        out.gain.setTargetAtTime(target, now, 0.015);
      } else {
        out.gain.value = target;
      }
    } catch {
      try {
        out.gain.value = target;
      } catch {
        // ignore
      }
    }
  }

  private getMasterOutput(ctx: AudioContext): AudioNode {
    if (!this.outputGain) {
      const g = ctx.createGain();
      g.gain.value = this.getEffectiveVolume();
      g.connect(ctx.destination);
      this.outputGain = g;
    }
    return this.outputGain;
  }

  public setMasterVolume(volume: number): void {
    const normalized =
      typeof volume === 'number' && Number.isFinite(volume)
        ? Math.max(0, Math.min(1, volume >= 10 && volume <= 100 ? volume / 100 : volume))
        : 1.0;
    this.masterVolume = normalized;
    this.syncOutputGain();
    if (this.isEffectivelyMuted()) {
      this.teardownIfAllSilent();
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    this.syncOutputGain();
    if (this.isEffectivelyMuted()) {
      this.teardownIfAllSilent();
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.teardownIfAllSilent();
    }
  }

  public setTypingSoundEnabled(enabled: boolean): void {
    const next = Boolean(enabled);
    if (this.typingSoundEnabled === next) return;
    this.typingSoundEnabled = next;
    if (!next) {
      this.typingBuffers = null;
      this.typingDecodePromise = null;
      this.typingDecodeFailedCtx = null;
      this.teardownIfAllSilent();
    }
  }

  private attachDeviceWatcher(): void {
    if (!this.deviceWatcherAttached) {
      try {
        const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
        if (media && typeof media.addEventListener === 'function') {
          media.addEventListener('devicechange', () => this.scheduleRebuild());
          this.deviceWatcherAttached = true;
        }
      } catch {
        // Restricted WebView environments may deny navigator.mediaDevices access
      }
    }
    if (!this.visibilityWatcherAttached && typeof document !== 'undefined') {
      this.visibilityWatcherAttached = true;
      const onWake = () => {
        if (document.hidden) return;
        this.typingDecodeFailedCtx = null;
        this.typingDecodeRetryAfterMs = 0;
        if (this.pendingRebuildOnActivity) {
          this.scheduleRebuild();
        } else if (this.ctx) {
          this.checkContextHealth(this.ctx);
        }
      };
      document.addEventListener('visibilitychange', onWake);
      if (typeof window !== 'undefined') {
        window.addEventListener('focus', onWake);
      }
    }
  }

  public onSystemResume(): void {
    if (this.isEffectivelyMuted() || (!this.enabled && !this.typingSoundEnabled)) return;
    this.typingDecodeFailedCtx = null;
    this.typingDecodeRetryAfterMs = 0;
    if (this.ctx) {
      this.scheduleRebuild();
    }
  }

  private scheduleRebuild(): void {
    if (typeof window === 'undefined') return;
    if (typeof document !== 'undefined' && document.hidden) {
      this.pendingRebuildOnActivity = true;
      return;
    }
    this.pendingRebuildOnActivity = false;
    if (this.rebuildTimer !== null) return;
    this.rebuildTimer = window.setTimeout(() => {
      this.rebuildTimer = null;
      if (typeof document !== 'undefined' && document.hidden) {
        this.pendingRebuildOnActivity = true;
        return;
      }
      this.rebuild();
    }, 280);
  }

  private checkContextHealth(ctx: AudioContext): boolean {
    if (typeof document !== 'undefined' && document.hidden) return false;
    const realNow = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (this.pendingRebuildOnActivity) {
      this.pendingRebuildOnActivity = false;
      this.lastForcedRebuildMs = realNow;
      this.rebuild();
      return true;
    }

    const state = ctx.state as string;
    if (state === 'closed' || state === 'interrupted') {
      if (realNow - this.lastForcedRebuildMs >= 1500) {
        this.lastForcedRebuildMs = realNow;
        this.rebuild();
        return true;
      }
      return false;
    }

    if (state === 'suspended') {
      if (this.suspendedSinceMs === 0) {
        this.suspendedSinceMs = realNow;
      } else if (realNow - this.suspendedSinceMs >= 650 && realNow - this.lastForcedRebuildMs >= 2000) {
        this.suspendedSinceMs = 0;
        this.lastForcedRebuildMs = realNow;
        this.rebuild();
        return true;
      }
      return false;
    }

    this.suspendedSinceMs = 0;
    const ctxTime = ctx.currentTime;
    if (!Number.isFinite(ctxTime)) {
      if (realNow - this.lastForcedRebuildMs >= 1500) {
        this.lastForcedRebuildMs = realNow;
        this.rebuild();
        return true;
      }
      return false;
    }

    if (this.lastHealthRealMs === 0) {
      this.lastHealthRealMs = realNow;
      this.lastHealthCtxTime = ctxTime;
      return false;
    }

    const realDelta = realNow - this.lastHealthRealMs;
    const ctxDelta = ctxTime - this.lastHealthCtxTime;
    if (realDelta >= 700) {
      if (ctxDelta < 0.005 && realNow - this.lastForcedRebuildMs >= 2000) {
        this.lastForcedRebuildMs = realNow;
        this.rebuild();
        return true;
      }
      this.lastHealthRealMs = realNow;
      this.lastHealthCtxTime = ctxTime;
    }
    return false;
  }

  private safeResume(ctx: AudioContext): void {
    if (ctx.state !== 'suspended') return;
    try {
      const res = ctx.resume();
      if (res && typeof res.catch === 'function') {
        void res.catch(() => {});
      }
    } catch {
      // Autoplay policy or unavailable audio hardware
    }
  }

  private clearIdleCloseTimer(): void {
    if (this.idleCloseTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.idleCloseTimer);
    }
    this.idleCloseTimer = null;
  }

  private touchAudioActivity(): void {
    if (typeof window === 'undefined') return;
    this.clearIdleCloseTimer();
    const delayMs = this.typingSoundEnabled ? 90_000 : 30_000;
    this.idleCloseTimer = window.setTimeout(() => {
      this.idleCloseTimer = null;
      if (!this.ctx) return;
      this.teardownGraph();
    }, delayMs);
  }

  private teardownIfAllSilent(): void {
    if (
      this.ctx &&
      (this.isEffectivelyMuted() || (!this.enabled && !this.typingSoundEnabled))
    ) {
      this.teardownGraph();
    }
  }

  private teardownGraph(): void {
    const ctx = this.ctx;
    this.clearIdleCloseTimer();
    if (this.outputGain) {
      try {
        this.outputGain.disconnect();
      } catch {
        // already disconnected
      }
    }
    this.outputGain = null;
    this.typingBuffers = null;
    this.typingDecodePromise = null;
    this.typingDecodeFailedCtx = null;
    this.typingDecodeRetryAfterMs = 0;
    this.lastHealthRealMs = 0;
    this.lastHealthCtxTime = 0;
    this.suspendedSinceMs = 0;
    this.ctx = null;
    if (ctx) {
      try {
        ctx.onstatechange = null;
        const p = ctx.close();
        if (p && typeof p.catch === 'function') {
          void p.catch(() => {});
        }
      } catch {
        // already closed or invalid context
      }
    }
  }

  private rebuild(): void {
    if (!this.ctx) return;
    this.teardownGraph();
    if (this.typingSoundEnabled && !this.isEffectivelyMuted()) {
      this.prewarmTypingBuffers();
    }
  }

  private ensureAudioContext(): AudioContext | null {
    if (
      this.isEffectivelyMuted() ||
      (!this.enabled && !this.typingSoundEnabled) ||
      typeof window === 'undefined'
    ) {
      return null;
    }
    if (this.ctx) {
      this.checkContextHealth(this.ctx);
    }
    if (this.ctx && (this.ctx.state as string) === 'closed') {
      this.teardownGraph();
    }
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      try {
        this.ctx = new AC();
      } catch {
        this.ctx = null;
        return null;
      }
      const watched = this.ctx;
      watched.onstatechange = () => {
        if (this.ctx !== watched) return;
        const state = watched.state as string;
        if (state === 'closed' || state === 'interrupted') this.scheduleRebuild();
      };
      this.attachDeviceWatcher();
    }
    const ctx = this.ctx;
    if ((ctx.state as string) === 'closed') return null;
    if (!Number.isFinite(ctx.sampleRate) || ctx.sampleRate <= 0) {
      this.teardownGraph();
      return null;
    }
    this.safeResume(ctx);
    this.touchAudioActivity();
    return ctx;
  }

  private getReadyContext(): AudioContext | null {
    if (!this.enabled || this.isEffectivelyMuted()) return null;
    const ctx = this.ensureAudioContext();
    if (!ctx) return null;
    if ((ctx.state as string) === 'closed') return null;
    if (!Number.isFinite(ctx.currentTime) || !Number.isFinite(ctx.sampleRate) || ctx.sampleRate <= 0) {
      return null;
    }
    this.safeResume(ctx);
    this.touchAudioActivity();
    return ctx;
  }

  private getTypingContext(): AudioContext | null {
    if (!this.typingSoundEnabled || this.isEffectivelyMuted()) return null;
    const ctx = this.ensureAudioContext();
    if (!ctx) return null;
    if (!Number.isFinite(ctx.currentTime)) return null;
    return ctx;
  }

  private static async fetchAudioArrayBuffer(url: string): Promise<ArrayBuffer> {
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Audio fetch failed (${resp.status})`);
    }
    return resp.arrayBuffer();
  }

  private static trimLeadingSilence(ctx: AudioContext, decoded: AudioBuffer, maxSkipSec = 0.06): AudioBuffer {
    const sr = decoded.sampleRate;
    const raw = decoded.getChannelData(0);
    const maxSkip = Math.min(raw.length - 64, Math.floor(sr * maxSkipSec));
    let start = 0;
    while (start < maxSkip && Math.abs(raw[start]) < 0.008) {
      start++;
    }
    start = Math.max(0, start - 2);
    if (start <= 4 || raw.length - start < 64) {
      return decoded;
    }
    const len = raw.length - start;
    const out = ctx.createBuffer(1, len, sr);
    out.getChannelData(0).set(raw.subarray(start));
    return out;
  }

  private static decodeAudioBuffer(ctx: AudioContext, ab: ArrayBuffer): Promise<AudioBuffer> {
    return new Promise<AudioBuffer>((resolve, reject) => {
      try {
        const maybePromise = ctx.decodeAudioData(
          ab,
          (decoded) => resolve(decoded),
          (err) => reject(err ?? new Error('decodeAudioData failed')),
        );
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(resolve, reject);
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  private prewarmTypingBuffers(): void {
    if (!this.typingSoundEnabled) return;
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (
      this.typingBuffers ||
      this.typingDecodePromise ||
      (this.typingDecodeFailedCtx === ctx && nowMs < this.typingDecodeRetryAfterMs)
    ) {
      return;
    }

    const targetCtx = ctx;
    const decodeTask = (async () => {
      const decodedMap = new Map<TypingSoundSlot, AudioBuffer>();
      await Promise.all(
        ALL_TYPING_SLOTS.map(async (slot) => {
          if (this.ctx !== targetCtx || !this.typingSoundEnabled) return;
          try {
            const url = getTypingSoundUrl(slot);
            if (!url) return;
            const ab = await CharacterAudio.fetchAudioArrayBuffer(url);
            const decoded = await CharacterAudio.decodeAudioBuffer(targetCtx, ab);
            if (this.ctx === targetCtx && this.typingSoundEnabled) {
              decodedMap.set(slot, CharacterAudio.trimLeadingSilence(targetCtx, decoded));
            }
          } catch {
            // Ignore per-slot decode failure on restricted WebView backends
          }
        }),
      );
      if (this.ctx === targetCtx && this.typingSoundEnabled) {
        if (decodedMap.size > 0) {
          this.typingBuffers = decodedMap;
          this.typingDecodeFailedCtx = null;
          this.typingDecodeRetryAfterMs = 0;
        } else if (typeof document === 'undefined' || !document.hidden) {
          this.typingDecodeFailedCtx = targetCtx;
          this.typingDecodeRetryAfterMs =
            (typeof performance !== 'undefined' ? performance.now() : Date.now()) + 5000;
        }
      }
    })()
      .catch(() => {})
      .finally(() => {
        if (this.typingDecodePromise === decodeTask) {
          this.typingDecodePromise = null;
        }
      });

    this.typingDecodePromise = decodeTask;
  }

  private randRange(min: number, max: number): number {
    return min + Math.random() * (max - min);
  }

  private playTypingSlot(slot: TypingSoundSlot, gain: number, playbackRate: number, pan: number): void {
    if (!this.typingSoundEnabled) return;
    try {
      const ctx = this.getTypingContext();
      if (!ctx) return;
      if (!this.typingBuffers) {
        this.prewarmTypingBuffers();
        return;
      }
      const buf = this.typingBuffers.get(slot);
      if (!buf) return;

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = playbackRate;

      const gainNode = ctx.createGain();
      gainNode.gain.value = gain;

      let panNode: StereoPannerNode | null = null;
      const clampedPan = Number.isFinite(pan) ? Math.max(-0.38, Math.min(0.38, pan)) : 0;
      if (Math.abs(clampedPan) > 0.001 && typeof ctx.createStereoPanner === 'function') {
        try {
          panNode = ctx.createStereoPanner();
          panNode.pan.value = clampedPan;
        } catch {
          panNode = null;
        }
      }

      const out = this.getMasterOutput(ctx);
      src.connect(gainNode);
      if (panNode) {
        gainNode.connect(panNode);
        panNode.connect(out);
      } else {
        gainNode.connect(out);
      }

      src.onended = () => {
        try {
          src.disconnect();
          gainNode.disconnect();
          panNode?.disconnect();
        } catch {
          // ignore
        }
      };

      src.start();
    } catch {
      // Never throw on missing audio hardware
    }
  }

  public playKeyDown(vk: number, pan = 0): void {
    if (!this.typingSoundEnabled || this.isEffectivelyMuted()) return;
    try {
      let slot: TypingSoundSlot;
      if (vk === 0x20) {
        slot = this.spaceIndex++ % 2 === 0 ? 'space0' : 'space1';
      } else if (vk === 0x0d || vk === 0x10d) {
        slot = 'enter';
      } else if (vk === 0x08) {
        slot = 'backspace';
      } else {
        slot = KEY_DOWN_SLOTS[this.keyDownIndex++ % KEY_DOWN_SLOTS.length];
      }
      const gain = 0.58 * this.randRange(0.93, 1.05);
      const rate = this.randRange(0.985, 1.015);
      this.playTypingSlot(slot, gain, rate, pan);
    } catch {
      // ignore
    }
  }

  public playKeyUp(vk: number, pan = 0): void {
    if (!this.typingSoundEnabled || this.isEffectivelyMuted()) return;
    try {
      let slot: TypingSoundSlot;
      if (vk === 0x20) {
        slot = 'space_up';
      } else if (vk === 0x0d || vk === 0x10d) {
        slot = 'enter_up';
      } else {
        slot = KEY_UP_SLOTS[this.keyUpIndex++ % KEY_UP_SLOTS.length];
      }
      const gain = 0.52 * this.randRange(0.93, 1.05);
      const rate = this.randRange(0.985, 1.015);
      this.playTypingSlot(slot, gain, rate, pan);
    } catch {
      // ignore
    }
  }

  public playMouseDown(button: string): void {
    if (!this.typingSoundEnabled || this.isEffectivelyMuted()) return;
    try {
      const isAlt = button === 'right' || button === 'middle';
      const slot: TypingSoundSlot = isAlt ? 'mouse_down1' : 'mouse_down0';
      const rate = isAlt ? this.randRange(0.96, 0.99) : this.randRange(0.985, 1.015);
      const gain = 0.44 * this.randRange(0.94, 1.04);
      this.playTypingSlot(slot, gain, rate, 0.24);
    } catch {
      // ignore
    }
  }

  public playMouseUp(_button: string): void {
    if (!this.typingSoundEnabled || this.isEffectivelyMuted()) return;
    try {
      const rate = this.randRange(0.985, 1.015);
      const gain = 0.48 * this.randRange(0.94, 1.04);
      this.playTypingSlot('mouse_up0', gain, rate, 0.24);
    } catch {
      // ignore
    }
  }

  /** Soft gentle tap feedback chime for interactive character clicks/pats. */
  public playTapBlip(): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;
    try {
      const t0 = ctx.currentTime + 0.005;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, t0);
      osc.frequency.exponentialRampToValueAtTime(880, t0 + 0.075);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.055, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
      osc.connect(g);
      g.connect(this.getMasterOutput(ctx));
      osc.start(t0);
      osc.stop(t0 + 0.12);
      osc.onended = () => {
        try {
          osc.disconnect();
          g.disconnect();
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore
    }
  }

  /** Cheerful two-note chime when celebrating or greeting the character. */
  public playHappyChime(): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;
    try {
      const out = this.getMasterOutput(ctx);
      const t0 = ctx.currentTime + 0.006;
      const notes = [
        { freq: 659.25, delay: 0, dur: 0.11, gain: 0.055 },
        { freq: 987.77, delay: 0.075, dur: 0.16, gain: 0.06 },
      ];
      for (const n of notes) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(n.freq, t0 + n.delay);
        g.gain.setValueAtTime(0.0001, t0 + n.delay);
        g.gain.linearRampToValueAtTime(n.gain, t0 + n.delay + 0.014);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.delay + n.dur);
        osc.connect(g);
        g.connect(out);
        osc.start(t0 + n.delay);
        osc.stop(t0 + n.delay + n.dur + 0.02);
        osc.onended = () => {
          try {
            osc.disconnect();
            g.disconnect();
          } catch {
            // ignore
          }
        };
      }
    } catch {
      // ignore
    }
  }

  public playSoftLand(): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;
    try {
      const t0 = ctx.currentTime + 0.005;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(165, t0);
      osc.frequency.exponentialRampToValueAtTime(88, t0 + 0.095);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.08, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.11);
      osc.connect(g);
      g.connect(this.getMasterOutput(ctx));
      osc.start(t0);
      osc.stop(t0 + 0.125);
      osc.onended = () => {
        try {
          osc.disconnect();
          g.disconnect();
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore
    }
  }

  public playDizzy(): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;
    try {
      const t0 = ctx.currentTime + 0.008;
      const dur = 0.48;
      const osc = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      const g = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(610, t0);
      osc.frequency.exponentialRampToValueAtTime(410, t0 + 0.16);
      osc.frequency.exponentialRampToValueAtTime(490, t0 + 0.28);
      osc.frequency.exponentialRampToValueAtTime(320, t0 + dur);

      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(12.5, t0);
      lfoGain.gain.setValueAtTime(34, t0);
      lfoGain.gain.exponentialRampToValueAtTime(14, t0 + dur);

      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.052, t0 + 0.035);
      g.gain.setValueAtTime(0.044, t0 + 0.26);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      osc.connect(g);
      g.connect(this.getMasterOutput(ctx));

      osc.start(t0);
      lfo.start(t0);
      osc.stop(t0 + dur + 0.02);
      lfo.stop(t0 + dur + 0.02);
      osc.onended = () => {
        try {
          lfo.disconnect();
          lfoGain.disconnect();
          osc.disconnect();
          g.disconnect();
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore
    }
  }

  public playAgentNotice(kind: 'done' | 'waiting' | 'error'): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const notes: Array<{ freq: number; delay: number; dur: number; gain: number }> =
      kind === 'done'
        ? [
            { freq: 587.33, delay: 0.0, dur: 0.16, gain: 0.085 },
            { freq: 880.0, delay: 0.095, dur: 0.24, gain: 0.095 },
          ]
        : kind === 'waiting'
          ? [{ freq: 659.25, delay: 0.0, dur: 0.22, gain: 0.075 }]
          : [
              { freq: 311.13, delay: 0.0, dur: 0.14, gain: 0.075 },
              { freq: 246.94, delay: 0.11, dur: 0.2, gain: 0.075 },
            ];

    try {
      const out = this.getMasterOutput(ctx);
      const t0 = ctx.currentTime + 0.01;
      for (const n of notes) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = kind === 'error' ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(n.freq, t0 + n.delay);
        g.gain.setValueAtTime(0.0001, t0 + n.delay);
        g.gain.linearRampToValueAtTime(n.gain, t0 + n.delay + 0.018);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.delay + n.dur);
        osc.connect(g);
        g.connect(out);
        osc.start(t0 + n.delay);
        osc.stop(t0 + n.delay + n.dur + 0.02);
        osc.onended = () => {
          try {
            osc.disconnect();
            g.disconnect();
          } catch {
            // ignore
          }
        };
      }
    } catch {
      // ignore
    }
  }
}

export const catAudio = new CharacterAudio();
