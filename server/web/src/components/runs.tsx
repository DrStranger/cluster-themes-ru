import { Link } from 'react-router';
import type { Run, Wheels } from '@/lib/types';
import { dateTime, hm, isNum, num, WHEEL } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const gearText = (g: [number | null, number | null]) => (g[0] === null ? '—' : String(g[0]) + (g[1] !== null && g[1] !== g[0] ? '→' + g[1] : ''));

export function RunTags({ r }: { r: Run }) {
  return (
    <>
      {r.record && <span className="tag">рекорд</span>}
      {r.inexact && <span className="tag tag-dim">неточно</span>}
      {r.car && <span className="tag tag-dim">машина</span>}
    </>
  );
}

export function TripLink({ car, r, label }: { car: string; r: { trip: string | null; tripThere: boolean }; label: string }) {
  if (r.trip && r.tripThere) {
    return (
      <Link to={'/t/' + car + '/' + r.trip} className="text-foreground decoration-faint underline underline-offset-4 hover:decoration-white">
        {label}
      </Link>
    );
  }
  return (
    <span>
      {label}
      {r.trip && <span className="text-faint"> (поездка удалена)</span>}
    </span>
  );
}

/** Runs as a table on wide screens and as a list on phones; timeOnly: the time of day (a trip's own runs). */
export function RunList({ runs, car, numbered, withKind, timeOnly }: { runs: Run[]; car?: string; numbered?: boolean; withKind?: boolean; timeOnly?: boolean }) {
  const when = (r: Run) => (timeOnly ? hm(r.at) : dateTime(r.at));
  return (
    <>
      <div className="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {numbered && <TableHead className="label w-10">№</TableHead>}
              {withKind && <TableHead className="label">Замер</TableHead>}
              <TableHead className="label">Время</TableHead>
              <TableHead className="label">{timeOnly ? 'Когда' : 'Поездка'}</TableHead>
              <TableHead className="label">Передача</TableHead>
              <TableHead className="label text-right">Снаружи</TableHead>
              <TableHead className="label text-right">Масло</TableHead>
              <TableHead className="label">Режим / КПП</TableHead>
              {timeOnly && <TableHead className="label text-right">Макс. g</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs.map((r, i) => (
              <TableRow key={i}>
                {numbered && <TableCell className="text-faint font-mono">{i + 1}</TableCell>}
                {withKind && <TableCell className="text-muted-foreground">{r.label}</TableCell>}
                <TableCell>
                  <div className="flex items-center gap-2">
                    <span className={cn('fig text-[19px]', r.record && '!text-primary')}>
                      {num(r.t_s, 2)}
                      <span className="u">с</span>
                    </span>
                    <RunTags r={r} />
                  </div>
                </TableCell>
                <TableCell className="font-mono text-[13px]">{car ? <TripLink car={car} r={r} label={when(r)} /> : when(r)}</TableCell>
                <TableCell className="font-mono text-[13px]">{gearText(r.gear)}</TableCell>
                <TableCell className="text-right font-mono text-[13px]">{isNum(r.ambient_c) ? num(r.ambient_c) + '°' : '—'}</TableCell>
                <TableCell className="text-right font-mono text-[13px]">{isNum(r.oil_c) ? num(r.oil_c) + '°' : '—'}</TableCell>
                <TableCell className="text-muted-foreground text-[13px]">{r.mode || '—'}</TableCell>
                {timeOnly && <TableCell className="text-right font-mono text-[13px]">{num(r.max_g, 2)}</TableCell>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul className="md:hidden">
        {runs.map((r, i) => (
          <li key={i} className="border-hair flex items-start gap-3 border-b py-3">
            {numbered && <span className="text-faint w-5 pt-1 font-mono text-sm">{i + 1}</span>}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                {withKind && <span className="text-muted-foreground text-sm">{r.label}</span>}
                <span className={cn('fig text-[20px]', r.record && '!text-primary')}>
                  {num(r.t_s, 2)}
                  <span className="u">с</span>
                </span>
                <RunTags r={r} />
              </div>
              <div className="text-faint mt-1 font-mono text-[11.5px]">
                {car ? <TripLink car={car} r={r} label={when(r)} /> : when(r)} · {gearText(r.gear)} · {isNum(r.ambient_c) ? num(r.ambient_c) + '°' : '—'} · масло {isNum(r.oil_c) ? num(r.oil_c) + '°' : '—'}
                {r.mode ? ' · ' + r.mode : ''}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Tyres: a row per moment, a column per wheel. */
export function TyreTable({ rows }: { rows: { label: string; w: Wheels | null; dec?: number; signed?: boolean }[] }) {
  const W = ['fl', 'fr', 'rl', 'rr'] as const;
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="pl-0" />
          {W.map((w) => (
            <TableHead key={w} className="label text-right">
              {WHEEL[w]}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.label} className="hover:bg-transparent">
            <TableCell className="text-muted-foreground pl-0 text-[13px]">{r.label}</TableCell>
            {W.map((w) => {
              const v = r.w ? r.w[w] : null;
              return (
                <TableCell key={w} className={cn('text-right font-mono text-[13px]', r.signed && 'text-faint')}>
                  {isNum(v) ? (r.signed && v > 0 ? '+' : '') + num(v, r.dec ?? 2) : '—'}
                </TableCell>
              );
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
