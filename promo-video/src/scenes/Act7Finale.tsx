import React from 'react';
import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { BeatBackground } from '../components/BeatBackground';
import { FONT_DISPLAY, FONT_MONO, PALETTE, beatPulse } from '../beatMap';

export const Act7Finale: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const pulse = beatPulse(frame, 10);

  // Entry fade from Act 6
  const entryFade = interpolate(frame, [0, 14], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const iconSpring = spring({
    frame,
    fps,
    config: { damping: 16, stiffness: 140, mass: 1.0 },
  });

  const titleSpring = spring({
    frame: Math.max(0, frame - 18),
    fps,
    config: { damping: 18, stiffness: 140 },
  });

  const subSpring = spring({
    frame: Math.max(0, frame - 36),
    fps,
    config: { damping: 20, stiffness: 130 },
  });

  const badgeSpring = spring({
    frame: Math.max(0, frame - 58),
    fps,
    config: { damping: 20, stiffness: 130 },
  });

  // Luxurious specular sheen across Squircle
  const sheenX = interpolate(frame, [24, 96], [-320, 360], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.inOut(Easing.quad),
  });

  // Iconic final click chime at local frame 180 (global 2580, 43.0s)
  const clickAge = frame - 180;
  const finalClickPulse = clickAge >= 0 && clickAge < 30 ? Math.exp(-clickAge / 6) : 0;
  const clickRingScale = clickAge >= 0 ? 1 + clampProgress(clickAge / 34) * 0.72 : 1;
  const clickRingOpacity = clickAge >= 0 ? Math.max(0, 1 - clickAge / 34) * 0.55 : 0;

  return (
    <AbsoluteFill style={{ fontFamily: FONT_DISPLAY, overflow: 'hidden' }}>
      <BeatBackground
        theme="obsidian"
        accentColor="rgba(229, 57, 53, 0.24)"
        secondaryColor="rgba(245, 158, 11, 0.16)"
        beatGlow={frame < 120 ? 0.8 : 0.25}
        globalFrameOffset={2400}
      />

      <AbsoluteFill
        style={{
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'column',
          gap: 28,
        }}
      >
        {/* Squircle Icon with Final Click Ripple */}
        <div
          style={{
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 8,
          }}
        >
          {clickAge >= 0 && (
            <div
              style={{
                position: 'absolute',
                width: 248,
                height: 248,
                borderRadius: '24%',
                border: `2.5px solid ${PALETTE.coral}`,
                scale: `${clickRingScale}`,
                opacity: clickRingOpacity,
              }}
            />
          )}

          <div
            style={{
              position: 'relative',
              width: 248,
              height: 248,
              borderRadius: 56,
              overflow: 'hidden',
              scale: `${(0.84 + iconSpring * 0.16) * (1 + finalClickPulse * 0.045 + pulse * 0.01)}`,
              opacity: iconSpring,
              boxShadow: `0 30px 90px rgba(229, 57, 53, ${0.26 + finalClickPulse * 0.24}), 0 0 0 1.5px rgba(255,255,255,0.22)`,
              backgroundColor: '#FFF8F0',
            }}
          >
            <Img
              src={staticFile('brand/app-icon.png')}
              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            />
            <div
              style={{
                position: 'absolute',
                top: '-25%',
                bottom: '-25%',
                width: 85,
                left: 0,
                translate: `${sheenX}px 0px`,
                rotate: '24deg',
                background:
                  'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.65) 50%, transparent 100%)',
              }}
            />
          </div>
        </div>

        {/* Hero Title */}
        <div
          style={{
            fontSize: 118,
            fontWeight: 800,
            color: '#FFFFFF',
            letterSpacing: '-0.045em',
            lineHeight: 1.04,
            opacity: titleSpring,
            translate: `0px ${(1 - titleSpring) * 26}px`,
          }}
        >
          梦幻桌宠
        </div>

        {/* Slogan */}
        <div
          style={{
            fontSize: 34,
            fontWeight: 500,
            color: '#D4D4D8',
            letterSpacing: '0.26em',
            opacity: subSpring,
            translate: `0px ${(1 - subSpring) * 18}px`,
          }}
        >
          每一击，都有回应
        </div>

        {/* Platform & Version Pill */}
        <div
          style={{
            marginTop: 14,
            padding: '14px 32px',
            borderRadius: 999,
            backgroundColor: 'rgba(255, 255, 255, 0.07)',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            fontFamily: FONT_MONO,
            fontSize: 20,
            fontWeight: 600,
            color: '#E4E4E7',
            letterSpacing: '0.08em',
            opacity: badgeSpring,
            scale: `${0.94 + badgeSpring * 0.06}`,
          }}
        >
          Windows · macOS · Linux · Android  ·  v0.0.2
        </div>

        {/* Player Closing Tagline */}
        <div
          style={{
            marginTop: 4,
            fontFamily: FONT_DISPLAY,
            fontSize: 19,
            color: PALETTE.silverText,
            opacity: badgeSpring * 0.78,
            letterSpacing: '0.18em',
          }}
        >
          剑侠客 · 骨精灵 · 陪你畅游三界
        </div>
      </AbsoluteFill>

      {entryFade > 0 && (
        <AbsoluteFill style={{ backgroundColor: '#050507', opacity: entryFade }} />
      )}
    </AbsoluteFill>
  );
};

function clampProgress(v: number): number {
  return Math.max(0, Math.min(1, v));
}
