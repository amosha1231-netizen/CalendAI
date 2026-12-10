import React, { useId } from 'react';

/**
 * CalendAI's own weather icons (drawn for this app, not taken from any icon set).
 * Soft gradient fills; the moon carries a small pink sparkle, our AI accent.
 *
 * kind: sun | moon | sunCloud | moonCloud | cloud | fog | drizzle | rain | heavyRain | snow | storm
 */
const C = {
  sun1: '#FFD45C', sun2: '#FF9A3D',
  moon1: '#FFF1C9', moon2: '#C9B8FF',
  cl1: '#FFFFFF', cl2: '#D9DCF2',
  rain: '#6FC3FF', bolt: '#FFC93D', spark: '#FF9CC6'
};

function Sun({ cx, cy, r, g }) {
  const rays = [];
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4 + Math.PI / 8;
    rays.push(<circle key={i} cx={(cx + Math.cos(a) * (r + 4.7)).toFixed(1)} cy={(cy + Math.sin(a) * (r + 4.7)).toFixed(1)} r="1.5" fill={`url(#${g}s)`} />);
  }
  return <>{rays}<circle cx={cx} cy={cy} r={r} fill={`url(#${g}s)`} /></>;
}

function Moon({ cx, cy, r, g, spark }) {
  const mk = `${g}k${cx}`;
  return (
    <>
      <mask id={mk}>
        <rect x="0" y="0" width="48" height="48" fill="#fff" />
        <circle cx={cx + r * 0.62} cy={cy - r * 0.55} r={r * 0.78} fill="#000" />
      </mask>
      <circle cx={cx} cy={cy} r={r} fill={`url(#${g}m)`} mask={`url(#${mk})`} />
      {spark && (
        <path
          d={`M${spark[0]} ${spark[1] - 3.6} Q${spark[0] + 0.6} ${spark[1] - 0.6} ${spark[0] + 3.6} ${spark[1]} Q${spark[0] + 0.6} ${spark[1] + 0.6} ${spark[0]} ${spark[1] + 3.6} Q${spark[0] - 0.6} ${spark[1] + 0.6} ${spark[0] - 3.6} ${spark[1]} Q${spark[0] - 0.6} ${spark[1] - 0.6} ${spark[0]} ${spark[1] - 3.6}Z`}
          fill={C.spark}
        />
      )}
    </>
  );
}

function Cloud({ x, y, w, g }) {
  const h = w * 0.52;
  const d = `M${x + w * 0.18} ${y + h} H${x + w * 0.84} A${w * 0.16} ${w * 0.16} 0 0 0 ${x + w * 0.86} ${y + h * 0.38} A${w * 0.26} ${w * 0.26} 0 0 0 ${x + w * 0.4} ${y + h * 0.22} A${w * 0.2} ${w * 0.2} 0 0 0 ${x + w * 0.12} ${y + h * 0.6} A${w * 0.2} ${w * 0.2} 0 0 0 ${x + w * 0.18} ${y + h}Z`;
  return <path d={d} fill={`url(#${g}c)`} style={{ filter: 'drop-shadow(0 1.5px 1.5px rgba(20,18,51,.18))' }} />;
}

function Drops({ xs, long }) {
  return xs.map((x, i) => {
    const y = 36 + (i % 2) * 3;
    return long
      ? <line key={x} x1={x} y1={y} x2={x - 2} y2={y + 7} stroke={C.rain} strokeWidth="2.4" strokeLinecap="round" />
      : <path key={x} d={`M${x} ${y} q2.6 3.6 0 5.6 q-2.6 -2 0 -5.6Z`} fill={C.rain} />;
  });
}

// On a white background the soft moon and cloud need a little more colour.
const ON_LIGHT = { moon1: '#FFD76A', moon2: '#9B7DFF', cl1: '#F4F5FC', cl2: '#BFC5E3' };

/** tone: 'sky' (on the coloured forecast sky) or 'light' (on a white card or chip). */
export default function WeatherIcon({ kind = 'sun', size = 28, className = '', title, tone = 'sky' }) {
  const P = tone === 'light' ? { ...C, ...ON_LIGHT } : C;
  const g = `wx${useId().replace(/:/g, '')}`;
  let body;
  switch (kind) {
    case 'moon': body = <Moon cx={22} cy={25} r={11} g={g} spark={[36, 12]} />; break;
    case 'sunCloud': body = <><Sun cx={18} cy={18} r={7} g={g} /><Cloud x={12} y={18} w={32} g={g} /></>; break;
    case 'moonCloud': body = <><Moon cx={19} cy={18} r={8} g={g} /><Cloud x={12} y={20} w={32} g={g} /></>; break;
    case 'cloud': body = <Cloud x={5} y={11} w={38} g={g} />; break;
    case 'drizzle': body = <><Cloud x={5} y={6} w={38} g={g} /><Drops xs={[19, 29]} /></>; break;
    case 'rain': body = <><Cloud x={5} y={6} w={38} g={g} /><Drops xs={[15, 24, 33]} /></>; break;
    case 'heavyRain': body = <><Cloud x={5} y={6} w={38} g={g} /><Drops xs={[15, 24, 33]} long /></>; break;
    case 'snow': body = <><Cloud x={5} y={6} w={38} g={g} />{[15, 24, 33].map((x, i) => <circle key={x} cx={x} cy={39 + (i % 2) * 3} r="2.2" fill="#fff" stroke="#C9D3EE" strokeWidth="0.8" />)}</>; break;
    case 'storm': body = <><Cloud x={5} y={6} w={38} g={g} /><path d="M25 30 L19 39 H24 L21 46 L30 36 H25 L28 30Z" fill={C.bolt} /></>; break;
    case 'fog': body = [16, 23, 30, 37].map((y, i) => <line key={y} x1={8 + (i % 2) * 4} y1={y} x2={40 - (i % 2) * 4} y2={y} stroke="#C7CCE3" strokeWidth="3" strokeLinecap="round" />); break;
    default: body = <Sun cx={24} cy={24} r={9} g={g} />;
  }
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" className={className} aria-hidden={title ? undefined : 'true'} role={title ? 'img' : undefined}>
      {title && <title>{title}</title>}
      <defs>
        <linearGradient id={`${g}s`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={C.sun1} /><stop offset="1" stopColor={C.sun2} /></linearGradient>
        <linearGradient id={`${g}m`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={P.moon1} /><stop offset="1" stopColor={P.moon2} /></linearGradient>
        <linearGradient id={`${g}c`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={P.cl1} /><stop offset="1" stopColor={P.cl2} /></linearGradient>
      </defs>
      {body}
    </svg>
  );
}
