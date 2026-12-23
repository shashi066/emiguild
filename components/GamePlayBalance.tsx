import { Coins } from 'lucide-react';
import { NEXT_PLAY_EXPIRY_LABEL } from '@/lib/game-play-balance';
import { formatVaultTime } from '@/lib/lifecycle/rules';
import styles from './game-play-balance.module.css';

const expiryDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });

export function GamePlayBalance({ count, game }: { count: number | null; game: 'Guess 36' | 'Tower' | 'Balloon Pump' | 'Artifacts' }) {
  return <div className={styles.balance} data-empty={count === 0 || undefined} role="status" aria-label={`${game} token balance`}>
    <Coins size={15} aria-hidden="true" /><strong>{count ?? '—'}</strong>
  </div>;
}

export function GamePlayExpiry({ expiresAt }: { expiresAt: string }) {
  // Tokens remain usable through the day before their exclusive midnight cutoff.
  const validThrough = new Date(Date.parse(expiresAt) - 1);
  return <>{NEXT_PLAY_EXPIRY_LABEL} <time dateTime={expiresAt} title={`Valid through ${formatVaultTime(validThrough.toISOString())}`}>{expiryDay.format(validThrough)} IST</time></>;
}
