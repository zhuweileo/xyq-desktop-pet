import React from 'react';
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { BeatBackground } from '../components/BeatBackground';
import { FootageClipName, RealFootage } from '../components/RealFootage';
import { FONT_DISPLAY, PALETTE, beatPulse, halfBeatPulse } from '../beatMap';

const STROBE_CLIPS: Array<{
  word: string;
  sub: string;
  clip: FootageClipName;
  bg: string;
  fg: string;
  accent: string;
  offset: number;
}> = [
  { word: '键鼠', sub: '键鼠同步出招', clip: 'jianxiake-gaming', bg: '#09060B', fg: '#FFFFFF', accent: PALETTE.coral, offset: 10 },
  { word: '触控', sub: '多指触控跟随', clip: 'peripheral-trackpad', bg: '#F7F6F3', fg: '#0F1117', accent: PALETTE.cyan, offset: 15 },
  { word: '手柄', sub: '游戏手柄联动', clip: 'peripheral-gamepad', bg: '#0B0814', fg: '#FFFFFF', accent: PALETTE.amethyst, offset: 20 },
  { word: '陪伴', sub: '双主角灵动互动', clip: 'gujingling-macbook', bg: '#FAF8F5', fg: '#0F1117', accent: PALETTE.crimson, offset: 48 },
];

export const Act1Hook: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const pulse = beatPulse(frame, 6);
  const halfPulse = halfBeatPulse(frame, 4.5);

  const slam1 = spring({ frame, fps, config: { damping: 14, stiffness: 280, mass: 0.7 } });
  const slam2 = spring({ frame: Math.max(0, frame - 30), fps, config: { damping: 14, stiffness: 280, mass: 0.7 } });

  // f 0..60: Kinetic Opening Text
  // f 60..120: 4 rapid 15-frame real-footage cuts (键鼠 / 触控 / 手柄 / 陪伴)
  // f 120..180: Dual Real Hero Split Flash (jianxiake vs gujingling)
  // f 180..240: Riser aperture ("真机实录 · 即刻登场") -> white drop flash

  const inStrobe = frame >= 60 && frame < 120;
  const inDualTeaser = frame >= 120 && frame < 180;
  const inRiser = frame >= 180;

  if (inStrobe) {
    const idx = Math.min(3, Math.floor((frame - 60) / 15));
    const card = STROBE_CLIPS[idx];
    const local = (frame - 60) % 15;
    const pop = spring({ frame: local, fps, config: { damping: 13, stiffness: 330, mass: 0.6 } });

    return (
      <AbsoluteFill
        style={{
          backgroundColor: card.bg,
          fontFamily: FONT_DISPLAY,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: `radial-gradient(circle at center, ${card.accent}2E 0%, transparent 62%)`,
            opacity: 0.7 + halfPulse * 0.3,
          }}
        />
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 64,
            scale: `${0.88 + pop * 0.12}`,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <span
              style={{
                fontFamily: FONT_DISPLAY,
                fontSize: 22,
                letterSpacing: '0.18em',
                color: card.accent,
                fontWeight: 700,
              }}
            >
              {card.sub}
            </span>
            <span
              style={{
                fontSize: 160,
                fontWeight: 800,
                color: card.fg,
                letterSpacing: '-0.05em',
                lineHeight: 1,
              }}
            >
              {card.word}
            </span>
          </div>

          <RealFootage
            clip={card.clip}
            width={520}
            startOffset={card.offset}
            dropShadow={card.bg !== '#FAF8F5' && card.bg !== '#F7F6F3'}
          />
        </div>
      </AbsoluteFill>
    );
  }

  const riserProg = interpolate(frame, [180, 240], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.55, 0, 1, 0.45),
  });
  const whiteFlash = interpolate(frame, [232, 240], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill style={{ fontFamily: FONT_DISPLAY, overflow: 'hidden' }}>
      <BeatBackground
        theme="obsidian"
        accentColor={inDualTeaser ? 'rgba(229, 57, 53, 0.28)' : 'rgba(255, 90, 54, 0.25)'}
      />

      {/* Phase 1: f 0..60 Kinetic Opening Lines */}
      {frame < 60 && (
        <AbsoluteFill
          style={{
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: 'column',
            gap: 22,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              scale: `${0.86 + slam1 * 0.14}`,
              opacity: interpolate(frame, [0, 6], [0, 1], { extrapolateRight: 'clamp' }),
            }}
          >
            <span
              style={{
                fontSize: 132,
                fontWeight: 800,
                color: '#FFFFFF',
                letterSpacing: '-0.045em',
                lineHeight: 1.04,
              }}
            >
              每一次敲击
            </span>
          </div>

          {frame >= 30 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 96,
                fontWeight: 700,
                color: PALETTE.silverText,
                letterSpacing: '-0.03em',
                translate: `0px ${(1 - slam2) * 32}px`,
                opacity: slam2,
              }}
            >
              <span>都不该</span>
              <span style={{ position: 'relative', display: 'inline-block', color: '#FFFFFF' }}>
                沉默
                <span
                  style={{
                    position: 'absolute',
                    left: 4,
                    right: 4,
                    bottom: -10,
                    height: 6,
                    borderRadius: 999,
                    background: `linear-gradient(90deg, ${PALETTE.coral} 0%, ${PALETTE.gold} 100%)`,
                    boxShadow: `0 0 18px ${PALETTE.coral}88`,
                  }}
                />
              </span>
            </div>
          )}
        </AbsoluteFill>
      )}

      {/* Phase 3: f 120..180 Live Dual-Hero Split Teaser */}
      {inDualTeaser && (
        <AbsoluteFill
          style={{
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 90,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', scale: `${0.96 + pulse * 0.05}` }}>
            <RealFootage clip="jianxiake-typing" width={500} startOffset={24} />
          </div>
          <div
            style={{
              fontSize: 78,
              fontWeight: 800,
              color: '#FFFFFF',
              letterSpacing: '-0.03em',
              textAlign: 'center',
              lineHeight: 1.15,
            }}
          >
            零延迟
            <br />
            <span style={{ color: PALETTE.coral }}>回应</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', scale: `${0.96 + halfPulse * 0.05}` }}>
            <RealFootage clip="gujingling-macbook" width={500} startOffset={48} />
          </div>
        </AbsoluteFill>
      )}

      {/* Phase 4: f 180..240 Expanding Aperture Riser */}
      {inRiser && (
        <AbsoluteFill
          style={{
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div
            style={{
              width: 240 + riserProg * 1450,
              height: 240 + riserProg * 1450,
              borderRadius: '50%',
              border: `2px solid rgba(255,255,255,${0.25 + riserProg * 0.6})`,
              background: `radial-gradient(circle, rgba(255,90,54,${0.12 + riserProg * 0.45}) 0%, transparent 72%)`,
              position: 'absolute',
            }}
          />
          <div
            style={{
              fontSize: 108,
              fontWeight: 800,
              color: '#FFFFFF',
              letterSpacing: '-0.03em',
              scale: `${0.92 + riserProg * 0.22}`,
            }}
          >
            真机实录 · 即刻登场
          </div>
        </AbsoluteFill>
      )}

      {whiteFlash > 0 && (
        <AbsoluteFill style={{ backgroundColor: '#FFFFFF', opacity: whiteFlash }} />
      )}
    </AbsoluteFill>
  );
};
