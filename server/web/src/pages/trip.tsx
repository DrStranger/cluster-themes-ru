import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, ChevronDown, Download, ExternalLink } from 'lucide-react';
import { useData } from '@/lib/api';
import type { Trip, TripMore } from '@/lib/types';
import { bytes, dayTitle, dur, hm, isNum, num, plural, ranges } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Dur, Failed, Figure, Loading, Note, Section } from '@/components/common';
import { RunList, TyreTable } from '@/components/runs';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Legend, TimeChart, type Axis } from './trip-charts';
import { GgPicture, TrackLegend, TrackPicture } from './trip-pictures';
import { RbDownloads, qClass } from './racebox';
import { TrackMap } from '@/components/track-map';

function Report({ d }: { d: Trip }) {
  const r = d.report;
  const [all, setAll] = useState(false);
  if (!r) return null;
  if (r.state !== 'ok') {
    return (
      <Section title="Отчёт">
        <Note>{r.state === 'computing' ? 'Отчёт считается: он появится здесь через минуту.' : 'Отчёт появится, когда придёт последний сегмент (или через ' + r.waitH + ' ч).'}</Note>
      </Section>
    );
  }
  const best = ['0-100', '80-120'].map((k) => r.runs.filter((x) => x.kind === k && !x.inexact).sort((a, b) => (a.t_s ?? 99) - (b.t_s ?? 99))[0]);
  const shown = all ? r.runs : r.runs.slice(0, 6);
  return (
    <Section title="Отчёт" sub={r.tg}>
      <div className="space-y-2.5 empty:hidden">
        {r.stale === 'segs' && <Note>Пришли ещё сегменты: отчёт скоро пересчитается.</Note>}
        {r.stale === 'rules' && <Note>Отчёт скоро пересчитается по новым правилам.</Note>}
        {r.partial && <Note>Часть сегментов не дошла: отчёт по тому, что есть.</Note>}
        {r.warnings.map((w, i) => (
          <Note key={i} tone="warn">
            {w}
          </Note>
        ))}
        {r.modes && <Note title={r.modes.list.length > 1 ? 'Режимы езды' : 'Режим езды'}>{r.modes.text}</Note>}
      </div>
      <div className="mt-2 grid grid-cols-2 gap-x-10 gap-y-6 sm:flex sm:gap-x-16">
        {['0–100', '80–120'].map((label, i) => {
          const b = best[i];
          return (
            <Figure
              key={label}
              label={label + ' км/ч'}
              size="lg"
              unit="с"
              tone={b?.record ? 'primary' : undefined}
              hint={
                b ? (
                  <span className="font-mono">
                    {hm(b.at)} · {b.gear[0] ?? '—'}
                    {b.gear[1] && b.gear[1] !== b.gear[0] ? '→' + b.gear[1] : ''} передача{b.record ? ' · рекорд' : ''}
                  </span>
                ) : (
                  'не было'
                )
              }
            >
              {b ? num(b.t_s, 2) : '—'}
            </Figure>
          );
        })}
      </div>
      <div className="mt-8 grid gap-10 xl:grid-cols-[1fr_340px]">
        {r.runs.length > 0 ? (
          <div>
            <div className="label mb-2">Все разгоны · {r.runs.length + r.runsMore}</div>
            <RunList runs={shown} timeOnly withKind />
            {(r.runs.length > 6 || r.runsMore > 0) && (
              <Button variant="ghost" size="sm" className="mt-2 -ml-2" onClick={() => setAll(!all)}>
                {all ? 'Свернуть' : 'Показать все ' + r.runs.length + (r.runsMore ? ' (и ещё ' + r.runsMore + ' не показаны)' : '')}
                <ChevronDown className={all ? 'rotate-180' : ''} />
              </Button>
            )}
            <div className="text-faint mt-2 space-y-1 text-xs">
              {r.notes.inexact && <p>«Неточно»: скорость приходила реже 8 раз в секунду; в рекорды такие не идут.</p>}
              {r.notes.car && <p>«Машина» — время замерила сама машина; без пометки — сервер нашёл разгон в записи поездки.</p>}
            </div>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">Разгонов 0–100 и 80–120 в этой поездке нет.</p>
        )}
        {r.tyres && (
          <div>
            <div className="label mb-2">Шины, бар</div>
            <TyreTable
              rows={[
                { label: 'В начале', w: r.tyres.start },
                { label: 'В движении', w: r.tyres.med },
                { label: 'В конце', w: r.tyres.end },
                { label: 'Разница по оси', w: r.tyres.delta, signed: true },
              ]}
            />
          </div>
        )}
      </div>
    </Section>
  );
}

