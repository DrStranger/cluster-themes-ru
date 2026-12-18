import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getJson, useData } from '@/lib/api';
import type { TripRow, Trips } from '@/lib/types';
import { ago, bytes, dayKey, dayTitle, dur, hm, num, plural, ranges } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Dur, Empty, Failed, Figure, Loading, Note, PageHeader } from '@/components/common';
import { DayBars, Sparkline, TrackThumb } from '@/components/viz';
import { Button } from '@/components/ui/button';

type Thumb = { speed: (number | null)[]; track: [number, number][] | null } | null;
const href = (t: TripRow) => '/t/' + t.car + '/' + t.trip;

/** The little pictures of the trips on this page, asked once per car. */
function useThumbs(trips: TripRow[] | undefined) {
  const [thumbs, setThumbs] = useState<Record<string, Thumb>>({});
  const key = (trips || []).map((t) => t.car + '/' + t.trip + '/' + t.segs).join(',');
  useEffect(() => {
    if (!trips || !trips.length) return;
    const byCar = new Map<string, string[]>();
    trips.forEach((t) => byCar.set(t.car, [...(byCar.get(t.car) || []), t.trip]));
    let gone = false;
    byCar.forEach((list, car) => {
      getJson<Record<string, Thumb>>('/ui/api/thumbs?car=' + encodeURIComponent(car) + '&trips=' + list.map(encodeURIComponent).join(',')).then(
        (r) => {
          if (gone) return;
          setThumbs((old) => {
            const n = { ...old };
            Object.keys(r).forEach((k) => (n[car + '/' + k] = r[k]));
            return n;
          });
        },
        () => {},
      );
    });
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return thumbs;
}

function groups(trips: TripRow[]) {
  const out: { key: string; title: string; list: TripRow[] }[] = [];
  trips.forEach((t) => {
    const key = t.start !== null ? dayKey(t.start) : 'unknown';
    let g = out[out.length - 1];
    if (!g || g.key !== key) {
      g = { key, title: t.start !== null ? dayTitle(t.start) : 'Время неизвестно', list: [] };
      out.push(g);
    }
    g.list.push(t);
  });
  return out;
}

function Tags({ t }: { t: TripRow }) {
  return (
    <>
      {!t.final && <span className="tag">в пути</span>}
      {t.missing.length > 0 && <span className="tag tag-warn">пропуск {ranges(t.missing)}</span>}
    </>
  );
}

/** One trip: a row on a wide screen, two lines on a phone. */
function TripLine({ t, thumb, many }: { t: TripRow; thumb: Thumb | undefined; many: boolean }) {
  const when = t.start !== null ? hm(t.start) + '–' + hm(t.start + t.duration_ms) : t.trip;
  return (
    <Link to={href(t)} className="group border-hair hover:bg-accent block border-b transition-colors">
      {/* wide */}
      <div className="hidden items-center gap-5 py-3.5 md:grid md:grid-cols-[44px_112px_96px_minmax(0,1fr)_92px_84px] lg:grid-cols-[48px_120px_110px_minmax(0,1fr)_100px_92px_64px_72px]">
        <div className="size-11">{thumb !== undefined && <TrackThumb pts={thumb?.track} className="size-full" />}</div>
        <div className="fig text-[22px] font-bold">{when}</div>
        <div className="flex flex-col items-start gap-1.5">
          <span className="text-faint text-[13px]">{dur(t.duration_ms)}</span>
          <span className="flex gap-1">
            <Tags t={t} />
          </span>
        </div>
        <div className="min-w-0">{thumb !== undefined && <Sparkline values={thumb?.speed} />}</div>
        <div className="fig text-right text-[28px]">
          {num(t.km, 1)}
          <span className="u">км</span>
        </div>
        <div className="text-right font-mono text-[13px] text-[#c9ccd1]">{num(t.max.speed)} км/ч</div>
        <div className={cn('hidden text-right font-mono text-[13px] lg:block', (t.max.oil ?? 0) >= 120 ? 'text-warn' : 'text-[#c9ccd1]')}>{num(t.max.oil)}°</div>
        <div className="hidden text-right font-mono text-[13px] text-[#c9ccd1] lg:block">{num(t.max.rpm)}</div>
      </div>
      {/* phone */}
      <div className="py-3.5 md:hidden">
        <div className="flex items-center gap-3">
          <div className="size-10 shrink-0">{thumb !== undefined && <TrackThumb pts={thumb?.track} className="size-full" />}</div>
          <div className="min-w-0 flex-1">
            <div className="fig text-[21px]">{when}</div>
            <div className="text-faint mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
              <span>{dur(t.duration_ms)}</span>
              <span className="font-mono">{num(t.max.speed)} км/ч</span>
              <span className={cn('font-mono', (t.max.oil ?? 0) >= 120 && 'text-warn')}>{num(t.max.oil)}°</span>
              {many && <span>{t.car}</span>}
              <Tags t={t} />
            </div>
          </div>
          <div className="fig text-[28px]">
            {num(t.km, 1)}
            <span className="u">км</span>
          </div>
        </div>
        <div className="mt-2.5 pl-[52px]">{thumb !== undefined && <Sparkline values={thumb?.speed} height={22} />}</div>
      </div>
    </Link>
  );
}

export default function TripsPage() {
  const [sp, setSp] = useSearchParams();
  const p = Number(sp.get('p') || 1) || 1;
  const { data, error, loading, reload } = useData<Trips>('/ui/api/trips' + (p > 1 ? '?p=' + p : ''), 30000);
  const thumbs = useThumbs(data?.trips);
  const gs = useMemo(() => (data ? groups(data.trips) : []), [data]);
  if (error && !data) return <Failed error={error} retry={() => reload()} />;
  if (loading && !data) return <Loading rows={6} />;
  const d = data!;
  const pct = d.disk.pct ?? 0;
  const last = d.trips.find((t) => t.start !== null);
  return (
    <>
      <PageHeader kicker="Журнал поездок" title="Поездки" sub={d.total ? d.total + ' ' + plural(d.total, 'поездка', 'поездки', 'поездок') + ' на сервере · последняя ' + (last ? ago(last.start) : '—') : 'Пока пусто'} />

      <div className="mb-6 space-y-2.5 empty:hidden">
        {d.pending > 0 && (
          <Note tone="warn" title={'Машина просит подключиться: ' + d.pending}>
            Сверьте код и примите её в разделе{' '}
            <Link to="/cars" className="text-white underline underline-offset-4">
              «Машины»
            </Link>
            .
          </Note>
        )}
        {pct >= 100 ? (
          <Note tone="warn" title="Место для поездок кончилось">
            Новые сегменты не принимаются (RECV_MAX_BYTES).
          </Note>
        ) : pct >= 80 ? (
          <Note tone="warn" title="Место для поездок почти кончилось" />
        ) : null}
      </div>

      {/* the readout: the month in big figures, the last two weeks as bars */}
      <div className="grid grid-cols-2 gap-x-6 gap-y-8 border-b pb-8 sm:grid-cols-[auto_auto_auto_1fr] sm:items-end sm:gap-x-12 lg:gap-x-14">
        <Figure label="За 30 дней" size="xl" unit="км" className="col-span-2 sm:col-span-1">
          {num(d.month.km)}
        </Figure>
        <Figure label="Поездок" size="md">
          {d.month.trips}
        </Figure>
        <Figure label="В движении" size="md">
          <Dur ms={d.month.moving_ms} />
        </Figure>
        <div className="col-span-2 sm:col-span-1 sm:justify-self-end">
          <div className="label mb-3 sm:text-right">Две недели, км по дням</div>
          <div className="h-16 w-full sm:w-[300px]">
            <DayBars days={d.days} />
          </div>
        </div>
      </div>
      <div className="text-faint mt-3 flex flex-wrap justify-between gap-x-6 gap-y-1 text-xs">
        <span>
          Диск <span className="font-mono text-[#c9ccd1]">{bytes(d.disk.used)}</span> из {bytes(d.disk.max)}
          {d.disk.free !== null ? ' · свободно на сервере ' + bytes(d.disk.free) : ''}
        </span>
        {d.manyCars && <span>несколько машин</span>}
      </div>

      {!d.trips.length ? (
        <div className="mt-10">
          <Empty title="Поездок пока нет">
            Подключите машину в разделе{' '}
            <Link to="/cars" className="text-white underline underline-offset-4">
              «Машины»
            </Link>
            .
          </Empty>
        </div>
      ) : (
        <>
          <div className="label border-hair mt-10 hidden gap-5 border-b pb-2.5 md:grid md:grid-cols-[44px_112px_96px_minmax(0,1fr)_92px_84px] lg:grid-cols-[48px_120px_110px_minmax(0,1fr)_100px_92px_64px_72px]">
            <span />
            <span>Время</span>
            <span>Длительность</span>
            <span>Скорость</span>
            <span className="text-right">Путь</span>
            <span className="text-right">Макс.</span>
            <span className="hidden text-right lg:block">Масло</span>
            <span className="hidden text-right lg:block">Об/мин</span>
          </div>
          {gs.map((g) => (
            <section key={g.key}>
              <div className="label border-hair flex items-baseline gap-3 border-b pt-7 pb-2.5">
                <span className="!text-[#c9ccd1]">{g.title}</span>
                <span className="font-mono tracking-normal normal-case">{num(g.list.reduce((a, t) => a + (t.km || 0), 0), 1)} км</span>
              </div>
              {g.list.map((t) => (
                <TripLine key={t.car + t.trip} t={t} thumb={thumbs[t.car + '/' + t.trip]} many={d.manyCars} />
              ))}
            </section>
          ))}
        </>
      )}

      {d.pages > 1 && (
        <div className="mt-10 flex items-center justify-center gap-2">
          <Button variant="outline" size="sm" disabled={d.page <= 1} onClick={() => setSp(d.page - 1 > 1 ? { p: String(d.page - 1) } : {})}>
            <ChevronLeft /> Новее
          </Button>
          <span className="text-muted-foreground px-2 font-mono text-sm">
            {d.page} / {d.pages}
          </span>
          <Button variant="outline" size="sm" disabled={d.page >= d.pages} onClick={() => setSp({ p: String(d.page + 1) })}>
            Старее <ChevronRight />
          </Button>
        </div>
      )}
    </>
  );
}
