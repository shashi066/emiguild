import { useId } from 'react'
import s from './guild-drop-loader.module.css'

export default function GuildDropLoader({ complete = false }: { complete?: boolean }) {
  const id = useId().replace(/:/g, '')
  const paint = (name: string) => `url(#${id}-${name})`
  return <div className={s.loader} role="status" data-complete={complete || undefined}>
    <svg viewBox="0 0 280 270" width="280" height="270" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id + '-front'} x2=".4" y2="1">
          <stop stopColor="#25215d" /><stop offset=".35" stopColor="#5340b6" /><stop offset="1" stopColor="#231f5a" />
        </linearGradient>
        <linearGradient id={id + '-lid'} x2=".8" y2="1">
          <stop stopColor="#ccbdff" /><stop offset=".55" stopColor="#8769fa" /><stop offset="1" stopColor="#5548bd" />
        </linearGradient>
        <linearGradient id={id + '-silk'} x2=".2" y2="1">
          <stop stopColor="#c6fbff" /><stop offset=".35" stopColor="#4aecff" />
          <stop offset="1" stopColor="#0786cd" />
        </linearGradient>
        <radialGradient id={id + '-halo'}>
          <stop stopColor="#6547de" stopOpacity=".52" /><stop offset="1" stopColor="#4332a9" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse className={s.halo} cx="140" cy="227" rx="132" ry="38" fill={paint('halo')} />
      <g strokeLinejoin="round">
        <g className={s.panels} stroke="#9683fa">
          <path fill={paint('front')} d="M56 119l84 30v89l-84-32z" />
          <path fill="#21194e" d="M140 149l84-30v87l-84 32z" />
          <path fill="#614bc7" d="M48 97l92 33v27l-92-33z" />
          <path fill="#392b8f" d="M140 130l92-33v27l-92 33z" />
          <path fill={paint('lid')} d="M48 97l92-33 92 33-92 33z" />
        </g>
        <path className={s.outline} pathLength="1" fill="none" stroke="#b4acff" strokeWidth="1.8"
          d="M140 238l-84-32v-79l-8-3V97l92-33 92 33v27l-8 3v79zM48 97l92 33 92-33M140 130v108M48 124l92 33 92-33" />
        <g fill="none" stroke={paint('silk')} strokeWidth="17">
          <path className={s.wrap} pathLength="1" d="M95 220v-80l-2-2v-25l94-33" />
          <path className={s.wrap} pathLength="1" d="M185 220v-80l2-2v-25L93 80" />
        </g>
        <g className={s.bow} fill="none" stroke={paint('silk')} strokeWidth="10">
          <path d="M140 95C93 97 72 69 94 55Q118 41 140 95Z" />
          <path d="M140 95C186 95 208 61 183 50Q156 42 140 95Z" />
          <path d="M140 95q-11-4-29 8m29-8q15-5 29 8" strokeLinecap="round" />
          <rect x="128" y="82" width="24" height="19" rx="7" fill={paint('silk')} stroke="#a1f5ff" strokeWidth="1" />
        </g>
      </g>
    </svg>
    <span>Loading Guild Drop…</span>
  </div>
}
