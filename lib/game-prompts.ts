import { getForgeAvailability } from './armory';
import { getMineEligibility } from './guess-36-bonuses';
import { prisma } from './prisma';
import { getBalloonTokenBalance, isBalloonPumpOpen } from './signal-relay';

export async function readBalloonBalance(userId: string, now: Date) {
  return getBalloonTokenBalance(userId, now).catch(error => {
    console.error('Balloon token lookup failed', error);
    return undefined;
  });
}

export async function getBalloonPrompt(userId: string, now: Date, open: Promise<boolean> = isBalloonPumpOpen()) {
  const [balance, canStart] = await Promise.all([
    readBalloonBalance(userId, now),
    open.catch(error => { console.error('Balloon Pump status lookup failed', error); return false; }),
  ]);
  const round = balance?.startedToday && await prisma.signalRelayRun.findFirst({
    where: { userId, status: 'ACTIVE', settlesAt: { gt: now } },
    select: { id: true },
  }).catch(error => { console.error('Balloon resume lookup failed', error); return null; });
  // While paused, only an open round is worth resuming; unused tokens cannot start one.
  return { balloon: !!round || (canStart && !!balance?.count), balloonActive: !!round };
}

export async function getExtraGamePrompts(userId: string, now: Date, settings: Promise<Record<string, string>>, balloonOpen?: Promise<boolean>) {
  const [guess36, balloon, expedition, forge] = await Promise.all([
    settings
      .then(async config => config.guess_36_mines_enabled === 'true' && (await getMineEligibility(userId, now)).tokenCount > 0)
      .catch(error => {
        console.error('Guess 36 token lookup failed', error);
        return false;
      }),
    getBalloonPrompt(userId, now, balloonOpen),
    prisma.guess36Entry.findFirst({
      where: { userId, gameMode: 'MINES', mineStatus: 'ACTIVE', mineExpiresAt: { gt: now } },
      select: { id: true },
    }).catch(error => { console.error('Guess 36 resume lookup failed', error); return null; }),
    settings.then(config => config.armory_enabled === 'false' ? null : getForgeAvailability(userId, now, config))
      .catch(error => { console.error('Forge availability lookup failed', error); return null; }),
  ]);
  return {
    forge: !!forge?.canForge,
    forgeFree: !!forge?.dailyAvailable,
    guess36: !!expedition || guess36, guess36Active: !!expedition,
    ...balloon,
  };
}
