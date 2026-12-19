'use client';

import Link from 'next/link';
import { Castle, Hammer, Target } from 'lucide-react';
import { BalloonIcon } from '../BalloonIcon';
import s from './RewardQuests.module.css';

const quests = [
  { name: 'Tower', href: '/tower', Icon: Castle },
  { name: 'Guess 36', href: '/guess-36', Icon: Target },
  { name: 'Balloon Pump', href: '/balloon-pump', Icon: BalloonIcon },
  { name: 'Artifacts', href: '/armory', Icon: Hammer },
];

export function RewardQuests({ balloon }: { balloon: boolean }) {
  return <nav className={s.showcase} aria-labelledby="reward-quests-heading">
    <div className={s.junction}>
      <svg viewBox="0 0 360 80" preserveAspectRatio="none" aria-hidden="true">
        <path stroke="currentColor" d="M180 0V40" />
        <path stroke="var(--trace)" d="M180 40H112L87 65V80" />
        <path stroke="var(--pulse)" d="M180 40H248L273 65V80" />
        <g opacity=".36">
          <path stroke="var(--trace)" d="M81 80V62L109 34H140M172 0V11L158 25" />
          <path stroke="var(--pulse)" d="M279 80V62L251 34H220M188 0V11L202 25" />
        </g>
        <g className={s.signal} strokeWidth="1.8" strokeLinecap="round">
          <path pathLength="1" stroke="var(--trace)" d="M180 0V40H112L87 65V80" />
          <path pathLength="1" stroke="var(--pulse)" d="M180 0V40H248L273 65V80" />
        </g>
      </svg>
      <h2 id="reward-quests-heading">Earn tickets</h2>
    </div>
    <div className={s.keys} data-three={!balloon || undefined}>
      {quests.filter(q => balloon || q.href !== '/balloon-pump').map(({ name, href, Icon }) =>
        <Link key={href} href={href} prefetch={false} className={s.key}>
          {!balloon && href === '/armory' && (
            <svg className={s.split} viewBox="0 0 360 24" preserveAspectRatio="none" aria-hidden="true">
              <path stroke="var(--trace)" d="M87 0V5L94 12H171L180 21" />
              <path stroke="var(--pulse)" d="M273 0V5L266 12H189L180 21" />
              <path stroke="currentColor" d="M180 21V24" />
            </svg>
          )}
          <span><Icon size={25} aria-hidden /><span>{name}</span></span>
        </Link>)}
    </div>
  </nav>;
}
