'use client';

import { HappyTicketHeroButton } from './HappyTicketHeroButton';
import HeroButton from './HeroButton';
import { useHomeHeroReady } from './HomeLoadingBoundary';
import { Award, Calendar, Gamepad2, Monitor, Package, ShoppingBag, Trophy, Tv } from 'lucide-react';
import type { Ps5RentalAvailability } from '@/lib/ps5-rental';
import type { ReactNode } from 'react';
import type { CustomerFeatureVisibility } from '@/lib/customer-feature-visibility';

export default function HeroActions({ ps5RentalStatus, passAction, visibility }: {
  ps5RentalStatus: Ps5RentalAvailability;
  passAction?: ReactNode;
  visibility: CustomerFeatureVisibility;
}) {
  useHomeHeroReady();
  const emicRewards = visibility.emicRewards ? <HeroButton label="EMIC Rewards" icon={ShoppingBag} href="/rewards" variant="rewards" className="emic-rewards-btn" /> : null;
  const happyTickets = visibility.happyTickets ? <HappyTicketHeroButton /> : null;
  return (
    <div className="hero-actions">
      <HeroButton label="Book a Slot Now" icon={Calendar} href="/book" variant="primary" id="hero-book-btn" />
      {ps5RentalStatus !== 'DISABLED' && (
        <HeroButton
          label={ps5RentalStatus === 'COMING_SOON' ? 'PS5 Rentals' : 'Rent a PS5'}
          icon={Package}
          href="/ps5-rental"
          className="hero-ps5-rental-btn"
          id="hero-rent-ps5-btn"
        />
      )}
      <HeroButton label="View Stations" icon={Monitor} targetId="stations" variant="station" />
      {passAction ?? <HeroButton label="Monthly Passes" icon={Award} href="/passes" variant="pass" />}
      <HeroButton label="Available Games" icon={Gamepad2} href="/games" variant="games" />
      {visibility.tournaments && <HeroButton label="Tournaments" icon={Trophy} href="/tournaments" />}
      {visibility.watchParty && <HeroButton label="Watch Party" icon={Tv} href="/watch-party" variant="watch" className="watch-party-btn" />}
      {emicRewards && happyTickets ? (
        <div className="hero-reward-actions" role="group" aria-label="Reward shortcuts">{emicRewards}{happyTickets}</div>
      ) : emicRewards ?? happyTickets}
    </div>
  );
}
