import { GAME_CHARACTERS } from './gameCharacters';
import type { CatSkinConfig } from './catSkins';

export const BUILTIN_WEB_CATS: CatSkinConfig[] = GAME_CHARACTERS.map((ch) => ({
  id: ch.id,
  name: ch.name,
  emoji: ch.emoji,
  builtin: true,
  furColor: ch.swatchColor ?? ch.armStyle.leftSleeveTop,
  furSecondaryColor: ch.armStyle.rightSleeveTop,
  outlineColor: ch.armStyle.outlineColor,
  pattern: 'solid',
  eyeColorTop: ch.accentColor,
  accentColor: ch.accentColor,
  accentSideColor: ch.accentSideColor,
  armColor: ch.armStyle.rightSleeveTop,
  pawColor: ch.armStyle.handColor,
  spots: [],
}));
