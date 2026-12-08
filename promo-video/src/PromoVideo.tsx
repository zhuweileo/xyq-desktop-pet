import React from 'react';
import { Audio } from '@remotion/media';
import { AbsoluteFill, Sequence, staticFile, useCurrentFrame } from 'remotion';
import { SCENES } from './beatMap';
import { Act1Hook } from './scenes/Act1Hook';
import { Act2BrandReveal } from './scenes/Act2BrandReveal';
import { Act3DualHeroes } from './scenes/Act3DualHeroes';
import { Act4Peripherals } from './scenes/Act4Peripherals';
import { Act5AiAndPrivacy } from './scenes/Act5AiAndPrivacy';
import { Act6BentoClimax } from './scenes/Act6BentoClimax';
import { Act7Finale } from './scenes/Act7Finale';

const DROP_FRAMES = [
  SCENES.ACT2_BRAND.from,
  SCENES.ACT3_HEROES.from,
  SCENES.ACT4_PERIPHERALS.from,
  SCENES.ACT6_BENTO.from,
  SCENES.ACT7_FINALE.from,
] as const;

const DropPulseOverlay: React.FC = () => {
  const frame = useCurrentFrame();
  let flash = 0;
  for (const df of DROP_FRAMES) {
    const age = frame - df;
    if (age >= 0 && age < 8) {
      flash = Math.max(flash, Math.exp(-age / 2.2) * 0.22);
    }
  }
  if (flash <= 0.005) return null;
  return (
    <AbsoluteFill
      style={{
        backgroundColor: '#FFFFFF',
        opacity: flash,
        pointerEvents: 'none',
      }}
    />
  );
};

export const PromoVideo: React.FC = () => {
  return (
    <AbsoluteFill style={{ backgroundColor: '#050507' }}>
      <Audio src={staticFile('audio/soundtrack.mp3')} />

      <Sequence from={SCENES.ACT1_HOOK.from} durationInFrames={SCENES.ACT1_HOOK.durationInFrames}>
        <Act1Hook />
      </Sequence>

      <Sequence from={SCENES.ACT2_BRAND.from} durationInFrames={SCENES.ACT2_BRAND.durationInFrames}>
        <Act2BrandReveal />
      </Sequence>

      <Sequence from={SCENES.ACT3_HEROES.from} durationInFrames={SCENES.ACT3_HEROES.durationInFrames}>
        <Act3DualHeroes />
      </Sequence>

      <Sequence
        from={SCENES.ACT4_PERIPHERALS.from}
        durationInFrames={SCENES.ACT4_PERIPHERALS.durationInFrames}
      >
        <Act4Peripherals />
      </Sequence>

      <Sequence from={SCENES.ACT5_AI_PRIVACY.from} durationInFrames={SCENES.ACT5_AI_PRIVACY.durationInFrames}>
        <Act5AiAndPrivacy />
      </Sequence>

      <Sequence from={SCENES.ACT6_BENTO.from} durationInFrames={SCENES.ACT6_BENTO.durationInFrames}>
        <Act6BentoClimax />
      </Sequence>

      <Sequence from={SCENES.ACT7_FINALE.from} durationInFrames={SCENES.ACT7_FINALE.durationInFrames}>
        <Act7Finale />
      </Sequence>

      <DropPulseOverlay />
    </AbsoluteFill>
  );
};
