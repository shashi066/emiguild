'use client';

import { useLayoutEffect, useRef } from 'react';
import styles from './signal-relay.module.css';

const pressDuration = 232;
const airDepartureMs = 85;
export const airArrivalMs = 520;
const downEase = 'cubic-bezier(.16, .53, .32, 1)';
const returnEase = 'cubic-bezier(.24, .77, .31, 1)';

function strokeFrames(from: string, down: string, rest: string): Keyframe[] {
  return [
    { offset: 0, transform: from, easing: downEase },
    { offset: .36, transform: down },
    { offset: .46, transform: down, easing: returnEase },
    { offset: 1, transform: rest },
  ];
}

export default function BalloonPedal({ stroke }: { stroke: number }) {
  const pedal = useRef<HTMLSpanElement>(null);
  const bellows = useRef<HTMLSpanElement>(null);
  const air = useRef<HTMLSpanElement>(null);
  const animations = useRef<Animation[]>([]);

  useLayoutEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const cancel = () => animations.current.forEach(animation => animation.cancel());
    const stopForReducedMotion = () => { if (preference.matches) cancel(); };
    preference.addEventListener('change', stopForReducedMotion);
    return () => {
      preference.removeEventListener('change', stopForReducedMotion);
      cancel();
    };
  }, []);

  useLayoutEffect(() => {
    const handle = pedal.current;
    const ribs = bellows.current;
    const pulse = air.current;
    if (!stroke || !handle || !ribs || !pulse || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    // Read the current pose only if a new tap interrupts the previous return.
    const returning = animations.current.some(animation => animation.playState === 'running');
    const handleStart = returning ? getComputedStyle(handle).transform : 'rotate(16deg)';
    const ribsStart = returning ? getComputedStyle(ribs).transform : 'scaleY(1)';
    animations.current.forEach(animation => animation.cancel());
    animations.current = [
      handle.animate(strokeFrames(handleStart, 'rotate(0deg)', 'rotate(16deg)'), pressDuration),
      ribs.animate(strokeFrames(ribsStart, 'scaleY(.62)', 'scaleY(1)'), pressDuration),
      pulse.animate([
        { offsetDistance: '0%', opacity: 0 },
        { offset: .16, opacity: 1 },
        { offset: .87, opacity: 1 },
        { offsetDistance: '100%', opacity: 0 },
      ], { delay: airDepartureMs, duration: airArrivalMs - airDepartureMs, easing: 'cubic-bezier(.3, .05, .58, 1)' }),
    ];
  }, [stroke]);

  return <div className={styles.pumpRig} data-press={stroke > 0 || undefined}>
    <span className={styles.hose}><span className={styles.airPulse} ref={air} data-air-pulse /></span>
    <span className={styles.nozzle} />
    <span className={styles.footbed} />
    <span className={styles.bellows} ref={bellows} data-bellows />
    <span className={styles.pedal} ref={pedal} data-pedal />
    <span className={styles.hinge} />
  </div>;
}
