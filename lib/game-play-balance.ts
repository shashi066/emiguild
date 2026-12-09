export const NEXT_PLAY_EXPIRY_LABEL = 'Next expiry';

export function playBalanceUnit(count: number) {
  return count === 1 ? 'play left' : 'plays left';
}
