import type { CSSProperties } from 'react';

export function BalloonIcon({ size, style }: { size: number; style?: CSSProperties }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" style={style} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M19 8.5c0 4-3.6 8-7 8s-7-4-7-8a7 7 0 1 1 14 0Z" />
    <path d="M8.5 8a3.8 3.8 0 0 1 2.6-3M12 16.5l-1.5 2.4h3L12 16.5ZM12 19c-1 1.8 2.3 2.1 1 3.6" />
  </svg>;
}
