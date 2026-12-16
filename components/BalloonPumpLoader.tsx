'use client';

import { useId } from 'react';
import s from './balloon-pump-loader.module.css';

export default function BalloonPumpLoader({ complete = false }: { complete?: boolean }) {
  const id = useId().replace(/:/g, '');
  const gauge = 'M60.8 172.5A103 103 0 1 1 239.2 172.5';
  const hose = 'M106 265H132Q150 265 150 247V204';
  return <div className={s.loader} data-complete={complete || undefined} role="status">
    <svg className={s.art} viewBox="0 0 300 290" width="300" height="290" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={id + '-latex'} cx=".33" cy=".22" r=".82">
          <stop stopColor="#c0fff4" />
          <stop offset=".29" stopColor="#46e5cc" />
          <stop offset=".74" stopColor="#0198ae" />
          <stop offset=".94" stopColor="#075279" />
          <stop offset="1" stopColor="#138da6" />
        </radialGradient>
        <linearGradient id={id + '-steel'} x2="0" y2="1">
          <stop stopColor="#8daac4" /><stop offset=".45" stopColor="#405974" /><stop offset="1" stopColor="#182842" />
        </linearGradient>
      </defs>
      <g fill="none" strokeLinecap="round">
        <path d={gauge} stroke="#1a334a" strokeWidth="6" />
        <path className={s.pressure} d={gauge} pathLength="100" stroke="currentColor" strokeWidth="5" />
        {Array.from({ length: 31 }, (_, i) => <path key={i} transform={`rotate(${i * 8 - 120} 150 121)`}
          d={i % 5 ? 'M150 29v4' : 'M150 29v10'} stroke={i % 5 ? '#44617b' : '#9bbdd6'} strokeWidth={i % 5 ? 1 : 2} />)}
        <g className={s.needle}>
          <path d="M144 6L150 15L156 6Z" fill="#f4fcff" />
          <circle cx="150" cy="18" r="3" fill="#f4fcff" />
        </g>
        <path d={hose} stroke="#35536b" strokeWidth="9" />
        <path d={hose} stroke="#111f32" strokeWidth="5" />
        <path d={hose} pathLength="100" className={s.pulse} stroke="currentColor" strokeWidth="4" />
      </g>
      <g className={s.balloon}>
        <path d="M150 198C137 187 94 160 94 111C94 38 206 38 206 111C206 160 163 187 150 198Z"
          fill={`url(#${id}-latex)`} stroke="#7dfff2" strokeWidth="1.5" />
        <path d="M111 106Q112 84 134 76" fill="none" stroke="#fff" strokeOpacity=".77" strokeWidth="6" strokeLinecap="round" />
        <path d="M110 119Q114 157 145 186Q117 148 110 119" fill="#aaffff" opacity=".36" />
      </g>
      <rect x="140" y="195" width="20" height="6" rx="3" fill="#4ee9d8" />
      <g fill={`url(#${id}-steel)`} stroke="#688bab">
        <rect x="143" y="202" width="14" height="11" rx="2" />
        <path className={s.bellows} d="M45 261L45 227L94 249V261Z" fill="#233c57" />
        <g className={s.pedal}>
          <rect x="28" y="247" width="82" height="12" rx="5" />
          <path d="M40 250v5m7-5v5m7-5v5m7-5v5" stroke="#172e47" strokeWidth="3" />
        </g>
        <rect x="25" y="261" width="89" height="10" rx="4" />
        <circle cx="104" cy="253" r="6" fill="#172e47" />
        <circle cx="104" cy="253" r="2" fill="#92efff" />
      </g>
    </svg>
    <span>Loading Balloon Pump</span>
  </div>;
}
