import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { postTo, useData } from '@/lib/api';
import type { Cams } from '@/lib/types';
import { num } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Failed, Loading, Note, PageHeader, Section } from '@/components/common';
import { Button } from '@/components/ui/button';
import { PointsMap, type MapPoint } from '@/components/track-map';

type Mark = Cams['marks'][number];
type Country = Cams['countries'][number];
type Modes = Record<string, { mode: string; mobile: boolean; fetch: boolean }>;

export const field = 'border-input bg-background focus-visible:border-primary h-8 rounded-sm border px-2 text-[13px] text-white outline-none disabled:opacity-40';
const mapHref = (lat: number, lon: number) => {
  const a = lat.toFixed(6),
    b = lon.toFixed(6);
  return 'https://www.openstreetmap.org/?mlat=' + a + '&mlon=' + b + '#map=17/' + a + '/' + b;
};
function MapLink({ lat, lon }: { lat: number; lon: number }) {
  return (
    <a href={mapHref(lat, lon)} target="_blank" rel="noreferrer noopener" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-[12px] whitespace-nowrap">
      на карте <ExternalLink className="size-3" />
    </a>
  );
}

/** A switch in place of the old page's checkbox. */
export function Tick({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} className={cn('inline-flex h-5 w-9 shrink-0 items-center border px-[2px] transition-colors', on ? 'border-primary bg-primary/20' : 'border-input')}>
      <span className={cn('size-3.5 transition-transform', on ? 'bg-primary translate-x-4' : 'bg-faint')} />
    </button>
  );
}

