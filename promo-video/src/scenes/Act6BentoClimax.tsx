import React from 'react';
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { BeatBackground } from '../components/BeatBackground';
import { MenuScreen, RealFootage } from '../components/RealFootage';
import { FONT_DISPLAY, FONT_MONO, PALETTE, beatPulse } from '../beatMap';

export const Act6BentoClimax: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const pulse = beatPulse(frame, 7);
  const entryFlash = interpolate(frame, [0, 10], [0.88, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const headerSpring = spring({ frame, fps, config: { damping: 16, stiffness: 200 } });

  const cardAnim = (delay: number) => {
    const s = spring({
      frame: Math.max(0, frame - delay),
      fps,
      config: { damping: 14, stiffness: 230, mass: 0.78 },
    });
    const visible = frame >= delay;
    return {
      opacity: visible ? s : 0,
      scale: `${visible ? (0.9 + s * 0.1) * (1 + pulse * 0.01) : 0.9}`,
      translate: `0px ${visible ? (1 - s) * 24 : 24}px`,
    };
  };

  const outroDark = interpolate(frame, [224, 240], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill style={{ fontFamily: FONT_DISPLAY, overflow: 'hidden' }}>
      <BeatBackground theme="studioGray" globalFrameOffset={2160} />

      <AbsoluteFill
        style={{
          padding: '54px 100px 64px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            opacity: headerSpring,
            translate: `0px ${(1 - headerSpring) * 18}px`,
          }}
        >
          <div
            style={{
              fontSize: 60,
              fontWeight: 800,
              color: PALETTE.inkDark,
              letterSpacing: '-0.04em',
            }}
          >
            全功能实录 · 轻巧强悍
          </div>
          <div
            style={{
              fontFamily: FONT_DISPLAY,
              fontSize: 20,
              fontWeight: 700,
              letterSpacing: '0.16em',
              color: PALETTE.inkMuted,
            }}
          >
            真机界面 · 直播实录
          </div>
        </div>

        {/* 12-Column Bento Showcase: Real 3-Tab Floating Settings + Real Live Chroma Window + Platform Specs */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(12, 1fr)',
            gridTemplateRows: 'repeat(2, 396px)',
            gap: 24,
          }}
        >
          {/* Left Hero Bento Card (Span 6 cols, 2 rows = Full Height): REAL 3-Tab Floating Settings Panels */}
          <div
            style={{
              gridColumn: 'span 6',
              gridRow: 'span 2',
              borderRadius: 32,
              padding: '32px 34px 28px',
              background: 'linear-gradient(145deg, #0D0F16 0%, #171B28 100%)',
              color: '#FFFFFF',
              boxShadow: '0 26px 70px rgba(15, 17, 23, 0.18)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              overflow: 'hidden',
              ...cardAnim(0),
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 38, fontWeight: 800, letterSpacing: '-0.03em' }}>
                  三栏悬浮设置面板
                </div>
                <div style={{ fontSize: 20, color: PALETTE.silverText, marginTop: 4 }}>
                  外观 · 互动 · 系统，拖动滑块实时预览大小与透明度
                </div>
              </div>
              <span
                style={{
                  padding: '8px 16px',
                  borderRadius: 999,
                  backgroundColor: 'rgba(200, 245, 56, 0.16)',
                  color: '#C8F538',
                  fontFamily: FONT_DISPLAY,
                  fontSize: 16,
                  fontWeight: 700,
                }}
              >
                开箱即用
              </span>
            </div>

            {/* Three Real menu.html Screenshots Side-by-Side */}
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-end',
                justifyContent: 'center',
                gap: 20,
                paddingTop: 10,
              }}
            >
              <div style={{ translate: '0px 14px' }}>
                <MenuScreen tab="appearance" width={238} />
              </div>
              <div style={{ translate: '0px -6px' }}>
                <MenuScreen tab="interact" width={250} />
              </div>
              <div style={{ translate: '0px 14px' }}>
                <MenuScreen tab="system" width={238} />
              </div>
            </div>
          </div>

          {/* Top-Right Bento Card (Span 6 cols, 1 row): REAL Live Chroma Capture Window */}
          <div
            style={{
              gridColumn: 'span 6',
              borderRadius: 32,
              padding: '28px 34px',
              background: 'linear-gradient(145deg, #072019 0%, #0E3429 100%)',
              color: '#FFFFFF',
              boxShadow: '0 24px 60px rgba(6, 32, 25, 0.16)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 24,
              ...cardAnim(15),
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 370 }}>
              <div
                style={{
                  alignSelf: 'flex-start',
                  padding: '7px 15px',
                  borderRadius: 999,
                  backgroundColor: 'rgba(16, 185, 129, 0.2)',
                  border: `1px solid ${PALETTE.emerald}`,
                  color: '#34D399',
                  fontFamily: FONT_DISPLAY,
                  fontSize: 16,
                  fontWeight: 700,
                }}
              >
                OBS / 直播伴侣
              </div>
              <div style={{ fontSize: 38, fontWeight: 800, letterSpacing: '-0.03em', lineHeight: 1.15 }}>
                免抠像与直播幕布
              </div>
              <div style={{ fontSize: 20, color: '#A7F3D0', lineHeight: 1.45 }}>
                内置透明直播源，一键切换绿/蓝/品红幕布，开播零负担
              </div>
            </div>

            <div
              style={{
                borderRadius: 20,
                overflow: 'hidden',
                border: '1.5px solid rgba(255,255,255,0.22)',
                boxShadow: '0 18px 40px rgba(0,0,0,0.45)',
                flexShrink: 0,
              }}
            >
              <RealFootage clip="obs-live" width={316} dropShadow={false} />
            </div>
          </div>

          {/* Bottom-Middle Bento Card (Span 3 cols): Cross-Platform Coverage */}
          <div
            style={{
              gridColumn: 'span 3',
              borderRadius: 32,
              padding: 32,
              backgroundColor: '#FFFFFF',
              border: '1px solid rgba(15, 17, 23, 0.08)',
              boxShadow: '0 20px 50px rgba(15, 17, 23, 0.06)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              ...cardAnim(30),
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {['Windows', 'macOS', 'Linux', 'Android'].map((os, i) => (
                <span
                  key={os}
                  style={{
                    padding: '7px 13px',
                    borderRadius: 11,
                    backgroundColor: i === 0 ? PALETTE.coral : '#F3F4F6',
                    color: i === 0 ? '#FFFFFF' : PALETTE.inkDark,
                    fontFamily: FONT_MONO,
                    fontSize: 15,
                    fontWeight: 700,
                  }}
                >
                  {os}
                </span>
              ))}
            </div>

            <div>
              <div style={{ fontSize: 34, fontWeight: 800, color: PALETTE.inkDark, marginBottom: 6 }}>
                全平台畅玩
              </div>
              <div style={{ fontSize: 18, color: PALETTE.inkMuted, lineHeight: 1.45 }}>
                支持 Windows 7/10/11、macOS、Linux 与 Android
              </div>
            </div>
          </div>

          {/* Bottom-Right Bento Card (Span 3 cols): Performance & Auto-Update */}
          <div
            style={{
              gridColumn: 'span 3',
              borderRadius: 32,
              padding: 32,
              background: 'linear-gradient(145deg, #1E1315 0%, #110B0C 100%)',
              color: '#FFFFFF',
              boxShadow: '0 24px 60px rgba(15, 17, 23, 0.14)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              ...cardAnim(45),
            }}
          >
            <div
              style={{
                alignSelf: 'flex-start',
                padding: '7px 14px',
                borderRadius: 11,
                backgroundColor: 'rgba(245, 158, 11, 0.18)',
                color: '#FBBF24',
                fontFamily: FONT_DISPLAY,
                fontSize: 16,
                fontWeight: 700,
              }}
            >
              超低占用 · 一键升级
            </div>

            <div>
              <div style={{ fontSize: 34, fontWeight: 800, marginBottom: 6 }}>
                挂机省电 · 无感更新
              </div>
              <div style={{ fontSize: 18, color: '#D4D4D8', lineHeight: 1.45 }}>
                4 级智能休眠省电不抢游戏帧率，内置一键检查升级
              </div>
            </div>
          </div>
        </div>
      </AbsoluteFill>

      {entryFlash > 0 && (
        <AbsoluteFill style={{ backgroundColor: '#FFFFFF', opacity: entryFlash }} />
      )}
      {outroDark > 0 && (
        <AbsoluteFill style={{ backgroundColor: '#050507', opacity: outroDark }} />
      )}
    </AbsoluteFill>
  );
};
