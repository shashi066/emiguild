'use client';

import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { PassTab } from '@/lib/pass-offers';
import styles from './passes.module.css';

type Tab = { id: PassTab; label: string; offerIds: string[]; content: ReactNode };

/**
 * Every panel is in the server HTML; inactive ones are hidden. A card link (#apex) opens its tab before
 * PassCheckout scrolls to the card, so popup, sign-in and payment-return links keep working.
 */
export function PassTabs({ tabs, initialTab }: { tabs: Tab[]; initialTab: PassTab }) {
  const [selectedTab, setActive] = useState(initialTab);
  const active = tabs.some(tab => tab.id === selectedTab) ? selectedTab : tabs[0].id;
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const latestTabs = useRef(tabs);
  latestTabs.current = tabs;

  useLayoutEffect(() => {
    const openFromHash = () => {
      const id = window.location.hash.slice(1);
      const owner = latestTabs.current.find(tab => tab.offerIds.includes(id));
      if (owner) setActive(owner.id);
    };
    openFromHash();
    window.addEventListener('hashchange', openFromHash);
    return () => window.removeEventListener('hashchange', openFromHash);
  }, []);

  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    const index = tabs.findIndex(tab => tab.id === active);
    const next = event.key === 'ArrowRight' ? index + 1 : event.key === 'ArrowLeft' ? index - 1
      : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    const wrapped = (next + tabs.length) % tabs.length;
    setActive(tabs[wrapped].id);
    tabRefs.current[wrapped]?.focus();
  }

  return <div className={styles.tabs}>
    <div className={styles.tabList} role="tablist" aria-label="Pass types" onKeyDown={onKey}>
      {tabs.map((tab, index) => <button key={tab.id} ref={element => { tabRefs.current[index] = element; }}
        type="button" role="tab" id={`tab-${tab.id}`} aria-controls={`panel-${tab.id}`}
        aria-selected={tab.id === active} tabIndex={tab.id === active ? 0 : -1} onClick={() => setActive(tab.id)}>
        {tab.label}
      </button>)}
    </div>
    {tabs.map(tab => <div key={tab.id} id={`panel-${tab.id}`} role="tabpanel" aria-labelledby={`tab-${tab.id}`}
      hidden={tab.id !== active} className={styles.panel}>{tab.content}</div>)}
  </div>;
}
