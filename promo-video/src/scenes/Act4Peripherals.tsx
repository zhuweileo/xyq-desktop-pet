import React from 'react';
import {
  AbsoluteFill,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { BeatBackground } from '../components/BeatBackground';
import { FootageClipName, RealFootage } from '../components/RealFootage';
import { FONT_DISPLAY, FONT_MONO, PALETTE, beatPulse } from '../beatMap';

const LAYOUT_PILLS = ['65%', '98 键', '108 键', 'MacBook'] as const;

const PERIPHERAL_CARDS: Array<{
  idx: number;
  tag: string;
  title: string;
  desc: string;
  clip: FootageClipName;
  accent: string;
}> = [
  {
    idx: 0,
    tag: '多指触控',
    title: '多点触控板',
    desc: '轻扫点击实时跟随，指尖滑动轨迹与涟漪一目了然',
    clip: 'peripheral-trackpad',
    accent: PALETTE.cyan,
  },
  {
    idx: 1,
    tag: '手绘数位板',
    title: '数位板与压感笔',
    desc: '切换手绘板自动切笔，流畅勾勒每一笔轨迹',
    clip: 'peripheral-tablet',
    accent: PALETTE.coral,
  },
  {
    idx: 2,
    tag: '主机游戏手柄',
    title: '全协议游戏手柄',
    desc: 'Xbox · PS5 · Switch 手柄双摇杆与按键实时同步',
    clip: 'peripheral-gamepad',
    accent: PALETTE.amethyst,
  },
];

const KeyboardLayoutsSegment: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pulse = beatPulse(frame, 6);
  const enter = spring({ frame, fps, config: { damping: 16, stiffness: 180 } });

  // 96 capture frames @ 30fps distributed across 180 Remotion frames @ 60fps -> exact switch at f 0, 45, 90, 135
  const activeLayoutIdx = Math.min(3, Math.floor(frame / 45));

  return (
    <AbsoluteFill style={{ fontFamily: FONT_DISPLAY, overflow: 'hidden' }}>
      <BeatBackground
        theme="obsidian"
        accentColor="rgba(56, 189, 248, 0.22)"
        secondaryColor="rgba(255, 90, 54, 0.18)"
        globalFrameOffset={1560}
      />

      <div
        style={{
          position: 'absolute',
          top: 72,
          left: 110,
          right: 110,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          opacity: enter,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <span
            style={{
              fontFamily: FONT_DISPLAY,
              fontSize: 19,
              fontWeight: 700,
              letterSpacing: '0.18em',
              color: PALETTE.cyan,
            }}
          >
            四套键盘外观 · 实机切换
          </span>
          <span
            style={{
              fontSize: 64,
              fontWeight: 800,
              color: '#FFFFFF',
              letterSpacing: '-0.035em',
            }}
          >
            四套键盘布局 · 一键真机切换
          </span>
        </div>

        <div
          style={{
            display: 'flex',
            gap: 10,
            padding: 8,
            borderRadius: 20,
            backgroundColor: 'rgba(255,255,255,0.06)',
            border: '1px solid rgba(255,255,255,0.12)',
          }}
        >
          {LAYOUT_PILLS.map((label, idx) => {
            const isAct = idx === activeLayoutIdx;
            return (
              <div
                key={label}
                style={{
                  padding: '12px 24px',
                  borderRadius: 14,
                  backgroundColor: isAct ? '#FFFFFF' : 'transparent',
                  color: isAct ? '#0B0C10' : '#9CA3AF',
                  fontFamily: FONT_MONO,
                  fontSize: 22,
                  fontWeight: 700,
                  scale: isAct ? `${1 + pulse * 0.04}` : '1',
                }}
              >
                {label}
              </div>
            );
          })}
        </div>
      </div>

      {/* Centered Large 2x Real Capture Stage */}
      <AbsoluteFill
        style={{
          paddingTop: 155,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            height: 700,
            padding: '0 64px 28px',
            borderRadius: 40,
            overflow: 'hidden',
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
            background: 'radial-gradient(ellipse at center, rgba(255,255,255,0.06) 0%, rgba(255,255,255,0.015) 100%)',
            border: '1px solid rgba(255,255,255,0.10)',
            scale: `${0.94 + enter * 0.06}`,
          }}
        >
          <RealFootage clip="keyboards-switch" width={960} playbackRate={96 / 90} loop={false} />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const PeripheralsTrioSegment: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pulse = beatPulse(frame, 6);
  const headerSpring = spring({ frame, fps, config: { damping: 16, stiffness: 180 } });
  const focusIdx = frame < 45 ? 0 : frame < 90 ? 1 : frame < 135 ? 2 : -1;

  return (
    <AbsoluteFill style={{ fontFamily: FONT_DISPLAY, overflow: 'hidden' }}>
      <BeatBackground
        theme="obsidian"
        accentColor="rgba(56, 189, 248, 0.22)"
        secondaryColor="rgba(155, 89, 232, 0.20)"
        globalFrameOffset={1740}
      />

      <AbsoluteFill
        style={{
          padding: '74px 100px 64px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            opacity: headerSpring,
            translate: `0px ${(1 - headerSpring) * 24}px`,
          }}
        >
          <span
            style={{
              fontFamily: FONT_DISPLAY,
              fontSize: 20,
              fontWeight: 700,
              letterSpacing: '0.2em',
              color: PALETTE.cyan,
            }}
          >
            全外设实机同步
          </span>
          <div
            style={{
              fontSize: 70,
              fontWeight: 800,
              color: '#FFFFFF',
              letterSpacing: '-0.035em',
            }}
          >
            触控板 · 数位板 · 游戏手柄
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: 30,
            height: 700,
          }}
        >
          {PERIPHERAL_CARDS.map((card) => {
            const cSpring = spring({
              frame: Math.max(0, frame - card.idx * 8),
              fps,
              config: { damping: 16, stiffness: 190 },
            });
            const isSpotlight = focusIdx === card.idx || focusIdx === -1;
            const scaleBoost = focusIdx === card.idx ? 1.025 + pulse * 0.015 : 1 + pulse * 0.006;

            return (
              <div
                key={card.tag}
                style={{
                  borderRadius: 34,
                  padding: '22px 32px 32px',
                  background: 'linear-gradient(180deg, rgba(255,255,255,0.075) 0%, rgba(255,255,255,0.025) 100%)',
                  border: `1.5px solid ${isSpotlight ? `${card.accent}88` : 'rgba(255,255,255,0.10)'}`,
                  boxShadow: isSpotlight ? `0 30px 70px ${card.accent}22` : 'none',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  opacity: interpolate(cSpring, [0, 1], [0, isSpotlight ? 1 : 0.62]),
                  scale: `${(0.92 + cSpring * 0.08) * scaleBoost}`,
                }}
              >
                <div
                  style={{
                    width: '100%',
                    height: 455,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <RealFootage clip={card.clip} width={425} />
                </div>

                <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <span
                    style={{
                      fontFamily: FONT_DISPLAY,
                      fontSize: 17,
                      fontWeight: 700,
                      letterSpacing: '0.16em',
                      color: card.accent,
                    }}
                  >
                    {card.tag}
                  </span>
                  <div style={{ fontSize: 38, fontWeight: 800, color: '#FFFFFF', letterSpacing: '-0.02em' }}>
                    {card.title}
                  </div>
                  <div style={{ fontSize: 20, color: PALETTE.silverText, lineHeight: 1.45 }}>
                    {card.desc}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

export const Act4Peripherals: React.FC = () => {
  return (
    <AbsoluteFill>
      <Sequence from={0} durationInFrames={180}>
        <KeyboardLayoutsSegment />
      </Sequence>
      <Sequence from={180} durationInFrames={180}>
        <PeripheralsTrioSegment />
      </Sequence>
    </AbsoluteFill>
  );
};
