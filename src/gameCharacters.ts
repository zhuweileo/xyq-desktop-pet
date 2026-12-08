import jianxiakeIdleUrl from './assets/characters/jianxiake/idle.webp';
import jianxiakeBlinkUrl from './assets/characters/jianxiake/blink.webp';
import jianxiakeShyUrl from './assets/characters/jianxiake/shy.webp';
import jianxiakeHappyUrl from './assets/characters/jianxiake/happy.webp';
import jianxiakeAngryUrl from './assets/characters/jianxiake/angry.webp';
import jianxiakeDizzyUrl from './assets/characters/jianxiake/dizzy.webp';
import jianxiakeLoveUrl from './assets/characters/jianxiake/love.webp';
import gujinglingIdleUrl from './assets/characters/gujingling/idle.webp';
import gujinglingBlinkUrl from './assets/characters/gujingling/blink.webp';
import gujinglingShyUrl from './assets/characters/gujingling/shy.webp';
import gujinglingHappyUrl from './assets/characters/gujingling/happy.webp';
import gujinglingAngryUrl from './assets/characters/gujingling/angry.webp';
import gujinglingDizzyUrl from './assets/characters/gujingling/dizzy.webp';
import gujinglingLoveUrl from './assets/characters/gujingling/love.webp';

export type GameCharacterExpression =
  | 'idle'
  | 'blink'
  | 'shy'
  | 'happy'
  | 'angry'
  | 'dizzy'
  | 'love';

export interface GameCharacterArmStyle {
  leftSleeveTop: string;
  leftSleeveBot: string;
  rightSleeveTop: string;
  rightSleeveBot: string;
  forearmColor: string;
  handColor: string;
  handShadowColor: string;
  outlineColor: string;
  wristbandColor: string;
  wristbandAccent: string;
}

export interface GameCharacterAnchors {
  shoulderLeft: { u: number; v: number };
  shoulderRight: { u: number; v: number };
  eyeLeft: { u: number; v: number };
  eyeRight: { u: number; v: number };
  cheekLeft: { u: number; v: number };
  cheekRight: { u: number; v: number };
  headTopFrac: number;
}

export interface GameCharacterEyeSocketSpec {
  /** Native-sprite crop box [x0, y0, x1, y1] */
  box: readonly [number, number, number, number];
  /** Native-sprite iris ellipse center and semi-axes */
  iris: {
    cx: number;
    cy: number;
    rx: number;
    ry: number;
  };
}

export interface GameCharacterEyeRigConfig {
  /** Native sprite dimensions that box/iris coordinates are authored against */
  refWidth: number;
  refHeight: number;
  left: GameCharacterEyeSocketSpec;
  right: GameCharacterEyeSocketSpec;
  /** Deep top-iris color (RGB 0..255) seamlessly extending upper iris when looking down */
  topCapRgb: readonly [number, number, number];
  /** Dark iris border color (RGB 0..255) reinforcing lower iris rim when looking up */
  rimRgb: readonly [number, number, number];
  /** Maximum horizontal iris offset in native ref pixels */
  maxDx: number;
  /** Maximum upward iris offset magnitude in native ref pixels */
  maxDyUp: number;
  /** Maximum downward iris offset magnitude in native ref pixels */
  maxDyDown: number;
}

export interface GameCharacterProfile {
  id: string;
  name: string;
  emoji: string;
  sprites: Record<GameCharacterExpression, string>;
  aspectRatio: number;
  swatchColor?: string;
  accentColor: string;
  accentSideColor: string;
  armStyle: GameCharacterArmStyle;
  anchors: GameCharacterAnchors;
  eyeRig?: GameCharacterEyeRigConfig;
  particles: [string, string];
}

export const DEFAULT_CHARACTER_ID = 'jianxiake';

