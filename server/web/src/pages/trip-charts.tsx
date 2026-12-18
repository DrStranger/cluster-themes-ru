import { useMemo } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Chart, Column } from '@/lib/types';
import { dur, hm, isNum, num } from '@/lib/format';

export type Axis = { t0: number; t1: number; off: number | null; cols: number };

/** The page's own colours for a chart's lines, by their order (the server's colours are the old page's). */
const PALETTE = ['#e8eaed', '#2f7bff', '#f0a830', '#8b9098', '#3ddc84', '#ff5a4e', '#5d636b', '#b8c7ff'];
export const colorOf = (chart: Chart, key: string) => PALETTE[Math.max(0, chart.series.findIndex((s) => s.key === key)) % PALETTE.length];

/** The mono ms of a column's middle (server/lib/svg.js Fold: span = t1 - t0 + 1 s over cols). */
const monoOf = (ax: Axis, i: number) => ax.t0 + ((i + 0.5) / ax.cols) * Math.max(1000, ax.t1 - ax.t0 + 1000);

export function timeLabel(ax: Axis, i: number) {
  const m = monoOf(ax, i);
  const short = ax.t1 - ax.t0 < 15 * 60000;
  return ax.off !== null ? hm(m + ax.off, short) : '+' + dur(m - ax.t0);
}

function decOf(unit: string, lo: number, hi: number) {
  if (unit === 'g') return 2;
  if (hi - lo < 5) return 1;
  return 0;
}

type Row = Record<string, number | [number, number] | null> & { i: number };

function rowsOf(chart: Chart, data: Record<string, Column>, cols: number): { rows: Row[]; lo: number; hi: number } {
  const rows: Row[] = [];
  let lo = Infinity,
    hi = -Infinity;
  for (let i = 0; i < cols; i++) rows.push({ i } as Row);
  chart.series.forEach((s) => {
    const c = data[s.key];
    if (!c) return;
    const brk = new Set(c.brk || []);
    for (let i = 0; i < cols; i++) {
      const a = c.v ? c.v[i] : c.lo ? c.lo[i] : null;
      const b = c.v ? c.v[i] : c.hi ? c.hi[i] : null;
      if (!isNum(a) || !isNum(b) || brk.has(i)) {
        rows[i][s.key] = null;
        continue;
      }
      lo = Math.min(lo, a);
      hi = Math.max(hi, b);
      rows[i][s.key] = c.v || s.dash ? (a + b) / 2 : [a, b];
      rows[i][s.key + '__hi'] = b;
    }
  });
  return { rows, lo, hi };
}

