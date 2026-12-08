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
import { FONT_DISPLAY, PALETTE, beatPulse } from '../beatMap';

const MONTAGE_CARDS: Array<{
  clip: FootageClipName;
  label: string;
  en: string;
  bg: string;
  fg: string;
  accent: string;
}> = [
  { clip: 'emo-happy', label: '开心', en: 'HAPPY', bg: '#09060B', fg: '#FFFFFF', accent: PALETTE.coral },
  { clip: 'emo-love', label: '心动', en: 'LOVE', bg: '#FAF8F5', fg: '#0F1117', accent: '#EC4899' },
  { clip: 'emo-angry', label: '生气', en: 'ANGRY', bg: '#140709', fg: '#FFFFFF', accent: PALETTE.crimson },
  { clip: 'emo-dizzy', label: '眩晕', en: 'DIZZY', bg: '#070E17', fg: '#FFFFFF', accent: PALETTE.cyan },
  { clip: 'emo-curious', label: '好奇', en: 'CURIOUS', bg: '#0F0B1A', fg: '#FFFFFF', accent: PALETTE.gold },
  { clip: 'emo-shy', label: '害羞', en: 'SHY', bg: '#FAF8F5', fg: '#0F1117', accent: PALETTE.amethyst },
];

const JianxiakeSegment: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pulse = beatPulse(frame, 6);
  const enter = spring({ frame, fps, config: { damping: 16, stiffness: 170 } });

  return (
    <AbsoluteFill style={{ fontFamily: FONT_DISPLAY, overflow: 'hidden' }}>
      <BeatBackground theme="crimson" globalFrameOffset={1200} />

      <div
        style={{
          position: 'absolute',
          right: 40,
          top: 80,
          fontSize: 320,
          fontWeight: 900,
          color: 'rgba(255, 255, 255, 0.035)',
          letterSpacing: '-0.05em',
          lineHeight: 1,
          pointerEvents: 'none',
          translate: `${(1 - enter) * 60}px 0px`,
        }}
      >
        剑侠客
      </div>

      <AbsoluteFill
        style={{
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 110px',
        }}
      >
        <div
          style={{
            width: 760,
            display: 'flex',
            flexDirection: 'column',
            gap: 22,
            opacity: enter,
            translate: `${(1 - enter) * -50}px 0px`,
          }}
        >
          <div
            style={{
              alignSelf: 'flex-start',
              padding: '8px 20px',
              borderRadius: 999,
              backgroundColor: 'rgba(229, 57, 53, 0.16)',
              border: '1px solid rgba(229, 57, 53, 0.45)',
              color: '#FF7875',
              fontFamily: FONT_DISPLAY,
              fontSize: 19,
              fontWeight: 700,
              letterSpacing: '0.14em',
            }}
          >
            01 / 剑侠客 · 实机实录
          </div>

          <div
            style={{
              fontSize: 90,
              fontWeight: 800,
              color: '#FFFFFF',
              letterSpacing: '-0.04em',
              lineHeight: 1.08,
            }}
          >
            赤发少年
            <br />
            <span style={{ color: PALETTE.coral }}>落键生风</span>
          </div>

          <div
            style={{
              fontSize: 27,
              color: PALETTE.silverText,
              lineHeight: 1.5,
              fontWeight: 500,
            }}
          >
            每一次出招与点击，双臂敲键、按键气泡与光波实时同步响应。
          </div>

          <div style={{ display: 'flex', gap: 14, marginTop: 10 }}>
            {['丝滑物理跟手', '按键光波气泡', '键鼠同步响应'].map((tag) => (
              <div
                key={tag}
                style={{
                  padding: '10px 18px',
                  borderRadius: 14,
                  backgroundColor: 'rgba(255,255,255,0.06)',
                  border: '1px solid rgba(255,255,255,0.12)',
                  color: '#E4E4E7',
                  fontSize: 19,
                  fontWeight: 600,
                }}
              >
                {tag}
              </div>
            ))}
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            scale: `${0.9 + enter * 0.1 + pulse * 0.018}`,
          }}
        >
          <RealFootage clip="jianxiake-typing" width={740} />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const GujinglingSegment: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pulse = beatPulse(frame, 6);
  const enter = spring({ frame, fps, config: { damping: 15, stiffness: 200 } });

  return (
    <AbsoluteFill style={{ fontFamily: FONT_DISPLAY, overflow: 'hidden' }}>
      <BeatBackground theme="amethyst" globalFrameOffset={1365} />

      <div
        style={{
          position: 'absolute',
          left: 50,
          top: 80,
          fontSize: 320,
          fontWeight: 900,
          color: 'rgba(255, 255, 255, 0.035)',
          letterSpacing: '-0.05em',
          lineHeight: 1,
          pointerEvents: 'none',
        }}
      >
        骨精灵
      </div>

      <AbsoluteFill
        style={{
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 110px',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            scale: `${0.9 + enter * 0.1 + pulse * 0.02}`,
          }}
        >
          <RealFootage clip="gujingling-macbook" width={740} startOffset={20} />
        </div>

        <div
          style={{
            width: 760,
            display: 'flex',
            flexDirection: 'column',
            gap: 22,
            opacity: enter,
            translate: `${(1 - enter) * 50}px 0px`,
          }}
        >
          <div
            style={{
              alignSelf: 'flex-start',
              padding: '8px 20px',
              borderRadius: 999,
              backgroundColor: 'rgba(155, 89, 232, 0.18)',
              border: '1px solid rgba(155, 89, 232, 0.48)',
              color: '#D8B4FE',
              fontFamily: FONT_DISPLAY,
              fontSize: 19,
              fontWeight: 700,
              letterSpacing: '0.14em',
            }}
          >
            02 / 骨精灵 · 实机实录
          </div>

          <div
            style={{
              fontSize: 90,
              fontWeight: 800,
              color: '#FFFFFF',
              letterSpacing: '-0.04em',
              lineHeight: 1.08,
            }}
          >
            灵动随行
            <br />
            <span style={{ color: '#C084FC' }}>甜度拉满</span>
          </div>

          <div
            style={{
              fontSize: 27,
              color: PALETTE.silverText,
              lineHeight: 1.5,
              fontWeight: 500,
            }}
          >
            MacBook 银白键帽实时高亮，摸头比心与细腻微表情一触即发。
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const EmotionStrobeSegment: React.FC = () => {
  const frame = useCurrentFrame();
  const cardIdx = Math.min(5, Math.floor(frame / 15));
  const local = frame % 15;
  const card = MONTAGE_CARDS[cardIdx];
  const cardPop = interpolate(local, [0, 7], [1.08, 1.0], { extrapolateRight: 'clamp' });
  const isLight = card.bg === '#FAF8F5';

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
          background: `radial-gradient(circle at center, ${card.accent}36 0%, transparent 62%)`,
        }}
      />

      <div
        style={{
          position: 'absolute',
          fontSize: 360,
          fontWeight: 900,
          color: card.fg,
          opacity: 0.08,
          letterSpacing: '-0.05em',
          scale: `${cardPop * 1.04}`,
        }}
      >
        {card.label}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 64,
          scale: `${cardPop}`,
        }}
      >
        <RealFootage
          clip={card.clip}
          width={620}
          startOffset={4}
          dropShadow={!isLight}
        />

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <span
            style={{
              fontFamily: FONT_DISPLAY,
              fontSize: 22,
              fontWeight: 700,
              letterSpacing: '0.18em',
              color: card.accent,
            }}
          >
            真实微表情 · {card.en}
          </span>
          <span
            style={{
              fontSize: 132,
              fontWeight: 800,
              color: card.fg,
              letterSpacing: '-0.04em',
              lineHeight: 1,
            }}
          >
            {card.label}
          </span>
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const Act3DualHeroes: React.FC = () => {
  return (
    <AbsoluteFill>
      <Sequence from={0} durationInFrames={165}>
        <JianxiakeSegment />
      </Sequence>
      <Sequence from={165} durationInFrames={105}>
        <GujinglingSegment />
      </Sequence>
      <Sequence from={270} durationInFrames={90}>
        <EmotionStrobeSegment />
      </Sequence>
    </AbsoluteFill>
  );
};