function AcceptMark({ x, busy, act }: { x: Mark; busy: boolean; act: (path: string, f: Record<string, string>) => void }) {
  const a = x.accept && 'kinds' in x.accept ? x.accept : null;
  const [t, setT] = useState(a ? a.t : '');
  const [p, setP] = useState(a ? a.p : '');
  const [v, setV] = useState(a ? a.v : '');
  const [d, setD] = useState(a ? a.d : '');
  const [c, setC] = useState(a ? a.c : '');
  if (x.accept && 'hide' in x.accept) {
    return (
      <Button size="sm" disabled={busy} onClick={() => act('/cams/mark_accept', { id: x.id })}>
        Принять: скрыть камеру
      </Button>
    );
  }
  if (!a) return null;
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        act('/cams/mark_accept', { id: x.id, t, p, v, d, c });
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="label">Тип</span>
        <select className={field} value={t} onChange={(e) => setT(e.target.value)}>
          {a.kinds.map((k) => (
            <option key={k.k} value={k.k}>
              {k.ru}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="label">Место</span>
        <input className={cn(field, 'w-[190px] font-mono')} value={p} onChange={(e) => setP(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="label">Лимит</span>
        <input className={cn(field, 'w-14 font-mono')} value={v} onChange={(e) => setV(e.target.value)} inputMode="numeric" />
      </label>
      <label className="flex flex-col gap-1">
        <span className="label">Курс</span>
        <input className={cn(field, 'w-14 font-mono')} value={d} onChange={(e) => setD(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="label">Страна</span>
        <input className={cn(field, 'w-12 font-mono uppercase')} value={c} onChange={(e) => setC(e.target.value)} maxLength={2} />
      </label>
      <Button size="sm" type="submit" disabled={busy}>
        Принять
      </Button>
    </form>
  );
}

function AddRecord({ d, busy, act }: { d: Cams; busy: boolean; act: (path: string, f: Record<string, string>) => void }) {
  const [f, setF] = useState({ t: d.choices.types[0]?.k || 'fixed', p: '', e: '', v: '', d: '', c: '', u: false, n: '' });
  const set = (k: keyof typeof f, v: string | boolean) => setF((o) => ({ ...o, [k]: v }));
  return (
    <form
      className="grid gap-3 border-t pt-5 sm:grid-cols-2 lg:grid-cols-4"
      onSubmit={(e) => {
        e.preventDefault();
        const out: Record<string, string> = { t: f.t, p: f.p, e: f.e, v: f.v, d: f.d, c: f.c, n: f.n };
        if (f.u) out.u = '1';
        act('/cams/manual_add', out);
      }}
    >
      <div className="label sm:col-span-2 lg:col-span-4">Добавить свою запись</div>
      <label className="flex flex-col gap-1">
        <span className="label">Тип</span>
        <select className={field} value={f.t} onChange={(e) => set('t', e.target.value)}>
          {d.choices.types.map((k) => (
            <option key={k.k} value={k.k}>
              {k.ru}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="label">Место</span>
        <input className={cn(field, 'font-mono')} placeholder="44.81234, 20.45678" value={f.p} onChange={(e) => set('p', e.target.value)} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="label">Конец участка</span>
        <input className={cn(field, 'font-mono')} placeholder="только для участка" value={f.e} onChange={(e) => set('e', e.target.value)} disabled={f.t !== 'average_section'} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="label">Страна</span>
        <select className={field} value={f.c} onChange={(e) => set('c', e.target.value)}>
          <option value="">по месту</option>
          {d.choices.countries.map((c) => (
            <option key={c.cc} value={c.cc}>
              {c.ru}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="label">Лимит, км/ч</span>
        <input className={cn(field, 'font-mono')} inputMode="numeric" value={f.v} onChange={(e) => set('v', e.target.value)} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="label">Направление</span>
        <input className={cn(field, 'font-mono')} placeholder="0–359, оба" value={f.d} onChange={(e) => set('d', e.target.value)} />
      </label>
      <label className="flex flex-col gap-1 sm:col-span-2 lg:col-span-1">
        <span className="label">Заметка</span>
        <input className={field} maxLength={80} value={f.n} onChange={(e) => set('n', e.target.value)} />
      </label>
      <div className="flex items-end justify-between gap-3">
        <span className="text-muted-foreground flex h-8 items-center gap-2 text-[13px]">
          <Tick on={f.u} onChange={(v) => set('u', v)} label="неофициально" /> неофициально
        </span>
        <Button size="sm" type="submit" disabled={busy}>
          Добавить
        </Button>
      </div>
    </form>
  );
}

const GRID = 'lg:grid-cols-[minmax(0,1.3fr)_150px_70px_70px_80px_minmax(0,1.7fr)_70px]';

export default function CamsPage() {
  const [sp, setSp] = useSearchParams();
  const m = sp.get('m');
  const { data, error, loading, reload } = useData<Cams>('/ui/api/cams' + (m ? '?m=' + encodeURIComponent(m) : ''));
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [where, setWhere] = useState<string | null>(null);
  const [modes, setModes] = useState<Modes>({});
  const [srcOn, setSrcOn] = useState<Record<string, boolean>>({});
  const [q, setQ] = useState('');
  const [onlyData, setOnlyData] = useState(false);

  // the forms start from what the server says, each time it says something new
  useEffect(() => {
    if (!data) return;
    const mo: Modes = {};
    data.countries.forEach((c) => (mo[c.cc] = { mode: c.mode, mobile: c.mobile, fetch: c.fetch }));
    setModes(mo);
    const so: Record<string, boolean> = {};
    data.sources.forEach((s) => (so[s.id] = s.on));
    setSrcOn(so);
  }, [data]);

  async function act(section: string, path: string, fields: Record<string, string>) {
    setBusy(true);
    setFail(null);
    setWhere(section);
    try {
      const r = await postTo(path, new URLSearchParams(fields));
      setSp(r.m ? { m: r.m } : {}, { replace: true });
      reload(true);
    } catch {
      setFail('Не получилось: сервер не принял запрос. Обновите страницу и попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  }

  const changedModes = useMemo(() => (data ? data.countries.filter((c) => modes[c.cc] && (modes[c.cc].mode !== c.mode || modes[c.cc].mobile !== c.mobile || modes[c.cc].fetch !== c.fetch)).length : 0), [data, modes]);
  const changedSrc = useMemo(() => (data ? data.sources.filter((s) => srcOn[s.id] !== undefined && srcOn[s.id] !== s.on).length : 0), [data, srcOn]);

  if (error && !data) return <Failed error={error} retry={() => reload()} />;
  if (loading && !data) return <Loading rows={6} />;
  const d = data!;
  const msg = d.message;
  /** The message after a button, under the part that sent it. */
  const here = (section: string) =>
    (msg || fail) && where === section ? (
      <div className="mb-5 space-y-2">
        {msg && <Note tone={msg.tone === 'warn' ? 'warn' : 'ok'}>{msg.text}</Note>}
        {fail && <Note tone="warn">{fail}</Note>}
      </div>
    ) : null;
  const shown = d.countries.filter((c) => (!q || c.ru.toLowerCase().includes(q.toLowerCase()) || c.cc.toLowerCase() === q.toLowerCase()) && (!onlyData || c.total > 0));
  const saveModes = () => {
    const f: Record<string, string> = { cs: d.countries.map((c) => c.cc).join(',') };
    d.countries.forEach((c) => {
      const x = modes[c.cc] || c;
      f['m_' + c.cc] = x.mode;
      if (x.mobile) f['b_' + c.cc] = '1';
      if (x.fetch) f['f_' + c.cc] = '1';
    });
    act('countries', '/cams/modes', f);
  };
  const saveSources = () => {
    const f: Record<string, string> = { ss: d.sources.map((s) => s.id).join(',') };
    d.sources.forEach((s) => {
      if (srcOn[s.id] ?? s.on) f['s_' + s.id] = '1';
    });
    act('sources', '/cams/sources', f);
  };
  const setMode = (c: Country, k: 'mode' | 'mobile' | 'fetch', v: string | boolean) =>
    setModes((o) => ({ ...o, [c.cc]: { ...(o[c.cc] || { mode: c.mode, mobile: c.mobile, fetch: c.fetch }), [k]: v } }));
  const totals = d.countries.reduce((a, c) => a + c.total, 0);

  return (
    <>
      <PageHeader kicker="Дорога" title="Камеры" sub="База камер для машины: страны, источники, отметки, пакеты" />
      <div className="mb-6 space-y-2.5 empty:hidden">
        {msg && !where && <Note tone={msg.tone === 'warn' ? 'warn' : 'ok'}>{msg.text}</Note>}
        {d.lines.map((l, i) => (
          <Note key={i} tone={l.tone === 'warn' ? 'warn' : 'info'}>
            {l.text}
          </Note>
        ))}
      </div>

      {/* the readout */}
      <div className="grid grid-cols-2 gap-x-8 gap-y-8 border-y py-8 sm:grid-cols-4">
        <div>
          <div className="label mb-3">Камер в базе</div>
          <div className="fig text-[44px] sm:text-[56px]">{num(totals)}</div>
        </div>
        <div>
          <div className="label mb-3">Стран с камерами</div>
          <div className="fig text-[44px] sm:text-[56px]">{d.countries.filter((c) => c.total > 0).length}</div>
        </div>
        <div>
          <div className="label mb-3">Отметок ждут</div>
          <div className={cn('fig text-[44px] sm:text-[56px]', d.marksTotal > 0 && '!text-warn')}>{d.marksTotal}</div>
        </div>
        <div>
          <div className="label mb-3">Своих записей</div>
          <div className="fig text-[44px] sm:text-[56px]">{d.manualTotal}</div>
        </div>
      </div>

      {d.attention.length > 0 && (
        <Section title="Внимание" className="mt-10">
          <div id="accepted">{here('attention')}</div>
          <ul className="space-y-3">
            {d.attention.map((a, i) => (
              <li key={i} className="border-warn flex flex-col gap-3 border-l-2 pl-3.5 text-sm sm:flex-row sm:items-center sm:justify-between">
                <span className="text-warn">{a.text}</span>
                {a.held && (
                  <Button size="sm" variant="outline" className="shrink-0" disabled={busy} onClick={() => act('attention', '/cams/accept_held', { source: a.held!.source, cc: a.held!.cc, held: a.held!.held })}>
                    Принять новое
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section
        title="Страны"
        sub="«Только зона» — в машине нет точных мест, только участки дороги вокруг них. «Выключено» — данных страны в машине нет вовсе."
        actions={
          <Button size="sm" disabled={busy} onClick={saveModes}>
            Сохранить{changedModes ? ' · ' + changedModes : ''}
          </Button>
        }
      >
        <div id="saved">{here('countries')}</div>
        <div className="mb-4 flex flex-wrap items-center gap-4">
          <input className={cn(field, 'w-56')} placeholder="Найти страну" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Найти страну" />
          <span className="text-muted-foreground flex items-center gap-2 text-[13px]">
            <Tick on={onlyData} onChange={setOnlyData} label="только с камерами" /> только с камерами
          </span>
        </div>
        <div className={cn('label border-hair hidden gap-4 border-b pb-2.5 lg:grid', GRID)}>
          <span>Страна</span>
          <span>Режим</span>
          <span>Мобильные</span>
          <span>Собирать</span>
          <span className="text-right">Камер</span>
          <span>Источники · закон</span>
          <span className="text-right">Свежесть</span>
        </div>
        {shown.map((c) => {
          const x = modes[c.cc] || c;
          const dirty = x.mode !== c.mode || x.mobile !== c.mobile || x.fetch !== c.fetch;
          return (
            <div key={c.cc} className={cn('border-hair grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2.5 border-b py-3', GRID, dirty && 'bg-primary/5')}>
              <div className="min-w-0">
                <div className="text-[15px] text-white">
                  {c.ru} <span className="text-faint font-mono text-[11px]">{c.cc}</span>
                </div>
                <div className="text-faint mt-0.5 text-[11.5px] lg:hidden">
                  {num(c.total)} камер{c.hidden ? ' · скрыто ' + c.hidden : ''} · {c.fresh}
                </div>
              </div>
              <select className={cn(field, 'lg:w-full')} value={x.mode} onChange={(e) => setMode(c, 'mode', e.target.value)} aria-label={'Режим: ' + c.ru}>
                {d.choices.modes.map((mo) => (
                  <option key={mo.mo} value={mo.mo}>
                    {mo.ru}
                  </option>
                ))}
              </select>
              <div className="col-span-2 flex gap-6 lg:contents">
                <span className="text-faint flex items-center gap-2 text-[12px]">
                  <Tick on={x.mobile} onChange={(v) => setMode(c, 'mobile', v)} label={'Мобильные: ' + c.ru} />
                  <span className="lg:hidden">мобильные</span>
                </span>
                <span className="text-faint flex items-center gap-2 text-[12px]">
                  <Tick on={x.fetch} onChange={(v) => setMode(c, 'fetch', v)} label={'Собирать: ' + c.ru} />
                  <span className="lg:hidden">собирать</span>
                </span>
              </div>
              <div className="fig hidden text-right text-[22px] lg:block">
                {num(c.total)}
                {c.hidden ? <div className="text-faint font-sans text-[10.5px] font-normal">скрыто {c.hidden}</div> : null}
              </div>
              <div className="text-faint col-span-2 text-[12px] leading-snug lg:col-span-1">
                {c.sources && <div className="font-mono text-[11.5px] text-[#c9ccd1]">{c.sources}</div>}
                <div>
                  {c.legal === 'unclear' ? <span className="text-warn">закон неясен </span> : null}
                  {c.note}
                </div>
              </div>
              <div className="text-faint hidden text-right font-mono text-[12px] lg:block">{c.fresh}</div>
            </div>
          );
        })}
        {!shown.length && <p className="text-muted-foreground py-6 text-sm">Ничего не нашлось.</p>}
        <div className="mt-4 flex justify-end">
          <Button size="sm" disabled={busy} onClick={saveModes}>
            Сохранить{changedModes ? ' · ' + changedModes : ''}
          </Button>
        </div>
      </Section>

      <Section
        title="Источники"
        sub="«Совпали» — записи источника, которые слились с камерой другого источника; «Новых» — камеры, которые есть только у него."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => act('sources', '/cams/refresh', {})} title="Внеочередной сбор Сербии и соседей">
              <RefreshCw /> Обновить сейчас
            </Button>
            <Button size="sm" disabled={busy} onClick={saveSources}>
              Сохранить{changedSrc ? ' · ' + changedSrc : ''}
            </Button>
          </div>
        }
      >
        <div id="refresh">{here('sources')}</div>
        <div className="label border-hair hidden gap-4 border-b pb-2.5 sm:grid sm:grid-cols-[36px_minmax(0,1fr)_110px_80px_80px_80px]">
          <span />
          <span>Источник</span>
          <span className="text-right">Приход</span>
          <span className="text-right">Записей</span>
          <span className="text-right">Совпали</span>
          <span className="text-right">Новых</span>
        </div>
        {d.sources.map((s) => (
          <div key={s.id} className="border-hair grid grid-cols-[36px_minmax(0,1fr)] items-start gap-x-4 gap-y-1 border-b py-3 sm:grid-cols-[36px_minmax(0,1fr)_110px_80px_80px_80px]">
            <div className="pt-0.5">
              <Tick on={srcOn[s.id] ?? s.on} onChange={(v) => setSrcOn((o) => ({ ...o, [s.id]: v }))} label={'Вкл.: ' + s.id} />
            </div>
            <div className="min-w-0">
              <div className="text-[14px] text-white">
                <span className="font-mono text-[12.5px]">{s.id}</span> <span className="text-muted-foreground">· {s.ru}</span>
              </div>
              <a href={s.link} target="_blank" rel="noreferrer noopener" className="text-faint hover:text-foreground mt-0.5 inline-flex items-center gap-1 text-[11.5px]">
                {s.lic} <ExternalLink className="size-3" />
              </a>
              <div className="text-faint mt-1 font-mono text-[11.5px] sm:hidden">
                {s.last} · {num(s.count)} записей · совпали {num(s.merged)} · новых {num(s.added)}
              </div>
            </div>
            <div className="text-faint hidden text-right font-mono text-[12px] sm:block">{s.last}</div>
            <div className="hidden text-right font-mono text-[12px] text-[#c9ccd1] sm:block">{num(s.count)}</div>
            <div className="text-faint hidden text-right font-mono text-[12px] sm:block">{num(s.merged)}</div>
            <div className="text-faint hidden text-right font-mono text-[12px] sm:block">{num(s.added)}</div>
          </div>
        ))}
        {d.files.length > 0 && (
          <div className="mt-5 space-y-2">
            {d.files.map((t, i) => (
              <Note key={i}>{t}</Note>
            ))}
          </div>
        )}
      </Section>

      <Section title="Отметки из машины" sub="Водитель нажимает кнопку, проехав камеру; место уже сдвинуто назад по ходу на 2 секунды.">
        <div id="mark">{here('marks')}</div>
        {(d.marks.length > 0 || d.manual.length > 0 || d.hidden.length > 0) && (
          <div className="mb-6">
            <PointsMap
              points={([] as MapPoint[])
                .concat(d.marks.map((x) => ({ lat: x.lat, lon: x.lon, kind: 'mark' as const, label: x.when + ' · ' + x.kindRu })))
                .concat(d.manual.map((x) => ({ lat: x.lat, lon: x.lon, kind: 'own' as const, label: x.typeRu + (x.maxspeed ? ' ' + x.maxspeed + ' км/ч' : '') + (x.note ? ' · ' + x.note : '') })))
                .concat(d.hidden.map((x) => ({ lat: x.lat, lon: x.lon, kind: 'hidden' as const, label: 'скрыта: ' + x.typeRu })))}
            />
            <div className="text-faint mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block size-2.5 rounded-full bg-[#f0a830]" /> отметки из машины
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block size-2.5 rounded-full bg-[#e8eaed]" /> свои записи
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block size-2.5 rounded-full bg-[#5d636b]" /> скрытые
              </span>
            </div>
          </div>
        )}
        {!d.marks.length ? (
          <p className="text-muted-foreground text-sm">Отметок нет. Машина пришлёт их, когда водитель нажмёт кнопку.</p>
        ) : (
          <div>
            {d.marks.map((x) => (
              <div key={x.id} className="border-hair border-b py-4">
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <span className="fig text-[20px]">{x.when}</span>
                  <span className="text-white">{x.kindRu}</span>
                  <span className="text-faint font-mono text-[12.5px]">{num(x.kmh)} км/ч</span>
                  <span className="text-muted-foreground text-[13px]">ближайшая: {x.near}</span>
                  <MapLink lat={x.lat} lon={x.lon} />
                </div>
                <div className="mt-3 flex flex-wrap items-end gap-3">
                  <AcceptMark x={x} busy={busy} act={(p, f) => act('marks', p, f)} />
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => act('marks', '/cams/mark_reject', { id: x.id })}>
                    Отклонить
                  </Button>
                </div>
              </div>
            ))}
            {d.marksTotal > d.marks.length && <p className="text-faint mt-3 text-xs">Показаны {d.marks.length} последних из {num(d.marksTotal)}.</p>}
          </div>
        )}
      </Section>

      <Section title="Свои записи">
        <div id="man">{here('manual')}</div>
        {!d.manual.length ? (
          <p className="text-muted-foreground mb-6 text-sm">Своих записей нет.</p>
        ) : (
          <div className="mb-6">
            {d.manual.map((x) => (
              <div key={x.id} className="border-hair flex flex-wrap items-center gap-x-5 gap-y-1 border-b py-3 text-[13px]">
                <span className="text-white">
                  {x.typeRu}
                  {x.unofficial && <span className="text-faint"> (неофиц.)</span>}
                </span>
                <span className="font-mono text-[#c9ccd1]">{x.maxspeed ? x.maxspeed + ' км/ч' : '—'}</span>
                <span className="text-faint font-mono">{x.dir}</span>
                <span className="text-muted-foreground">{x.ccRu}</span>
                {x.note && <span className="text-muted-foreground">«{x.note}»</span>}
                <MapLink lat={x.lat} lon={x.lon} />
                <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive ml-auto" disabled={busy} onClick={() => act('manual', '/cams/manual_del', { id: x.id })}>
                  Удалить
                </Button>
              </div>
            ))}
            {d.manualTotal > d.manual.length && <p className="text-faint mt-3 text-xs">Показаны {d.manual.length} из {num(d.manualTotal)}.</p>}
          </div>
        )}
        <AddRecord d={d} busy={busy} act={(p, f) => act('manual', p, f)} />
      </Section>

      <Section title="Скрытые">
        <div id="unhidden">{here('hidden')}</div>
        {!d.hidden.length ? (
          <p className="text-muted-foreground text-sm">Скрытых камер нет.</p>
        ) : (
          d.hidden.map((x) => (
            <div key={x.mark} className="border-hair flex flex-wrap items-center gap-x-5 gap-y-1 border-b py-3 text-[13px]">
              <span className="text-white">{x.typeRu}</span>
              <span className="font-mono text-[#c9ccd1]">{x.maxspeed ? x.maxspeed + ' км/ч' : '—'}</span>
              <span className="text-muted-foreground">{x.ccRu}</span>
              <MapLink lat={x.lat} lon={x.lon} />
              <Button size="sm" variant="outline" className="ml-auto" disabled={busy} onClick={() => act('hidden', '/cams/unhide', { id: x.mark })}>
                Вернуть
              </Button>
            </div>
          ))
        )}
      </Section>

      <Section title="Пакеты">
        {!d.packs.length ? (
          <p className="text-muted-foreground text-sm">Пакетов пока нет.</p>
        ) : (
          <div className="grid grid-cols-2 gap-x-8 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
            {d.packs.map((p) => (
              <div key={p.set}>
                <div className="label mb-3">
                  {p.set} · №{num(p.serial)}
                </div>
                <div className="fig text-[34px]">
                  {num(p.count)}
                  <span className="u">камер</span>
                </div>
                <div className="text-faint mt-2 font-mono text-[11.5px]">
                  {p.size} · {p.built}
                </div>
              </div>
            ))}
          </div>
        )}
        {d.dups && (
          <Note tone={d.dups.tone === 'warn' ? 'warn' : 'info'} className="mt-6">
            {d.dups.text}
          </Note>
        )}
      </Section>

      <div className="text-faint mt-12 space-y-1.5 border-t pt-4 text-xs">
        {d.footer.map((t, i) => (
          <p key={i}>{t}</p>
        ))}
      </div>
    </>
  );
}