function Tip({ active, payload, label, chart, ax }: { active?: boolean; payload?: { dataKey?: unknown; value?: unknown; payload?: unknown }[]; label?: number; chart: Chart; ax: Axis }) {
  if (!active || !payload || !payload.length || typeof label !== 'number') return null;
  const row = (payload[0] as { payload?: Record<string, unknown> }).payload || {};
  const values = new Map<string, unknown>(chart.series.map((s) => [s.key, row[s.key]]));
  return (
    <div className="bg-popover border-input border px-3 py-2 text-xs">
      <div className="mb-1 font-mono font-medium">{timeLabel(ax, label)}</div>
      {chart.series.map((s) => {
        const v = values.get(s.key);
        if (v === undefined || v === null) return null;
        const dec = chart.unit === 'g' ? 2 : chart.unit === 'бар' ? 2 : chart.unit === '' ? 0 : 0;
        const txt = Array.isArray(v) ? (v[0] === v[1] ? num(v[0], dec) : num(v[0], dec) + '…' + num(v[1], dec)) : num(v as number, dec);
        return (
          <div key={s.key} className="flex items-center gap-2 tabular-nums">
            <span className="inline-block h-[2px] w-3" style={{ background: colorOf(chart, s.key) }} />
            <span className="text-muted-foreground">{s.label}</span>
            <span className="ml-auto pl-3 font-mono font-medium">
              {txt}
              {chart.unit ? ' ' + chart.unit : ''}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function TimeChart({ chart, data, ax, height }: { chart: Chart; data: Record<string, Column>; ax: Axis; height?: number }) {
  const { rows, lo, hi } = useMemo(() => rowsOf(chart, data, ax.cols), [chart, data, ax.cols]);
  const ticks = useMemo(() => [0, 1, 2, 3, 4, 5].map((k) => Math.round((k * (ax.cols - 1)) / 5)), [ax.cols]);
  if (!isFinite(lo)) return null;
  const dec = decOf(chart.unit, lo, hi);
  const step = chart.title === 'Передача';
  const h = height ?? (chart.h && chart.h < 140 ? 130 : 190);
  return (
    <div style={{ height: h }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} syncId="trip" margin={{ top: 8, right: 20, bottom: 0, left: 0 }}>
          <defs>
            {chart.series.map((s) => (
              <pattern key={s.key} id={'fill-' + s.key} width="4" height="4" patternUnits="userSpaceOnUse">
                <rect width="4" height="4" fill={colorOf(chart, s.key)} opacity={0.07} />
              </pattern>
            ))}
          </defs>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis
            dataKey="i"
            type="number"
            domain={[0, ax.cols - 1]}
            ticks={ticks}
            tickFormatter={(i: number) => timeLabel(ax, i)}
            tick={{ fontSize: 10.5, fill: 'var(--muted-foreground)', fontFamily: 'var(--font-mono)' }}
            axisLine={false}
            tickLine={false}
            minTickGap={24}
          />
          <YAxis
            width={42}
            domain={step ? [0, Math.max(1, Math.ceil(hi))] : ['auto', 'auto']}
            allowDecimals={dec > 0}
            tickFormatter={(v: number) => num(v, dec)}
            tick={{ fontSize: 10.5, fill: 'var(--muted-foreground)', fontFamily: 'var(--font-mono)' }}
            axisLine={false}
            tickLine={false}
            tickCount={5}
            ticks={step ? Array.from({ length: Math.floor(hi) + 1 }, (_, g) => g).filter((g) => g % 2 === 1 || g === 0) : undefined}
          />
          <Tooltip content={<Tip chart={chart} ax={ax} />} cursor={{ stroke: 'var(--faint)', strokeWidth: 1 }} isAnimationActive={false} />
          {chart.series.map((s) => {
            const c = data[s.key];
            if (!c) return null;
            if (c.v || s.dash) {
              return (
                <Line
                  key={s.key}
                  dataKey={s.key}
                  type={step ? 'stepAfter' : 'monotone'}
                  stroke={colorOf(chart, s.key)}
                  strokeWidth={s.dash ? 1 : 1.3}
                  strokeOpacity={s.dash ? 0.8 : 1}
                  strokeDasharray={s.dash ? '5 4' : undefined}
                  dot={false}
                  activeDot={{ r: 3 }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              );
            }
            // the first line of a chart glows down to the axis; the others are lines over it
            const first = chart.series.findIndex((x) => !x.dash && data[x.key]) === chart.series.indexOf(s);
            return (
              <Area
                key={s.key}
                dataKey={s.key + '__hi'}
                type="monotone"
                stroke={colorOf(chart, s.key)}
                strokeWidth={1.3}
                fill={first ? 'url(#fill-' + s.key + ')' : 'none'}
                fillOpacity={1}
                baseValue="dataMin"
                dot={false}
                activeDot={{ r: 3.5, strokeWidth: 0, fill: colorOf(chart, s.key) }}
                connectNulls={false}
                isAnimationActive={false}
              />
            );
          })}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function Legend({ chart }: { chart: Chart }) {
  if (chart.series.length < 2) return null;
  return (
    <div className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs">
      {chart.series.map((s) => (
        <span key={s.key} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-[2px] w-4" style={{ background: s.dash ? `repeating-linear-gradient(90deg, ${colorOf(chart, s.key)} 0 4px, transparent 4px 6px)` : colorOf(chart, s.key) }} />
          {s.label}
        </span>
      ))}
    </div>
  );
}
