import { useState } from 'react';
import { useData } from '@/lib/api';
import type { Mark, Records, Run } from '@/lib/types';
import { dateTime, isNum, num } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Empty, Failed, Figure, Loading, PageHeader, Section } from '@/components/common';
import { RunTags, TripLink, gearText } from '@/components/runs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

const cond = (r: Run) =>
  gearText(r.gear) + ' передача · снаружи ' + (isNum(r.ambient_c) ? num(r.ambient_c) + '°' : '—') + ' · масло ' + (isNum(r.oil_c) ? num(r.oil_c) + '°' : '—') + (r.mode ? ' · ' + r.mode : '');

/** The best ten: a thin bar each, as long as the best time is to its own (the best one full and blue). */
function Ranking({ runs, car, withKind }: { runs: Run[]; car: string; withKind?: boolean }) {
  const best = Math.min(...runs.map((r) => r.t_s ?? Infinity));
  return (
    <ol>
      {runs.map((r, i) => {
        const k = isNum(r.t_s) && isFinite(best) ? best / r.t_s : 0;
        return (
          <li key={i} className="border-hair grid grid-cols-[2rem_5.5rem_1fr] items-center gap-x-4 border-b py-3 sm:grid-cols-[2.5rem_6.5rem_1fr]">
            <span className="text-faint font-mono text-sm">{withKind ? '' : String(i + 1).padStart(2, '0')}</span>
            <span className={cn('fig text-[24px]', i === 0 && !withKind && '!text-primary')}>
              {num(r.t_s, 2)}
              <span className="u">с</span>
            </span>
            <div className="min-w-0">
              <div className="bg-border h-[3px]">
                <div className={cn('h-full', i === 0 && !withKind ? 'bg-primary' : 'bg-foreground')} style={{ width: Math.max(3, k * 100) + '%', opacity: i === 0 ? 1 : 0.35 + 0.5 * k }} />
              </div>
              <div className="text-faint mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px]">
                {withKind && <span className="text-muted-foreground">{r.label}</span>}
                <span className="font-mono">
                  <TripLink car={car} r={r} label={dateTime(r.at)} />
                </span>
                <span className="hidden font-mono sm:inline">{cond(r)}</span>
                <RunTags r={{ ...r, record: false }} />
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Other({ label, m, unit, dec, car }: { label: string; m: Mark; unit: string; dec: number; car: string }) {
  if (!m) return null;
  return (
    <Figure label={label} size="md" unit={unit} hint={<TripLink car={car} r={m} label={dateTime(m.at)} />}>
      {num(m.v, dec)}
    </Figure>
  );
}

export default function RecordsPage() {
  const { data, error, loading, reload } = useData<Records>('/ui/api/records');
  const [tab, setTab] = useState<'0-100' | '80-120' | 'last'>('0-100');
  if (error && !data) return <Failed error={error} retry={() => reload()} />;
  if (loading || !data) return <Loading />;
  const many = data.cars.length > 1;
  return (
    <>
      <PageHeader kicker="Лучшее" title="Рекорды" sub="Разгоны 0–100 и 80–120, скорость, перегрузки и шины" />
      {!data.cars.length && <Empty title="Разгонов пока нет">{data.empty}</Empty>}
      {data.cars.map((c) => {
        const has = c.top['0-100'].length || c.top['80-120'].length || c.last.length;
        const shown = [...c.top['0-100'], ...c.top['80-120'], ...c.last];
        const list = tab === 'last' ? c.last : c.top[tab];
        return (
          <div key={c.car} className={many ? 'mb-16' : ''}>
            {many && <div className="label mb-4 !text-white">{c.car}</div>}
            {has ? (
              <>
                <div className="grid gap-y-8 border-y py-8 sm:grid-cols-2 sm:gap-x-12">
                  {(['0-100', '80-120'] as const).map((k) => {
                    const r = c.top[k][0];
                    return (
                      <Figure
                        key={k}
                        label={'Лучшее ' + (k === '0-100' ? '0–100' : '80–120') + ' км/ч'}
                        size="xl"
                        unit="с"
                        hint={
                          r ? (
                            <>
                              <span className="font-mono">
                                <TripLink car={c.car} r={r} label={dateTime(r.at)} />
                              </span>
                              <span className="text-faint mt-1 block font-mono">{cond(r)}</span>
                            </>
                          ) : undefined
                        }
                      >
                        {r ? num(r.t_s, 2) : '—'}
                      </Figure>
                    );
                  })}
                </div>
                <Section
                  title={tab === 'last' ? 'Последние разгоны' : 'Десять лучших'}
                  actions={
                    <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
                      <TabsList>
                        <TabsTrigger value="0-100">0–100</TabsTrigger>
                        <TabsTrigger value="80-120">80–120</TabsTrigger>
                        <TabsTrigger value="last">Последние</TabsTrigger>
                      </TabsList>
                    </Tabs>
                  }
                >
                  {list.length ? <Ranking runs={list} car={c.car} withKind={tab === 'last'} /> : <p className="text-muted-foreground text-sm">Пока нет.</p>}
                  {shown.some((r) => r.car) && <p className="text-faint mt-4 text-xs">{data.carNote}</p>}
                </Section>
              </>
            ) : (
              <Empty title="Разгонов пока нет">{data.empty}</Empty>
            )}
            {(c.other.max_kmh || c.other.g_lat || c.other.g_brake || c.other.longest) && (
              <Section title="Прочие рекорды">
                <div className="grid grid-cols-2 gap-x-8 gap-y-8 lg:grid-cols-4">
                  <Other label="Скорость" m={c.other.max_kmh} unit="км/ч" dec={0} car={c.car} />
                  <Other label="Боковое ускорение" m={c.other.g_lat} unit="g" dec={2} car={c.car} />
                  <Other label="Торможение" m={c.other.g_brake} unit="g" dec={2} car={c.car} />
                  <Other label="Самая длинная" m={c.other.longest} unit="км" dec={1} car={c.car} />
                </div>
              </Section>
            )}
            {c.tyres.length > 0 && (
              <Section title="Шины за последние поездки" sub="Давление в движении, бар; мелко — разница с соседним колесом той же оси">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="label pl-0">Поездка</TableHead>
                      {(['fl', 'fr', 'rl', 'rr'] as const).map((w) => (
                        <TableHead key={w} className="label text-right">
                          {{ fl: 'ПЛ', fr: 'ПП', rl: 'ЗЛ', rr: 'ЗП' }[w]}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {c.tyres.map((h) => (
                      <TableRow key={h.trip}>
                        <TableCell className="pl-0 font-mono text-[12.5px]">
                          <TripLink car={c.car} r={h} label={dateTime(h.at)} />
                        </TableCell>
                        {(['fl', 'fr', 'rl', 'rr'] as const).map((w) => {
                          const v = h.med ? h.med[w] : null,
                            dl = h.delta ? h.delta[w] : null;
                          return (
                            <TableCell key={w} className="text-right">
                              <span className="fig text-[18px]">{num(v, 2)}</span>
                              {isNum(dl) && <span className="text-faint ml-1.5 hidden font-mono text-[11px] sm:inline">{(dl > 0 ? '+' : '') + num(dl, 2)}</span>}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Section>
            )}
          </div>
        );
      })}
    </>
  );
}
