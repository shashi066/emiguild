import { readForgeTokens } from './forge-tokens';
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

export async function getExtraGamePrompts(userId: string, now: Date, guessEnabled: Promise<boolean>, forgeEnabled: Promise<boolean>, balloonOpen?: Promise<boolean>) {
  const [guess36, balloon, expedition, forge] = await Promise.all([
    guessEnabled
      .then(async enabled => enabled && (await getMineEligibility(userId, now)).tokenCount > 0)
      .catch(error => {
        console.error('Guess 36 token lookup failed', error);
        return false;
      }),
    getBalloonPrompt(userId, now, balloonOpen),
    prisma.guess36Entry.findFirst({
      where: { userId, gameMode: 'MINES', mineStatus: 'ACTIVE', mineExpiresAt: { gt: now } },
      select: { id: true },
    }).catch(error => { console.error('Guess 36 resume lookup failed', error); return null; }),
    forgeEnabled.then(async enabled => enabled && (await readForgeTokens(prisma, userId, now)).tokenCount > 0)
      .catch(error => { console.error('Forge token lookup failed', error); return false; }),
  ]);
  return {
    forge,
    guess36: !!expedition || guess36, guess36Active: !!expedition,
    ...balloon,
  };
}
