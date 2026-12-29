import { prisma } from './prisma';
import { BALLOON_INSTAGRAM_KEY, GUESS_INSTAGRAM_KEY, gameInstagramLink } from './game-instagram';

export async function loadGameInstagram(key: typeof BALLOON_INSTAGRAM_KEY | typeof GUESS_INSTAGRAM_KEY) {
  try {
    const setting = await prisma.setting.findUnique({ where: { key }, select: { value: true } });
    return gameInstagramLink(setting?.value);
  } catch {
    return gameInstagramLink();
  }
}
