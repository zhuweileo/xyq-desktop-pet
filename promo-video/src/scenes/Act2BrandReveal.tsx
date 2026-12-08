import React from 'react';
import { Video } from '@remotion/media';
import {
  AbsoluteFill,
  Easing,
  Img,
  Sequence,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { BeatBackground } from '../components/BeatBackground';
import { FONT_DISPLAY, PALETTE, beatPulse, clamp01 } from '../beatMap';

export const Act2BrandReveal: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const pulse = beatPulse(frame, 8);

  const entryFlash = interpolate(frame, [0, 12], [0.95, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });

  // Hero squircle drops at center (0..36), then lifts smoothly to top-left header (36..64)
  const iconDrop = spring({
    frame,
    fps,
    config: { damping: 14, stiffness: 170, mass: 0.9 },
  });

  const liftProg = interpolate(frame, [36, 64], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.16, 1, 0.3, 1),
  });

  const iconX = interpolate(liftProg, [0, 1], [0, -834]);
  const iconY = interpolate(liftProg, [0, 1], [0, -452]);
  const iconSize = interpolate(liftProg, [0, 1], [360, 92]);
  const iconRadius = interpolate(liftProg, [0, 1], [82, 22]);
  const sheenX = interpolate(frame, [14, 46], [-340, 400], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const headerSpring = spring({
    frame: Math.max(0, frame - 54),
    fps,
    config: { damping: 16, stiffness: 185 },
  });

  const stageSpring = spring({
    frame: Math.max(0, frame - 60),
    fps,
    config: { damping: 16, stiffness: 155 },
  });

  // Gentle editorial camera push-in onto the real Notes editor + floating pet
  let camScale = 1.0;
  if (frame >= 120 && frame < 210) {
    camScale = interpolate(frame, [120, 210], [1.0, 1.2], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.inOut(Easing.cubic),
    });
  } else if (frame >= 210 && frame < 880) {
    camScale = 1.2;
  } else if (frame >= 880) {
    camScale = interpolate(frame, [880, 944], [1.2, 1.1], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.inOut(Easing.cubic),
    });
  }

  // Dynamic live stage indicator synced to the actual real-desktop recording action
  const isSwitchCue = frame >= 500 && frame < 565;
  const isGujinglingPhase = frame >= 565;
  const phaseColor = isSwitchCue
    ? PALETTE.gold
    : isGujinglingPhase
      ? PALETTE.amethyst
      : PALETTE.coral;
  const phaseLabel = isSwitchCue
    ? '在线热切换 · 剑侠客 → 骨精灵'
    : isGujinglingPhase
      ? '骨精灵 (MacBook 银白) · 敲键与互动表情'
      : '剑侠客 (98 键) · 备忘录实时打字';

  const playbackProgress = clamp01((frame - 60) / 900);

  const outroFade = interpolate(frame, [944, 960], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill style={{ fontFamily: FONT_DISPLAY, overflow: 'hidden' }}>
      <BeatBackground theme="pearl" globalFrameOffset={240} />

      {/* Animated Squircle Icon (glides from Center Hero into Top-Left Lockup) */}
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', pointerEvents: 'none', zIndex: 5 }}>
        <div
          style={{
            position: 'relative',
            width: iconSize,
            height: iconSize,
            borderRadius: iconRadius,
            overflow: 'hidden',
            translate: `${iconX}px ${iconY}px`,
            scale: `${(0.72 + iconDrop * 0.28) * (1 + pulse * 0.02)}`,
            boxShadow: '0 24px 56px rgba(229, 57, 53, 0.22), 0 8px 22px rgba(15, 17, 23, 0.14)',
            border: '2px solid rgba(255, 255, 255, 0.92)',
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
              width: 100,
              left: 0,
              translate: `${sheenX}px 0px`,
              rotate: '24deg',
              background: 'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.68) 50%, transparent 100%)',
            }}
          />
        </div>
      </AbsoluteFill>

      {/* Top Editorial Brand Header */}
      {frame >= 54 && (
        <div
          style={{
            position: 'absolute',
            top: 40,
            left: 192,
            right: 80,
            height: 96,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            opacity: headerSpring,
            translate: `${(1 - headerSpring) * 28}px 0px`,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <span
                style={{
                  fontSize: 52,
                  fontWeight: 800,
                  color: PALETTE.inkDark,
                  letterSpacing: '-0.04em',
                  lineHeight: 1.05,
                }}
              >
                梦幻桌宠
              </span>
              <span
                style={{
                  padding: '6px 15px',
                  borderRadius: 999,
                  backgroundColor: 'rgba(229, 57, 53, 0.10)',
                  border: '1px solid rgba(229, 57, 53, 0.24)',
                  color: PALETTE.crimson,
                  fontSize: 17,
                  fontWeight: 700,
                }}
              >
                真机桌面实录
              </span>
            </div>
            <span style={{ fontSize: 20, fontWeight: 500, color: PALETTE.inkMuted }}>
              透明悬浮于真实桌面与备忘录之上，打字键鼠实时同步
            </span>
          </div>

          {/* Live Demo Phase Pill */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 11,
              padding: '11px 22px',
              borderRadius: 999,
              backgroundColor: isSwitchCue ? 'rgba(245, 158, 11, 0.14)' : 'rgba(15, 17, 23, 0.06)',
              border: `1.5px solid ${isSwitchCue ? 'rgba(245, 158, 11, 0.45)' : 'rgba(15, 17, 23, 0.12)'}`,
              boxShadow: isSwitchCue ? '0 8px 24px rgba(245, 158, 11, 0.18)' : 'none',
            }}
          >
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: '50%',
                backgroundColor: phaseColor,
                boxShadow: `0 0 ${8 + pulse * 8}px ${phaseColor}`,
              }}
            />
            <span
              style={{
                fontSize: 18,
                fontWeight: 700,
                color: PALETTE.inkDark,
                letterSpacing: '0.02em',
              }}
            >
              {phaseLabel}
            </span>
          </div>
        </div>
      )}

      {/* Massive Exact-16:9 Cinema Stage Playing Real macOS Desktop Recording */}
      {frame >= 60 && (
        <div
          style={{
            position: 'absolute',
            left: 168,
            top: 154,
            width: 1584,
            height: 891,
            borderRadius: 24,
            overflow: 'hidden',
            backgroundColor: '#05060A',
            border: '1.5px solid rgba(15, 17, 23, 0.22)',
            boxShadow: '0 32px 86px rgba(15, 17, 23, 0.22)',
            opacity: stageSpring,
            scale: `${0.96 + stageSpring * 0.04}`,
          }}
        >
          <Sequence from={60} durationInFrames={900}>
            <Video
              src={staticFile('footage/real-desktop-notes-demo.mp4')}
              trimBefore={78}
              playbackRate={1.185}
              muted
              objectFit="cover"
              style={{
                width: '100%',
                height: '100%',
                transformOrigin: '58% 52%',
                transform: `scale(${camScale})`,
              }}
            />
          </Sequence>

          {/* Subtle Bottom Playback Progress Bar */}
          <div
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: 4,
              backgroundColor: 'rgba(255, 255, 255, 0.14)',
              zIndex: 4,
            }}
          >
            <div
              style={{
                width: `${playbackProgress * 100}%`,
                height: '100%',
                background: `linear-gradient(90deg, ${PALETTE.coral} 0%, ${PALETTE.gold} 50%, ${PALETTE.amethyst} 100%)`,
              }}
            />
          </div>
        </div>
      )}

      {entryFlash > 0 && (
        <AbsoluteFill style={{ backgroundColor: '#FFFFFF', opacity: entryFlash, zIndex: 10 }} />
      )}
      {outroFade > 0 && (
        <AbsoluteFill style={{ backgroundColor: '#050507', opacity: outroFade, zIndex: 10 }} />
      )}
    </AbsoluteFill>
  );
};
