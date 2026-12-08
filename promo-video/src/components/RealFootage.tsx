import React from 'react';
import { Img, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import manifest from '../../public/footage/manifest.json';

export type FootageClipName = keyof typeof manifest.clips;
export type MenuTabName = 'appearance' | 'interact' | 'system';

type RealFootageProps = {
  readonly clip: FootageClipName;
  readonly width?: number;
  readonly startOffset?: number;
  readonly loop?: boolean;
  readonly playbackRate?: number;
  readonly dropShadow?: boolean;
  readonly style?: React.CSSProperties;
};

export const RealFootage: React.FC<RealFootageProps> = ({
  clip,
  width,
  startOffset = 0,
  loop = true,
  playbackRate = 1,
  dropShadow = true,
  style,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const meta = manifest.clips[clip];

  const rawIdx = Math.floor((Math.max(0, frame) * meta.fps * playbackRate) / fps) + startOffset;
  const idx = loop
    ? ((rawIdx % meta.frameCount) + meta.frameCount) % meta.frameCount
    : Math.min(meta.frameCount - 1, Math.max(0, rawIdx));

  const targetWidth = width ?? meta.width;
  const targetHeight = Math.round((targetWidth * meta.height) / meta.width);

  return (
    <Img
      src={staticFile(`footage/${clip}/f_${String(idx).padStart(4, '0')}.webp`)}
      style={{
        width: targetWidth,
        height: targetHeight,
        objectFit: 'contain',
        display: 'block',
        filter: dropShadow ? 'drop-shadow(0 28px 48px rgba(0, 0, 0, 0.45))' : undefined,
        ...style,
      }}
    />
  );
};

type MenuScreenProps = {
  readonly tab: MenuTabName;
  readonly width?: number;
  readonly style?: React.CSSProperties;
};

export const MenuScreen: React.FC<MenuScreenProps> = ({ tab, width = 298, style }) => {
  const height = Math.round((width * 608) / 298);
  return (
    <Img
      src={staticFile(`footage/menu/${tab}.webp`)}
      style={{
        width,
        height,
        borderRadius: Math.round((width / 298) * 14),
        objectFit: 'contain',
        display: 'block',
        boxShadow: '0 28px 64px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.12)',
        ...style,
      }}
    />
  );
};
