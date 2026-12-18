import { useMemo } from 'react';
import type { Track } from '@/lib/types';
import { num } from '@/lib/format';
import { speedTone } from '@/components/viz';

type Pt = Track['pts'][number];

/**
 * The GPS track: its shape in metres (no map under it: the page asks nothing of other sites), each stretch in the tone
 * of its speed (grey slow, white, blue fast), the start a ring, the finish a blue square, a scale bar.
 */
export function TrackPicture({ track, className }: { track: Track; className?: string }) {
  const g = useMemo(() => {
    const P = Math.max(track.w, track.h) * 0.05 + 20;
    const w = track.w + 2 * P,
      h = track.h + 2 * P;
    const X = (p: Pt) => p[0] + P;
    const Y = (p: Pt) => track.h - p[1] + P;
    const paths: { d: string; color: string }[] = [];
    let run: string[] = [],
      tone: string | null = null,
      prev: Pt | null = null;
    const flush = () => {
      if (run.length >= 2 && tone) paths.push({ d: 'M' + run.join('L'), color: tone });
    };
    track.pts.forEach((p) => {
      const xy = X(p).toFixed(1) + ',' + Y(p).toFixed(1);
      const t = speedTone(p[2]);
      if (prev && p[3] - prev[3] > 10000) {
        flush();
        run = [];
        tone = null;
      }
      if (tone === null || t !== tone) {
        if (tone !== null) run.push(xy);
        flush();
        tone = t;
        run = [xy];
      } else run.push(xy);
      prev = p;
    });
    flush();
    const first = track.pts[0],
      last = track.pts[track.pts.length - 1];
    const want = Math.max(track.w, 50) / 5;
    const pow = Math.pow(10, Math.floor(Math.log10(want)));
    const m = [1, 2, 5, 10].map((k) => k * pow).reduce((best, x) => (Math.abs(x - want) < Math.abs(best - want) ? x : best));
    return { paths, w, h, a: [X(first), Y(first)], z: [X(last), Y(last)], scale: { m, x: P, y: h - P * 0.4 }, sw: Math.max(w, h) / 190 };
  }, [track]);
  const { sw } = g;
  return (
    <svg viewBox={`0 0 ${g.w.toFixed(0)} ${g.h.toFixed(0)}`} className={className} role="img" aria-label="Трек поездки">
      {g.paths.map((p, i) => (
        <path key={i} d={p.d} fill="none" stroke={p.color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
      ))}
      <circle cx={g.a[0]} cy={g.a[1]} r={sw * 2.6} fill="var(--background)" stroke="#fff" strokeWidth={sw * 0.9} />
      <rect x={g.z[0] - sw * 2.4} y={g.z[1] - sw * 2.4} width={sw * 4.8} height={sw * 4.8} fill="var(--primary)" />
      <g stroke="var(--faint)" strokeWidth={sw * 0.5} fill="var(--faint)">
        <line x1={g.scale.x} x2={g.scale.x + g.scale.m} y1={g.scale.y} y2={g.scale.y} />
        <line x1={g.scale.x} x2={g.scale.x} y1={g.scale.y - sw * 1.6} y2={g.scale.y + sw * 1.6} />
        <line x1={g.scale.x + g.scale.m} x2={g.scale.x + g.scale.m} y1={g.scale.y - sw * 1.6} y2={g.scale.y + sw * 1.6} />
        <text x={g.scale.x + g.scale.m + sw * 3} y={g.scale.y + sw * 2} stroke="none" fontSize={sw * 7} fontFamily="var(--font-mono)">
          {g.scale.m >= 1000 ? num(g.scale.m / 1000, 0) + ' км' : num(g.scale.m, 0) + ' м'}
        </text>
      </g>
    </svg>
  );
}

export function TrackLegend() {
  const steps: [string, string][] = [
    ['#5d636b', 'до 30'],
    ['#8b9098', '30–70'],
    ['#c9ccd1', '70–110'],
    ['#ffffff', '110–140'],
    ['#2f7bff', 'от 140'],
  ];
  return (
    <div className="text-faint flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]">
      {steps.map(([c, l]) => (
        <span key={l} className="inline-flex items-center gap-1.5 font-mono">
          <span className="inline-block h-[3px] w-4" style={{ background: c }} />
          {l}
        </span>
      ))}
      <span>км/ч</span>
      <span className="inline-flex items-center gap-1.5">
        <span className="inline-block size-2.5 rounded-full border border-white" /> начало
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="bg-primary inline-block size-2.5" /> конец
      </span>
    </div>
  );
}

/** The G-G picture: how often the car was at each longitudinal (up: speeding up) and lateral g. */
export function GgPicture({ gg }: { gg: { n: number; range: number; cells: Record<string, number> } }) {
  const { n, range } = gg;
  const max = Math.max(1, ...Object.values(gg.cells));
  const c = n / 2,
    r1 = n / 2 / range;
  return (
    <svg viewBox={`-3 -3 ${n + 6} ${n + 6}`} className="mx-auto h-auto w-full max-w-[340px]" role="img" aria-label="Перегрузки: продольные и боковые">
      <g fill="none" stroke="var(--border)" strokeWidth={0.12}>
        {[0.5, 1, 1.5].map((g) => (
          <circle key={g} cx={c} cy={c} r={(g * n) / 2 / range} stroke={g === 1 ? 'var(--faint)' : 'var(--border)'} />
        ))}
        <line x1={c} x2={c} y1={-1} y2={n + 1} />
        <line x1={-1} x2={n + 1} y1={c} y2={c} />
      </g>
      {Object.entries(gg.cells).map(([k, v]) => {
        const i = Number(k),
          cx = (i % n) + 0.5,
          cy = n - 1 - Math.floor(i / n) + 0.5;
        const t = Math.sqrt(v / max);
        return <rect key={k} x={cx - 0.42} y={cy - 0.42} width={0.84} height={0.84} fill={t > 0.85 ? 'var(--primary)' : '#e8eaed'} opacity={0.15 + 0.85 * t} />;
      })}
      <g fill="var(--faint)" fontSize={1.45} fontFamily="var(--font-sans)" letterSpacing={0.15}>
        <text x={c + 0.6} y={-0.8}>РАЗГОН</text>
        <text x={c + 0.6} y={n + 2.4}>ТОРМОЖЕНИЕ</text>
        <text x={c + r1 + 0.4} y={c - 0.5}>1 g</text>
      </g>
    </svg>
  );
}
