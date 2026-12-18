import { useMemo } from 'react';
import { cn } from '@/lib/utils';
import { isNum, num } from '@/lib/format';

/** The track's tone by speed: grey when slow, white in between, the blue when fast (as the cluster lights the needle). */
export function speedTone(v: number | null | undefined): string {
  if (!isNum(v)) return '#4a4f56';
  if (v < 30) return '#5d636b';
  if (v < 70) return '#8b9098';
  if (v < 110) return '#c9ccd1';
  if (v < 140) return '#ffffff';
  return '#2f7bff';
}

/** Speed over the trip: one thin line (48 points). */
export function Sparkline({ values, className, height = 28 }: { values: (number | null)[] | null | undefined; className?: string; height?: number }) {
  const pts = useMemo(() => {
    const v = (values || []).map((x) => (isNum(x) ? x : 0));
    if (v.length < 2) return '';
    const max = Math.max(60, ...v);
    return v.map((x, i) => ((i / (v.length - 1)) * 200).toFixed(1) + ',' + (30 - (x / max) * 27).toFixed(1)).join(' ');
  }, [values]);
  if (!pts) return <div className={className} style={{ height }} />;
  return (
    <svg viewBox="0 0 200 32" preserveAspectRatio="none" className={cn('w-full', className)} style={{ height }} aria-hidden>
      <line x1="0" x2="200" y1="31.5" y2="31.5" stroke="var(--border)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <polyline points={pts} fill="none" stroke="#c9ccd1" strokeWidth={1.25} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** The track's shape (0..100 points): a white line, the finish in blue. */
export function TrackThumb({ pts, className }: { pts: [number, number][] | null | undefined; className?: string }) {
  if (!pts || pts.length < 2) {
    return (
      <div className={cn('text-faint flex items-center justify-center text-[9px] tracking-widest uppercase', className)} aria-hidden>
        нет gps
      </div>
    );
  }
  let w = 0,
    h = 0;
  pts.forEach((p) => {
    w = Math.max(w, p[0]);
    h = Math.max(h, p[1]);
  });
  const m = Math.max(w, h, 1);
  const z = pts[pts.length - 1];
  return (
    <svg viewBox={`${-m * 0.12} ${-m * 0.12} ${w + m * 0.24} ${h + m * 0.24}`} className={className} aria-hidden>
      <path d={'M' + pts.map((p) => p[0] + ',' + p[1]).join('L')} fill="none" stroke="#e8eaed" strokeWidth={m / 28} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={z[0]} cy={z[1]} r={m / 13} fill="var(--primary)" />
    </svg>
  );
}

/** Kilometres per day for two weeks: white bars, today's in blue. */
export function DayBars({ days, className }: { days: { day: string; km: number | null; n: number }[]; className?: string }) {
  const max = Math.max(1, ...days.map((d) => d.km || 0));
  return (
    <div className={cn('flex h-full items-end gap-[5px]', className)}>
      {days.map((d, i) => {
        const k = (d.km || 0) / max;
        const today = i === days.length - 1;
        return (
          <div
            key={d.day}
            className={cn('flex-1', k > 0 ? (today ? 'bg-primary' : 'bg-foreground') : 'bg-border')}
            style={{ height: k > 0 ? `${Math.max(6, k * 100)}%` : '2px' }}
            title={d.day.split('-').reverse().slice(0, 2).join('.') + ': ' + num(d.km, 1) + ' км'}
          />
        );
      })}
    </div>
  );
}

/** A code to read off the car's screen: each digit in its own outlined cell, a gap after every `group`. */
export function Code({ code, group = 3, className }: { code: string; group?: number; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)} aria-label={code.split('').join(' ')}>
      {code.split('').map((ch, i) => (
        <span key={i} className={cn('fig border-input flex h-14 w-11 items-center justify-center border text-[34px] sm:h-16 sm:w-12 sm:text-[40px]', i > 0 && i % group === 0 && 'ml-3')}>
          {ch}
        </span>
      ))}
    </div>
  );
}

/** A small square that blinks slowly: live (the window open, the bridge on). */
export function Live({ tone = 'primary' }: { tone?: 'primary' | 'ok' | 'warn' }) {
  const c = tone === 'ok' ? 'var(--ok)' : tone === 'warn' ? 'var(--warn)' : 'var(--primary)';
  return <span className="inline-block size-[7px] animate-pulse" style={{ background: c }} />;
}
