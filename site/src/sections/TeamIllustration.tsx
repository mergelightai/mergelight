import { useId } from 'react';
import mark from '../../../brand/mergelight-mark.svg';
import './team.css';

const portraits = [
  { x: 13, y: 29, skin: '#e4a178', hair: '#34272a', jacket: '#aa493f', bg: '#eacaab', fringe: 'M16 31C15 0 53 1 56 27Q44 25 36 17Q35 30 22 34Z' },
  { x: 156, y: 114, skin: '#9e6046', hair: '#2e2222', jacket: '#deab55', bg: '#9fbcb3', fringe: 'M14 30Q17 11 35 13Q49 8 55 24C50 21 44 31 39 23Q30 29 26 26L22 35Z' },
  { x: 492, y: 114, skin: '#f3bf98', hair: '#933e2e', jacket: '#8187db', bg: '#d9b8cb', fringe: 'M17 30Q15 10 39 9Q56 11 56 28L48 25L44 18L43 25L27 24L21 33Z' },
  { x: 635, y: 29, skin: '#cd8463', hair: '#212438', jacket: '#458678', bg: '#93b3df', fringe: 'M16 29Q15 10 40 11L55 19Q43 30 26 24L22 35Z' },
];

export function Portrait({ index: i }: { index: number }) {
  const clip = useId();
  const { x, skin, hair, jacket, bg, fringe } = portraits[i];
  return (
    <>
      <circle r="35.5" cx="36" cy="36" fill={bg} />
      <clipPath id={clip}>
        <circle r="35" cx="36" cy="36" />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <g transform={x > 360 ? 'translate(72 0) scale(-1 1)' : undefined}>
          {i === 0 && <path d="M6 57Q13 49 12 33C9 1 57 -4 57 29L60 61Z" fill={hair} />}
          {i === 1 && (
            <g fill={hair}>
              {[
                [18, 30],
                [24, 18],
                [36, 15],
                [47, 18],
                [56, 25],
                [54, 35],
                [35, 28],
              ].map(([x, y]) => (
                <circle key={x} cx={x} cy={y} r={10.5} />
              ))}
            </g>
          )}
          {i === 2 && <path d="M19 11C28 0 49 4 54 16C61 27 55 41 65 50L60 62H8Q14 53 12 37C10 22 13 14 19 11" fill={hair} />}
          {i === 3 && <path d="M18 45Q7 17 20 9C31 0 47 7 55 18L52 38Z" fill={hair} />}
          <path d="M3 79Q4 57 30 55H42Q66 57 69 79" fill={jacket} />
          <path d="M30 46H43L44 56Q38 66 29 56Z" fill={skin} />
          <path d="M30 45 43 48V54L30 50Z" fill="#6c3429" opacity=".42" />
          <path d="M21 28Q24 12 38 14C53 13 56 26 55 38Q55 52 42 53Q25 54 21 41Q14 43 14 36Q14 31 21 32Z" fill={skin} />
          <path d="M17 35Q20 34 20 39" stroke="#551b14" opacity=".44" fill="none" strokeLinecap="round" strokeWidth="1.5" />
          <path d={fringe} fill={hair} />
          {i === 3 && (
            <>
              <path d="M10 26Q8 5 31 4Q51 2 56 21Z" fill="#405076" />
              <path d="M11 26Q31 16 63 18Q65 23 54 23L12 29Z" fill="#2c3d66" />
            </>
          )}
          <g fill="#302025">
            <ellipse cx="35" cy="34" rx="1.5" ry="2.1" />
            <ellipse cx="50" cy="34" rx="1.5" ry="2.1" />
            <path d="M31 30Q34 26 38 29ZM47 29Q50 26 53 30Z" />
          </g>
          <g fill="none" stroke="#43242a" strokeWidth="1.4" strokeLinecap="round">
            <path d="M43 35 45 39 42 40" opacity=".65" />
            <path d="M38 43Q42 47 47 43" />
            {(i === 0 || i === 3) && (
              <g strokeWidth="1.7">
                <circle cx="34.5" cy="34.5" r="6.8" />
                <circle cx="51" cy="34.5" r="6.8" />
                <path d="M41 34h3M27 33l-7-1" />
              </g>
            )}
          </g>
          {i === 1 && <path d="M25 42Q37 58 55 42Q53 55 42 55Q29 55 25 42" fill={hair} />}
          {i === 2 && <circle cx="19" cy="42" r="3" stroke="#fbe193" fill="none" strokeWidth="1.6" />}
        </g>
      </g>
    </>
  );
}

const links = ['M360 100C470 100 496 28 672 65', 'M360 100C444 95 469 158 528 150'];

export default function TeamIllustration() {
  return (
    <div aria-hidden="true" className="relative left-1/2 mb-9 w-[96vw] max-w-[780px] -translate-x-1/2 sm:w-[85vw] lg:w-[78vw]">
      <svg viewBox="0 0 720 200" fill="none" className="w-full">
        <defs>
          <linearGradient id="team-connection" gradientUnits="userSpaceOnUse" x1="360" x2="710">
            <stop stopColor="var(--color-action)" />
            <stop offset="1" stopColor="var(--color-safe-ink)" />
          </linearGradient>
        </defs>
        {[false, true].map((left) => (
          <g key={left ? 'left' : 'right'} transform={left ? 'translate(720 0) scale(-1 1)' : undefined} stroke="url(#team-connection)">
            {links.map((path, i) => (
              <g key={path}>
                <path d={path} opacity=".42" strokeWidth="1.3" />
                <path
                  d={path}
                  pathLength="100"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeDasharray="13 100"
                  className="team-pulse"
                  style={{ animationDelay: `${-i * 1.6 - (left ? 0.49 : 0)}s` }}
                />
              </g>
            ))}
          </g>
        ))}
        <circle cx="360" cy="100" r="96" stroke="var(--color-action)" strokeOpacity=".22" strokeDasharray="1 6" />
        <circle cx="360" cy="100" r="75" stroke="var(--color-action)" strokeOpacity=".14" />
        {portraits.map(({ x, y }, i) => (
          <g key={x} transform={`translate(${x} ${y})`}>
            <Portrait index={i} />
            <circle cx="62" cy="58" r="11.5" fill="var(--color-safe-ink)" stroke="var(--color-panel)" strokeWidth="3.5" />
            <path d="m58 58 3 3 5-6" fill="none" stroke="var(--color-panel)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        ))}
      </svg>
      <div className="team-mark">
        <img src={mark} className="w-[72%]" alt="" />
      </div>
    </div>
  );
}