export const GAME_CHARACTERS: readonly GameCharacterProfile[] = [
  {
    id: 'jianxiake',
    name: '剑侠客',
    emoji: '⚔️',
    sprites: {
      idle: jianxiakeIdleUrl,
      blink: jianxiakeBlinkUrl,
      shy: jianxiakeShyUrl,
      happy: jianxiakeHappyUrl,
      angry: jianxiakeAngryUrl,
      dizzy: jianxiakeDizzyUrl,
      love: jianxiakeLoveUrl,
    },
    aspectRatio: 640 / 512,
    accentColor: '#e53935',
    accentSideColor: '#9e1c1c',
    armStyle: {
      leftSleeveTop: '#f2f0e4',
      leftSleeveBot: '#dcd8c8',
      rightSleeveTop: '#3b69c0',
      rightSleeveBot: '#284a94',
      forearmColor: '#fed7b2',
      handColor: '#ffd9b6',
      handShadowColor: 'rgba(222, 146, 118, 0.28)',
      outlineColor: '#3d1b18',
      wristbandColor: '#d93628',
      wristbandAccent: '#f2b84b',
    },
    anchors: {
      shoulderLeft: { u: 0.375, v: 0.530 },
      shoulderRight: { u: 0.625, v: 0.530 },
      eyeLeft: { u: 0.415, v: 0.354 },
      eyeRight: { u: 0.585, v: 0.354 },
      cheekLeft: { u: 0.388, v: 0.404 },
      cheekRight: { u: 0.612, v: 0.404 },
      headTopFrac: 0.222,
    },
    eyeRig: {
      refWidth: 512,
      refHeight: 640,
      left: { box: [194, 206, 250, 250], iris: { cx: 223.5, cy: 228.5, rx: 14.8, ry: 15.2 } },
      right: { box: [282, 206, 336, 250], iris: { cx: 308.0, cy: 228.5, rx: 14.6, ry: 15.2 } },
      topCapRgb: [36, 25, 96],
      rimRgb: [26, 20, 68],
      maxDx: 5.8,
      maxDyUp: 3.4,
      maxDyDown: 2.1,
    },
    particles: ['✨', '⚔️'],
  },
  {
    id: 'gujingling',
    name: '骨精灵',
    emoji: '🦴',
    sprites: {
      idle: gujinglingIdleUrl,
      blink: gujinglingBlinkUrl,
      shy: gujinglingShyUrl,
      happy: gujinglingHappyUrl,
      angry: gujinglingAngryUrl,
      dizzy: gujinglingDizzyUrl,
      love: gujinglingLoveUrl,
    },
    aspectRatio: 640 / 512,
    swatchColor: '#9366e8',
    accentColor: '#9b59e8',
    accentSideColor: '#6630a8',
    armStyle: {
      leftSleeveTop: '#fcd7b6',
      leftSleeveBot: '#f2be98',
      rightSleeveTop: '#fcd7b6',
      rightSleeveBot: '#f2be98',
      forearmColor: '#fcd7b6',
      handColor: '#fde2c8',
      handShadowColor: 'rgba(218, 138, 134, 0.28)',
      outlineColor: '#270d18',
      wristbandColor: '#ece7df',
      wristbandAccent: '#7c42c4',
    },
    anchors: {
      shoulderLeft: { u: 0.420, v: 0.446 },
      shoulderRight: { u: 0.577, v: 0.446 },
      eyeLeft: { u: 0.418, v: 0.292 },
      eyeRight: { u: 0.579, v: 0.292 },
      cheekLeft: { u: 0.403, v: 0.331 },
      cheekRight: { u: 0.594, v: 0.331 },
      headTopFrac: 0.242,
    },
    eyeRig: {
      refWidth: 512,
      refHeight: 640,
      left: { box: [184, 162, 240, 206], iris: { cx: 213.5, cy: 184.5, rx: 14.4, ry: 15.0 } },
      right: { box: [268, 162, 326, 206], iris: { cx: 296.5, cy: 184.5, rx: 14.4, ry: 15.0 } },
      topCapRgb: [17, 56, 38],
      rimRgb: [14, 42, 30],
      maxDx: 5.8,
      maxDyUp: 3.4,
      maxDyDown: 2.1,
    },
    particles: ['✨', '💜'],
  },
];

export function getGameCharacter(id: string | null | undefined): GameCharacterProfile {
  const norm = (id ?? '').trim().toLowerCase();
  return GAME_CHARACTERS.find((c) => c.id === norm) ?? GAME_CHARACTERS[0];
}
