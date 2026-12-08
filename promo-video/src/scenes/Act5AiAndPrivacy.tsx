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
import { MenuScreen, RealFootage } from '../components/RealFootage';
import { FONT_DISPLAY, PALETTE, beatPulse } from '../beatMap';

const GameSafetySegment: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pulse = beatPulse(frame, 6);
  const enter = spring({ frame, fps, config: { damping: 16, stiffness: 190 } });

  return (
    <AbsoluteFill style={{ fontFamily: FONT_DISPLAY, overflow: 'hidden' }}>
      <BeatBackground
        theme="obsidian"
        accentColor="rgba(56, 189, 248, 0.24)"
        secondaryColor="rgba(255, 90, 54, 0.16)"
        globalFrameOffset={1920}
      />

      <AbsoluteFill
        style={{
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 96px',
        }}
      >
        {/* Left: Real System Safety Settings + Live Gaming Pet Showcase */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 24,
            opacity: enter,
            scale: `${0.93 + enter * 0.07 + pulse * 0.01}`,
          }}
        >
          <MenuScreen tab="system" width={256} />
          <RealFootage clip="jianxiake-gaming" width={500} startOffset={6} playbackRate={75 / 60} loop={false} />
        </div>

        {/* Right Editorial Copy */}
        <div
          style={{
            width: 800,
            display: 'flex',
            flexDirection: 'column',
            gap: 24,
            opacity: enter,
            translate: `${(1 - enter) * 40}px 0px`,
          }}
        >
          <div
            style={{
              alignSelf: 'flex-start',
              padding: '9px 22px',
              borderRadius: 999,
              backgroundColor: 'rgba(56, 189, 248, 0.14)',
              border: '1px solid rgba(56, 189, 248, 0.36)',
              color: PALETTE.cyan,
              fontFamily: FONT_DISPLAY,
              fontSize: 19,
              fontWeight: 700,
              letterSpacing: '0.14em',
            }}
          >
            游戏安全守护 · 零干扰陪伴
          </div>

          <div
            style={{
              fontSize: 88,
              fontWeight: 800,
              color: '#FFFFFF',
              letterSpacing: '-0.04em',
              lineHeight: 1.08,
            }}
          >
            打本不误触
            <br />
            <span style={{ color: PALETTE.cyan }}>安全零干扰</span>
          </div>

          <div
            style={{
              fontSize: 27,
              color: PALETTE.silverText,
              lineHeight: 1.5,
            }}
          >
            支持鼠标穿透锁定与全屏游戏自动退让，仅本地只读监听，随时快捷键一键暂停隐藏。
          </div>

          <div style={{ display: 'flex', gap: 14, marginTop: 8 }}>
            {['鼠标穿透防误点', '全屏自动退让', '防反作弊一键暂停'].map((chip) => (
              <div
                key={chip}
                style={{
                  padding: '10px 20px',
                  borderRadius: 14,
                  backgroundColor: 'rgba(255,255,255,0.06)',
                  border: '1px solid rgba(255,255,255,0.12)',
                  color: '#F4F4F5',
                  fontSize: 19,
                  fontWeight: 600,
                }}
              >
                {chip}
              </div>
            ))}
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const PrivacyGuardSegment: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pulse = beatPulse(frame, 6);
  const enter = spring({ frame, fps, config: { damping: 15, stiffness: 200 } });
  const riserWhite = interpolate(frame, [96, 120], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill style={{ fontFamily: FONT_DISPLAY, overflow: 'hidden' }}>
      <BeatBackground theme="emerald" globalFrameOffset={2040} />

      <AbsoluteFill
        style={{
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 110px',
          scale: `${1 + riserWhite * 0.06}`,
        }}
      >
        {/* Left: Real Privacy Shield Capture inside Glowing Emerald Halo */}
        <div
          style={{
            position: 'relative',
            width: 680,
            height: 680,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <div
            style={{
              position: 'absolute',
              width: 590,
              height: 590,
              borderRadius: '50%',
              border: `2.5px solid ${PALETTE.emerald}`,
              boxShadow: `0 0 60px ${PALETTE.emerald}44, inset 0 0 60px ${PALETTE.emerald}22`,
              scale: `${0.94 + enter * 0.06 + pulse * 0.04}`,
            }}
          />
          <RealFootage clip="privacy-guard" width={670} startOffset={8} loop={false} />
        </div>

        {/* Right Editorial Copy */}
        <div
          style={{
            width: 820,
            display: 'flex',
            flexDirection: 'column',
            gap: 26,
            opacity: enter,
            translate: `${(1 - enter) * 45}px 0px`,
          }}
        >
          <div
            style={{
              alignSelf: 'flex-start',
              padding: '9px 22px',
              borderRadius: 999,
              backgroundColor: 'rgba(16, 185, 129, 0.16)',
              border: '1px solid rgba(16, 185, 129, 0.45)',
              color: '#34D399',
              fontFamily: FONT_DISPLAY,
              fontSize: 19,
              fontWeight: 700,
              letterSpacing: '0.14em',
            }}
          >
            账号隐私守护 · 非礼勿视
          </div>

          <div
            style={{
              fontSize: 88,
              fontWeight: 800,
              color: '#FFFFFF',
              letterSpacing: '-0.04em',
              lineHeight: 1.08,
            }}
          >
            输密码自动闭眼
            <br />
            <span style={{ color: PALETTE.emerald }}>账号安全守护</span>
          </div>

          <div
            style={{
              fontSize: 26,
              color: PALETTE.silverText,
              lineHeight: 1.5,
            }}
          >
            登录游戏、输入密码或将军令时自动闭眼遮挡键位，纯本地离线运行，绝不记录或上传任何按键。
          </div>

          <div style={{ display: 'flex', gap: 14 }}>
            {['密码框自动识别', '纯本地零上传', '输完瞬间恢复'].map((chip) => (
              <div
                key={chip}
                style={{
                  padding: '10px 20px',
                  borderRadius: 14,
                  backgroundColor: 'rgba(16, 185, 129, 0.12)',
                  border: '1px solid rgba(16, 185, 129, 0.32)',
                  color: '#A7F3D0',
                  fontSize: 19,
                  fontWeight: 600,
                }}
              >
                {chip}
              </div>
            ))}
          </div>
        </div>
      </AbsoluteFill>

      {riserWhite > 0 && (
        <AbsoluteFill style={{ backgroundColor: '#F5F5F7', opacity: riserWhite }} />
      )}
    </AbsoluteFill>
  );
};

export const Act5AiAndPrivacy: React.FC = () => {
  return (
    <AbsoluteFill>
      <Sequence from={0} durationInFrames={120}>
        <GameSafetySegment />
      </Sequence>
      <Sequence from={120} durationInFrames={120}>
        <PrivacyGuardSegment />
      </Sequence>
    </AbsoluteFill>
  );
};
