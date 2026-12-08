import beatCues from './beatCues.json';

export const FPS = beatCues.fps;
export const BPM = beatCues.bpm;
export const TOTAL_FRAMES = beatCues.totalFrames;
export const FRAMES_PER_BEAT = 30; // 120 BPM @ 60fps = 0.5s/beat
export const FRAMES_PER_HALF = 15; // 8th note
export const FRAMES_PER_BAR = 120; // 4 beats = 2.0s/bar

export const SCENES = beatCues.scenes;

export type KeystrokeCue = {
  frame: number;
  keyId: string;
  sample: string;
  hand: 'left' | 'right';
  gain: number;
};

export const KEYSTROKE_CUES: readonly KeystrokeCue[] = beatCues.keystrokeCues as readonly KeystrokeCue[];

export const FONT_DISPLAY =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif';
export const FONT_MONO = '"SF Mono", ui-monospace, Menlo, Monaco, Consolas, monospace';

export const PALETTE = {
  obsidian: '#050507',
  obsidianCard: '#111218',
  pearl: '#F7F6F3',
  pearlPure: '#FFFFFF',
  studioGray: '#F5F5F7',
  inkDark: '#0F1117',
  inkMuted: '#6E717C',
  silverText: '#A1A1AA',
  crimson: '#E53935',
  coral: '#FF5A36',
  gold: '#F59E0B',
  cyan: '#38BDF8',
  amethyst: '#9B59E8',
  emerald: '#10B981',
} as const;

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function beatPulse(frame: number, decayFrames = 7): number {
  const f = Math.max(0, frame);
  const inBeat = f % FRAMES_PER_BEAT;
  return Math.exp(-inBeat / decayFrames);
}

export function halfBeatPulse(frame: number, decayFrames = 4.5): number {
  const f = Math.max(0, frame);
  const inHalf = f % FRAMES_PER_HALF;
  return Math.exp(-inHalf / decayFrames);
}

export function beatNumber(frame: number): number {
  return Math.floor(Math.max(0, frame) / FRAMES_PER_BEAT);
}

export function activeKeystrokesAt(
  globalFrame: number,
  windowFrames = 11,
): Array<{ cue: KeystrokeCue; strength: number; age: number }> {
  const hits: Array<{ cue: KeystrokeCue; strength: number; age: number }> = [];
  for (const cue of KEYSTROKE_CUES) {
    const age = globalFrame - cue.frame;
    if (age >= 0 && age <= windowFrames) {
      hits.push({
        cue,
        age,
        strength: Math.exp(-age / 3.2),
      });
    }
  }
  return hits;
}
