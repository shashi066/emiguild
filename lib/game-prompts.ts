import { getMineEligibility } from './guess-36-bonuses';
import { prisma } from './prisma';
import { getBalloonTokenBalance } from './signal-relay';

export async function readBalloonBalance(userId: string, now: Date) {
  return getBalloonTokenBalance(userId, now).catch(error => {
    console.error('Balloon token lookup failed', error);
    return undefined;
  });
}

export async function getBalloonPrompt(userId: string, now: Date) {
  const balance = await readBalloonBalance(userId, now);
  const round = balance?.startedToday && await prisma.signalRelayRun.findFirst({
    where: { userId, status: 'ACTIVE', settlesAt: { gt: now } },
    select: { id: true },
  }).catch(error => { console.error('Balloon resume lookup failed', error); return null; });
  return { balloon: !!round || !!balance?.count, balloonActive: !!round };
}

export async function getExtraGamePrompts(userId: string, now: Date) {
  const [guess36, balloon, expedition] = await Promise.all([
    prisma.setting.findUnique({ where: { key: 'guess_36_mines_enabled' }, select: { value: true } })
      .then(async setting => setting?.value === 'true' && (await getMineEligibility(userId, now)).tokenCount > 0)
      .catch(error => {
        console.error('Guess 36 token lookup failed', error);
        return false;
      }),
    getBalloonPrompt(userId, now),
    prisma.guess36Entry.findFirst({
      where: { userId, gameMode: 'MINES', mineStatus: 'ACTIVE', mineExpiresAt: { gt: now } },
      select: { id: true },
    }).catch(error => { console.error('Guess 36 resume lookup failed', error); return null; }),
  ]);
  return {
    guess36: !!expedition || guess36, guess36Active: !!expedition,
    ...balloon,
  };
}
