/** 皮肤 id。图形在 media/skins.js，两边要一起改。 */
export const SKIN_IDS = [
  'luna',
  'prism',
  'grid',
  'frost',
  'terra',
  'paper0',
  'block',
  'duo',
  'track',
  'capsule',
  'antenna',
  'module',
  'clown',
  'dory',
  'jelly',
  'turtle',
  'whale',
  'bubbles',
  'coral',
  'starfish',
  'crt',
  'cassette',
  'floppy',
  'dial',
  'pixel',
  'fold',
  'layers',
  'cutout',
  'sticky',
  'box',
  'saturn',
  'moon',
  'comet',
  'constellation',
  'aurora',
] as const;

export const PERSONAL_SKIN = 'snow';

export type PetSkin = (typeof SKIN_IDS)[number] | typeof PERSONAL_SKIN;

const SKIN_SET = new Set<string>(SKIN_IDS);

/** 旧版 a–j。启动时写成新 id，避免已经选过的机器人回到默认。 */
export const LEGACY_SKIN: Record<string, PetSkin> = {
  a: 'capsule',
  b: 'luna',
  c: 'capsule',
  d: 'fold',
  e: 'duo',
  f: 'constellation',
  g: 'clown',
  h: 'dory',
  i: 'whale',
  j: 'jelly',
};

export const DEFAULT_SKIN: PetSkin = 'capsule';

export function resolveSkin(value: unknown, personal = false): PetSkin | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  if (SKIN_SET.has(value)) {
    return value as PetSkin;
  }
  if (personal && value === PERSONAL_SKIN) {
    return PERSONAL_SKIN;
  }
  return LEGACY_SKIN[value];
}
