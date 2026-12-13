'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { customerFeatureForHref, type CustomerFeatureVisibility } from '@/lib/customer-feature-visibility';
import {
  ArrowRight,
  Castle,
  ChevronDown,
  Compass,
  Gift,
  ShoppingBag,
  Ticket,
  Target,
  RotateCw,
  PartyPopper,
  Shield,
  Tv,
} from 'lucide-react';

const CLOSE_DELAY_MS = 125;

const SIDE_QUESTS = [
  {
    href: '/balloon-pump',
    title: 'Balloon Pump',
    subtitle: 'Pump to win gaming minutes',
    icon: PartyPopper,
    accent: 'side-quest-accent-cyan',
  },
  {
    href: '/guess-36',
    title: 'Guess 36',
    subtitle: 'Choose a daily pick and win rewards',
    icon: Target,
    accent: 'side-quest-accent-blue',
  },
  {
    href: '/tower',
    title: 'Tower',
    subtitle: 'Use check-in Tower Tokens',
    icon: Castle,
    accent: 'side-quest-accent-cyan',
  },
  {
    href: '/armory',
    title: 'Artifacts',
    subtitle: 'Forge, collect, trade, and complete sets',
    icon: Shield,
    accent: 'side-quest-accent-violet',
  },
  {
    href: '/daily-spin',
    title: 'Guild Spin',
    subtitle: 'Spin daily and claim your reward',
    icon: RotateCw,
    accent: 'side-quest-accent-cyan',
  },
  {
    href: '/draws',
    title: 'Guild Drop',
    subtitle: 'Unlock surprise guild loot',
    icon: Gift,
    accent: 'side-quest-accent-blue',
  },
  {
    href: '/watch-party',
    title: 'Watch Party',
    subtitle: 'Join live events and make Fan Picks',
    icon: Tv,
    accent: 'side-quest-accent-cyan',
  },
  {
    href: '/rewards',
    title: 'EMIC Rewards',
    subtitle: 'Use EMIC and collect rewards',
    icon: ShoppingBag,
    accent: 'side-quest-accent-violet',
  },
  {
    href: '/happy-tickets',
    title: 'Happy Tickets',
    subtitle: 'Claim an available free PS5 hour',
    icon: Ticket,
    accent: 'side-quest-accent-violet',
  },
];

type SideQuestsMenuProps = {
  pathname: string;
  visibility: CustomerFeatureVisibility;
  signalRelayPilot?: boolean;
};

export function SideQuestsMenu({ pathname, visibility, signalRelayPilot = false }: SideQuestsMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLLIElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openedByClickRef = useRef(false);

  const visibleQuests = SIDE_QUESTS.filter(({ href }) => {
    if (href === '/balloon-pump') return signalRelayPilot;
    const feature = customerFeatureForHref(href);
    return !feature || visibility[feature];
  });
  const isActive = visibleQuests.some(({ href }) => (
    pathname === href || pathname.startsWith(`${href}/`)
  ));

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const openMenu = useCallback(() => {
    clearCloseTimer();
    setIsOpen(true);
  }, [clearCloseTimer]);

  const closeMenu = useCallback(() => {
    clearCloseTimer();
    openedByClickRef.current = false;
    setIsOpen(false);
  }, [clearCloseTimer]);

  const scheduleClose = useCallback(() => {
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      openedByClickRef.current = false;
      setIsOpen(false);
      closeTimerRef.current = null;
    }, CLOSE_DELAY_MS);
  }, [clearCloseTimer]);

  const toggleMenu = useCallback(() => {
    clearCloseTimer();
    if (openedByClickRef.current) {
      closeMenu();
      return;
    }
    openedByClickRef.current = true;
    setIsOpen(true);
  }, [clearCloseTimer, closeMenu]);

  useEffect(() => {
    closeMenu();
  }, [pathname, closeMenu]);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) closeMenu();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeMenu();
      triggerRef.current?.focus();
    };
    const desktopQuery = window.matchMedia('(min-width: 1280px)');
    const handleDesktopChange = (event: MediaQueryListEvent) => {
      if (!event.matches) closeMenu();
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    desktopQuery.addEventListener('change', handleDesktopChange);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      desktopQuery.removeEventListener('change', handleDesktopChange);
    };
  }, [isOpen, closeMenu]);

  useEffect(() => clearCloseTimer, [clearCloseTimer]);

  return (
    <li
      ref={rootRef}
      className="side-quests-root"
      onMouseEnter={openMenu}
      onMouseLeave={scheduleClose}
      onBlur={(event) => {
        if (!rootRef.current?.contains(event.relatedTarget as Node | null)) scheduleClose();
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`navbar-link side-quests-trigger ${isOpen ? 'open' : ''} ${isActive ? 'active' : ''}`}
        aria-haspopup="true"
        aria-expanded={isOpen}
        aria-controls="side-quests-menu"
        onClick={toggleMenu}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            toggleMenu();
          }
        }}
      >
        <Compass size={15} />
        <span>Side Quests</span>
        <ChevronDown className="side-quests-chevron" size={14} />
      </button>

      <div
        id="side-quests-menu"
        className={`side-quests-panel ${isOpen ? 'open' : ''}`}
        aria-hidden={!isOpen}
        onMouseEnter={openMenu}
        onMouseLeave={scheduleClose}
      >
        <nav className="container side-quests-panel-inner" aria-label="Side Quests">
          <ul className="side-quests-grid">
            {visibleQuests.map((quest) => {
              const Icon = quest.icon;
              const questActive = pathname === quest.href || pathname.startsWith(`${quest.href}/`);

              return (
                <li key={quest.href}>
                  <Link
                    href={quest.href}
                    className={`side-quest-card ${quest.accent} ${questActive ? 'active' : ''}`}
                    tabIndex={isOpen ? 0 : -1}
                    onClick={closeMenu}
                  >
                    <span className="side-quest-icon"><Icon size={21} /></span>
                    <span className="side-quest-copy">
                      <strong>{quest.title}</strong>
                      <span>{quest.subtitle}</span>
                    </span>
                    <ArrowRight className="side-quest-arrow" size={16} />
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </li>
  );
}