function Others({ d, ax }: { d: Trip; ax: Axis }) {
  const [open, setOpen] = useState(false);
  const more = useData<TripMore>(open ? '/ui/api/trip?car=' + encodeURIComponent(d.car) + '&trip=' + encodeURIComponent(d.trip) + '&more=1' : null);
  if (!d.others.length) return null;
  const n = d.others.reduce((a, o) => a + o.n, 0);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mt-12 border-t pt-4">
      <CollapsibleTrigger asChild>
        <button className="label hover:!text-foreground flex items-center gap-2 !text-[11px] !text-[var(--muted-foreground)]">
          Остальные датчики · {n} <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-5 grid gap-x-10 lg:grid-cols-2">
        {more.loading && <p className="text-muted-foreground text-sm">Загружаю…</p>}
        {more.data?.others.map((c, i) => (
          <div key={i} className="border-hair border-b py-4">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <div className="text-[13px] font-bold text-white">
                {c.title}
                {c.unit ? <span className="text-faint font-normal">, {c.unit}</span> : null}
              </div>
              <Legend chart={c} />
            </div>
            <TimeChart chart={c} data={more.data!.data} ax={ax} height={140} />
          </div>
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
}

export default function TripPage() {
  const { car = '', trip = '' } = useParams();
  const { data, error, loading, reload } = useData<Trip>('/ui/api/trip?car=' + encodeURIComponent(car) + '&trip=' + encodeURIComponent(trip));
  const back = (
    <Link to="/" className="text-faint hover:text-foreground mb-6 inline-flex items-center gap-1.5 text-sm">
      <ArrowLeft className="size-4" /> Поездки
    </Link>
  );
  if (error && !data)
    return (
      <div>
        {back}
        <Failed error={error} retry={() => reload()} />
      </div>
    );
  if (loading || !data) return <Loading rows={3} />;
  const d = data,
    v = d.view;
  const ax: Axis = { t0: d.t0, t1: d.t1, off: d.off, cols: d.cols };
  const gMax = Math.max(Math.abs(v.g.long[0] ?? 0), Math.abs(v.g.long[1] ?? 0), Math.abs(v.g.lat[0] ?? 0), Math.abs(v.g.lat[1] ?? 0));
  return (
    <>
      {back}
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="label mb-3">{v.timeKnown && v.start !== null ? dayTitle(v.start) : 'Время неизвестно'}</div>
          <h1 className="fig text-[52px] sm:text-[64px]">{v.timeKnown && v.start !== null ? hm(v.start) + '–' + (v.end ? hm(v.end) : '') : d.trip}</h1>
          <div className="text-muted-foreground mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span>{d.car}</span>
            <span className="text-faint">·</span>
            <span>{dur(v.duration_ms)}</span>
            {!v.final && <span className="tag">ещё в пути</span>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                <Download /> Скачать
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild>
                <a href={d.files.csv}>CSV</a>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <a href={d.files.excel}>CSV для Excel</a>
              </DropdownMenuItem>
              {d.files.gpx && (
                <DropdownMenuItem asChild>
                  <a href={d.files.gpx}>GPX (трек)</a>
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {d.track && (
            <Button variant="outline" size="sm" asChild>
              <a href={d.track.osm} target="_blank" rel="noreferrer noopener">
                На карте <ExternalLink />
              </a>
            </Button>
          )}
        </div>
      </div>

      <div className="mt-6 space-y-2.5 empty:hidden">
        {!v.timeKnown && <Note tone="warn">Часы машины не были выставлены: время записи неизвестно, на графиках — минуты от начала.</Note>}
        {v.timeKnown && v.clock === 'partial' && <Note>Часть сегментов записана до того, как машина выставила часы; их время досчитано по соседним.</Note>}
        {v.missing.length > 0 && <Note tone="warn">Пропущены сегменты {ranges(v.missing)}.</Note>}
        {v.lost > 0 && <Note tone="warn">Машина потеряла {v.lost} {plural(v.lost, 'сегмент', 'сегмента', 'сегментов')} этой поездки: на флеше кончилось место.</Note>}
        {v.warn > 0 && <Note>В {v.warn} {plural(v.warn, 'сегменте', 'сегментах', 'сегментах')} были испорченные ячейки — они оставлены пустыми.</Note>}
      </div>

      {/* the readout: the trip's main figures, then the rest smaller */}
      <div className="mt-8 grid grid-cols-2 gap-x-8 gap-y-8 border-y py-8 sm:grid-cols-3 lg:grid-cols-6">
        <Figure label="Путь" size="lg" unit="км" hint={v.dist_src === 'gps' ? 'по GPS' : 'по спидометру'}>
          {num(v.km, 1)}
        </Figure>
        <Figure label="В движении" size="lg" hint={'всего ' + dur(v.duration_ms)}>
          <Dur ms={v.moving_ms} />
        </Figure>
        <Figure label="Средняя" size="lg" unit="км/ч" hint="в движении">
          {num(v.avg)}
        </Figure>
        <Figure label="Максимум" size="lg" unit="км/ч" tone={(v.max.speed ?? 0) >= 140 ? 'primary' : undefined}>
          {num(v.max.speed)}
        </Figure>
        <Figure label="Обороты" size="lg" hint="максимум">
          {num(v.max.rpm)}
        </Figure>
        <Figure label="Наддув" size="lg" unit="кПа" hint={'блок мотора ' + num(v.max.boost_dme)}>
          {num(v.max.boost_fes)}
        </Figure>
      </div>
      <div className="grid grid-cols-3 gap-x-6 gap-y-6 border-b py-6 sm:grid-cols-4 lg:grid-cols-7">
        <Figure label="Масло" size="sm" unit="°C" tone={(v.max.oil ?? 0) >= 120 ? 'warn' : undefined}>
          {num(v.max.oil)}
        </Figure>
        <Figure label="ОЖ" size="sm" unit="°C">
          {num(v.max.coolant)}
        </Figure>
        <Figure label="КПП" size="sm" unit="°C">
          {num(v.max.gearbox)}
        </Figure>
        <Figure label="Впуск" size="sm" unit="°C">
          {num(v.max.intake)}
        </Figure>
        <Figure label="Снаружи" size="sm" unit="°C">
          {num(v.ambient[0], 1)}…{num(v.ambient[1], 1)}
        </Figure>
        <Figure label="Продольные" size="sm" unit="g">
          {num(v.g.long[0], 2)}…{num(v.g.long[1], 2)}
        </Figure>
        <Figure label="Боковые" size="sm" unit="g" hint={'наибольшая ' + num(gMax, 2) + ' g'}>
          {num(v.g.lat[0], 2)}…{num(v.g.lat[1], 2)}
        </Figure>
      </div>

      {(d.track || d.gg) && (
        <div className={cn('mt-12 grid gap-12', d.track && d.gg && 'lg:grid-cols-[1.5fr_1fr]')}>
          {d.track && (
            <div>
              <div className="label mb-4">Трек · {d.track.src === 'pos' ? 'по навигации машины' : 'по GNSS'}</div>
              <TrackMap track={d.track} fallback={<TrackPicture track={d.track} className="h-auto max-h-[440px] w-full" />} />
              <div className="mt-4">
                <TrackLegend />
              </div>
            </div>
          )}
          {d.gg && (
            <div>
              <div className="label mb-4">Перегрузки вместе</div>
              <GgPicture gg={d.gg} />
              <p className="text-faint mt-4 text-xs">Вверх — разгон, вниз — торможение, в стороны — повороты. Чем ярче клетка, тем чаще машина там была; синие — самые частые.</p>
            </div>
          )}
        </div>
      )}

      <Report d={d} />

      {d.racebox && d.racebox.length > 0 && (
        <Section title="RaceBox" sub="Сессии RaceBox, сверенные с этой поездкой">
          {d.racebox.map((x) => (
            <div key={x.id} className="border-hair flex flex-wrap items-center gap-x-5 gap-y-2 border-b py-3">
              <Link to={'/racebox/' + x.car + '/' + x.id} className="fig text-[20px] hover:underline">
                {x.span}
              </Link>
              <span className="text-faint font-mono text-[12px]">{x.hz ?? '—'} Гц</span>
              <span className={qClass(x.q)}>{x.qRu}</span>
              <span className="ml-auto">
                <RbDownloads links={x.links} short />
              </span>
            </div>
          ))}
        </Section>
      )}

      <Section title="Графики" sub="Линия — наибольшее значение за отрезок; наведите или коснитесь, чтобы увидеть от и до.">
        <div>
          {d.charts.map((c) => (
            <div key={c.title} className="border-hair border-b py-5 first:pt-0">
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                <div className="text-[13px] font-bold text-white">
                  {c.title}
                  {c.unit ? <span className="text-faint font-normal">, {c.unit}</span> : null}
                </div>
                <Legend chart={c} />
              </div>
              <TimeChart chart={c} data={d.data} ax={ax} />
            </div>
          ))}
        </div>
      </Section>

      <Others d={d} ax={ax} />

      <p className="text-faint mt-12 font-mono text-[11px]">
        {d.trip} · {v.segs} {plural(v.segs, 'сегмент', 'сегмента', 'сегментов')}
        {v.variants ? ' · другие версии: ' + v.variants : ''} · {num(v.rows)} {plural(v.rows, 'строка', 'строки', 'строк')} · {bytes(v.bytes)}
        {v.app ? ' · Cat Clusters ' + v.app : ''}
        {isNum(v.lost) && v.lost ? ' · потеряно ' + v.lost : ''}
      </p>
    </>
  );
}
