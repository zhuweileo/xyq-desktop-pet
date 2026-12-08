import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { beatPulse, PALETTE } from '../beatMap';

type BeatBackgroundProps = {
  readonly theme: 'obsidian' | 'pearl' | 'studioGray' | 'crimson' | 'amethyst' | 'emerald';
  readonly accentColor?: string;
  readonly secondaryColor?: string;
  readonly gridOpacity?: number;
  readonly beatGlow?: number;
  readonly globalFrameOffset?: number;
};

const BG_THEMES: Record<BeatBackgroundProps['theme'], { base: string; glow1: string; glow2: string; grid: string }> = {
  obsidian: {
    base: '#050507',
    glow1: 'rgba(255, 90, 54, 0.22)',
    glow2: 'rgba(56, 189, 248, 0.14)',
    grid: 'rgba(255, 255, 255, 0.045)',
  },
  pearl: {
    base: '#FAF8F5',
    glow1: 'rgba(255, 118, 82, 0.18)',
    glow2: 'rgba(245, 158, 11, 0.12)',
    grid: 'rgba(15, 17, 23, 0.045)',
  },
  studioGray: {
    base: '#F5F5F7',
    glow1: 'rgba(56, 189, 248, 0.13)',
    glow2: 'rgba(155, 89, 232, 0.10)',
    grid: 'rgba(15, 17, 23, 0.035)',
  },
  crimson: {
    base: '#09060B',
    glow1: 'rgba(229, 57, 53, 0.28)',
    glow2: 'rgba(59, 105, 192, 0.22)',
    grid: 'rgba(255, 255, 255, 0.04)',
  },
  amethyst: {
    base: '#0A0612',
    glow1: 'rgba(155, 89, 232, 0.30)',
    glow2: 'rgba(244, 114, 182, 0.18)',
    grid: 'rgba(255, 255, 255, 0.04)',
  },
  emerald: {
    base: '#050B0A',
    glow1: 'rgba(16, 185, 129, 0.24)',
    glow2: 'rgba(56, 189, 248, 0.16)',
    grid: 'rgba(255, 255, 255, 0.04)',
  },
};

export const BeatBackground: React.FC<BeatBackgroundProps> = ({
  theme,
  accentColor,
  secondaryColor,
  gridOpacity = 1,
  beatGlow = 1,
  globalFrameOffset = 0,
}) => {
  const frame = useCurrentFrame();
  const pulse = beatPulse(frame + globalFrameOffset, 8) * beatGlow;
  const spec = BG_THEMES[theme];
  const g1 = accentColor ?? spec.glow1;
  const g2 = secondaryColor ?? spec.glow2;
  const isDark = theme !== 'pearl' && theme !== 'studioGray';

  return (
    <AbsoluteFill
      style={{
        backgroundColor: spec.base,
        overflow: 'hidden',
      }}
    >
      {/* Primary studio radial aura breathing with beat */}
      <div
        style={{
          position: 'absolute',
          inset: '-18%',
          background: `radial-gradient(circle at 50% 44%, ${g1} 0%, transparent 56%)`,
          opacity: 0.68 + pulse * 0.32,
          scale: `${1 + pulse * 0.045}`,
        }}
      />

      {/* Secondary asymmetric studio rim */}
      <div
        style={{
          position: 'absolute',
          inset: '-15%',
          background: `radial-gradient(circle at 82% 76%, ${g2} 0%, transparent 52%)`,
          opacity: 0.65 + pulse * 0.25,
        }}
      />

      {/* Precision subtle architectural grid */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          opacity: gridOpacity,
          backgroundImage: `radial-gradient(${spec.grid} 1.25px, transparent 1.25px)`,
          backgroundSize: '36px 36px',
        }}
      />

      {/* Soft cinematic vignette */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: isDark
            ? `radial-gradient(ellipse at center, transparent 52%, rgba(0,0,0,0.62) 100%)`
            : `radial-gradient(ellipse at center, transparent 60%, rgba(15,17,23,0.065) 100%)`,
        }}
      />

      {/* Subtle hairline top/bottom studio keyline on beat */}
      {isDark && (
        <div
          style={{
            position: 'absolute',
            left: '12%',
            right: '12%',
            bottom: 0,
            height: 2,
            background: `linear-gradient(90deg, transparent, ${PALETTE.silverText}, transparent)`,
            opacity: 0.08 + pulse * 0.16,
          }}
        />
      )}
    </AbsoluteFill>
  );
};
