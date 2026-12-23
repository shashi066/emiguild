'use client';

import { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { useSession, signOut } from 'next-auth/react';
import { SideQuestsMenu } from './SideQuestsMenu';
import HomeVaultButton from '@/components/HomeVaultButton';
import type { CustomerFeatureVisibility } from '@/lib/customer-feature-visibility';
import {
  Calendar, BookOpen, User, LogOut,
  LayoutDashboard, LogIn, UserPlus, Menu, X, Award, RotateCw,
  Gamepad2, Shield, Castle, Target, Tv, ShoppingBag, Ticket, PartyPopper,
} from 'lucide-react';

export function Navbar({ visibility, signalRelayPilot = false }: { visibility: CustomerFeatureVisibility; signalRelayPilot?: boolean }) {
  const pathname = usePathname();
  const { data: session } = useSession();
  const isAdmin = session?.user?.role === 'ADMIN';
  const [mobileOpen, setMobileOpen] = useState(false);

  const isActive = (path: string) =>
    path === '/'
      ? pathname === '/'
      : pathname === path || pathname.startsWith(path + '/');

  const vaultLink = { href: '/vault', label: 'My Rewards', icon: <Ticket size={15} /> };
  const pilotLinks = signalRelayPilot ? [{ href: '/balloon-pump', label: 'Balloon Pump', icon: <PartyPopper size={15} /> }] : [];
  const existingNavLinks = [
    { href: '/',           label: 'Home',        icon: null },
    { href: '/book',       label: 'Book a Slot', icon: <Calendar size={15} /> },
    { href: '/passes',     label: 'Passes',      icon: <Award size={15} /> },
    { href: '/daily-spin', label: 'Guild Spin',   icon: <RotateCw size={15} /> },
    { href: '/guess-36', label: 'Guess 36',   icon: <Target size={15} /> },
    ...pilotLinks,
    { href: '/draws',      label: '🎁 Guild Drop', icon: null },
    ...(session ? [vaultLink] : []),
    ...(session ? [{ href: '/my-bookings', label: 'My Bookings', icon: <BookOpen size={15} /> }] : []),
    ...(isAdmin  ? [{ href: '/admin',      label: 'Admin',       icon: <LayoutDashboard size={15} /> }] : []),
  ];

  const desktopCoreLinks = [
    { href: '/',            label: 'Home',        icon: null },
    { href: '/book',        label: 'Book a Slot', icon: <Calendar size={15} /> },
    { href: '/games',       label: 'Games',       icon: <Gamepad2 size={15} /> },
    { href: '/passes',      label: 'Passes',      icon: <Award size={15} /> },
  ];

  const desktopAccountLinks = [
    ...(session ? [vaultLink] : []),
    ...(session ? [{ href: '/my-bookings', label: 'My Bookings', icon: <BookOpen size={15} /> }] : []),
    ...(isAdmin ? [{ href: '/admin', label: 'Admin', icon: <LayoutDashboard size={15} /> }] : []),
  ];

  const mobileNavLinks = [
    { href: '/',            label: 'Home',        icon: null },
    { href: '/book',        label: 'Book a Slot', icon: <Calendar size={15} /> },
    ...(session ? [vaultLink] : []),
    { href: '/games',       label: 'Games',       icon: <Gamepad2 size={15} /> },
    { href: '/passes',      label: 'Passes',      icon: <Award size={15} /> },
    ...(visibility.watchParty ? [{ href: '/watch-party', label: 'Watch Party', icon: <Tv size={15} /> }] : []),
    ...(visibility.emicRewards ? [{ href: '/rewards', label: 'EMIC Rewards', icon: <ShoppingBag size={15} /> }] : []),
    ...(visibility.happyTickets ? [{ href: '/happy-tickets', label: 'Happy Tickets', icon: <Ticket size={15} /> }] : []),
    { href: '/armory',      label: 'Artifacts',   icon: <Shield size={15} /> },
    { href: '/tower',       label: 'Tower',        icon: <Castle size={15} /> },
    { href: '/guess-36',  label: 'Guess 36',   icon: <Target size={15} /> },
    { href: '/daily-spin',  label: 'Guild Spin',  icon: <RotateCw size={15} /> },
    { href: '/draws',       label: '🎁 Guild Drop', icon: null },
    ...pilotLinks,
    ...desktopAccountLinks.filter(link => link.href !== vaultLink.href),
  ];

  const closeMobile = () => setMobileOpen(false);

  return (
    <>
      <nav className="navbar">
        <div className="container navbar-inner">
          {/* Logo */}
          <Link href="/" className="navbar-logo" onClick={closeMobile}>
            <Image src="/images/logoImage.png" alt="GameZone" height={60} width={60} style={{ objectFit: 'contain' }} />
          </Link>

          {/* Desktop navigation (1280px and above) */}
          <ul className="navbar-nav navbar-nav-desktop">
            {desktopCoreLinks.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className={`navbar-link ${isActive(link.href) ? 'active' : ''}`}
                >
                  {link.icon}
                  {link.label}
                </Link>
              </li>
            ))}
            <SideQuestsMenu pathname={pathname} visibility={visibility} signalRelayPilot={signalRelayPilot} />
            {desktopAccountLinks.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className={`navbar-link ${isActive(link.href) ? 'active' : ''}`}
                >
                  {link.icon}
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>

          {/* Preserve the existing tablet navigation */}
          <ul className="navbar-nav navbar-nav-tablet">
            {existingNavLinks.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className={`navbar-link ${isActive(link.href) ? 'active' : ''}`}
                >
                  {link.icon}
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>

          {/* Desktop auth */}
          <div className="navbar-actions">
            {session ? (
              <>
                {pathname === '/' && (
                  <span className="navbar-vault-bell">
                    <HomeVaultButton />
                  </span>
                )}
                <Link href="/profile" className="btn btn-ghost btn-sm" id="navbar-profile-btn">
                  <User size={15} />
                  {session.user?.name?.split(' ')[0]}
                </Link>
                <button
                  onClick={() => signOut({ callbackUrl: '/' })}
                  className="btn btn-secondary btn-sm"
                  id="navbar-logout-btn"
                >
                  <LogOut size={15} />
                  Logout
                </button>
              </>
            ) : (
              <>
                <Link href="/login" className="btn btn-ghost btn-sm">
                  <LogIn size={15} />
                  Login
                </Link>
                <Link href="/register" className="btn btn-primary btn-sm">
                  <UserPlus size={15} />
                  Sign Up
                </Link>
              </>
            )}
          </div>

          {/* Hamburger button (mobile only) */}
          <button
            className="mobile-menu-btn"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
            id="mobile-menu-toggle"
          >
            {mobileOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
      </nav>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="mobile-drawer" onClick={closeMobile}>
          <div className="mobile-drawer-inner" onClick={(e) => e.stopPropagation()}>
            {/* Nav links */}
            <div className="mobile-nav-links">
              {mobileNavLinks.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`mobile-nav-link ${isActive(link.href) ? 'active' : ''}`}
                  onClick={closeMobile}
                >
                  {link.icon}
                  {link.label}
                </Link>
              ))}
            </div>

            <div className="mobile-nav-divider" />

            {/* Auth actions */}
            <div className="mobile-nav-auth">
              {session ? (
                <>
                  <Link
                    href="/profile"
                    className="btn btn-ghost"
                    style={{ justifyContent: 'flex-start' }}
                    onClick={closeMobile}
                  >
                    <User size={16} />
                    {session.user?.name}
                  </Link>
                  <button
                    onClick={() => { signOut({ callbackUrl: '/' }); closeMobile(); }}
                    className="btn btn-secondary"
                    style={{ justifyContent: 'flex-start' }}
                  >
                    <LogOut size={16} />
                    Logout
                  </button>
                </>
              ) : (
                <>
                  <Link href="/login" className="btn btn-ghost" onClick={closeMobile}
                    style={{ justifyContent: 'flex-start' }}>
                    <LogIn size={16} />
                    Login
                  </Link>
                  <Link href="/register" className="btn btn-primary" onClick={closeMobile}
                    style={{ justifyContent: 'flex-start' }}>
                    <UserPlus size={16} />
                    Create Account
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
