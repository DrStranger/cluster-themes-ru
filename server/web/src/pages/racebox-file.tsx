import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ArrowLeft, RefreshCw, Trash2 } from 'lucide-react';
import { postTo, useData } from '@/lib/api';
import type { RbFile } from '@/lib/types';
import { num } from '@/lib/format';
import { Dur, Failed, Figure, Loading, Note, Section } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Legend, TimeChart, type Axis } from './trip-charts';
import { TrackLegend, TrackPicture } from './trip-pictures';
import { RbDownloads, qClass } from './racebox';
import { TrackMap } from '@/components/track-map';

export default function RaceboxFilePage() {
  const { car = '', id = '' } = useParams();
  const [sp, setSp] = useSearchParams();
  const m = sp.get('m');
  const go = useNavigate();
  const { data, error, loading, reload } = useData<RbFile>('/ui/api/racebox/file?car=' + encodeURIComponent(car) + '&id=' + encodeURIComponent(id) + (m ? '&m=' + encodeURIComponent(m) : ''));
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [ask, setAsk] = useState(false);
  const back = (
    <Link to="/racebox" className="text-faint hover:text-foreground mb-6 inline-flex items-center gap-1.5 text-sm">
      <ArrowLeft className="size-4" /> RaceBox
    </Link>
  );

  async function act(name: 'rematch' | 'delete') {
    setBusy(true);
    setFail(null);
    try {
      const r = await postTo('/racebox/' + name, new URLSearchParams({ car, id }));
      if (r.path === '/racebox') go('/racebox' + (r.m ? '?m=' + encodeURIComponent(r.m) : ''));
      else {
        setSp(r.m ? { m: r.m } : {}, { replace: true });
        reload(true);
      }
    } catch {
      setFail('Не получилось: сервер не принял запрос. Обновите страницу и попробуйте ещё раз.');
    } finally {
      setBusy(false);
      setAsk(false);
    }
  }

  if (error && !data)
    return (
      <div>
        {back}
        <Failed error={error} retry={() => reload()} />
      </div>
    );
  if (loading || !data) return <Loading rows={3} />;
  const d = data;
  const ax: Axis = { t0: d.t0, t1: d.t1, off: d.off, cols: d.cols };
  const st = d.stats;
  return (
    <>
      {back}
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="label mb-3">Сессия RaceBox</div>
          <h1 className="fig text-[44px] sm:text-[56px]">{d.span}</h1>
          <div className="text-muted-foreground mt-3 flex flex-wrap gap-x-3 gap-y-1 text-sm">
            <span className="font-mono text-[13px]">{d.name}</span>
            <span className="text-faint">·</span>
            <span>
              {d.kind.toUpperCase()} · {d.mb} МБ
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => act('rematch')}>
            <RefreshCw /> Сверить заново
          </Button>
          {ask ? (
            <>
              <Button variant="destructive" size="sm" disabled={busy} onClick={() => act('delete')}>
                Удалить
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setAsk(false)}>
                Отмена
              </Button>
            </>
          ) : (
            <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => setAsk(true)}>
              <Trash2 /> Удалить файл
            </Button>
          )}
        </div>
      </div>

      <div className="mt-6 space-y-2.5 empty:hidden">
        {d.message && <Note tone={d.message.tone === 'warn' ? 'warn' : 'ok'}>{d.message.text}</Note>}
        {fail && <Note tone="warn">{fail}</Note>}
        {d.warnings.map((w, i) => (
          <Note key={i}>{w}</Note>
        ))}
      </div>

      <div className="mt-8 grid grid-cols-2 gap-x-8 gap-y-8 border-y py-8 sm:grid-cols-3 lg:grid-cols-6">
        <Figure label="Длительность" size="md" hint={d.from + ' – ' + d.to}>
          <Dur ms={d.t1 - d.t0} />
        </Figure>
        <Figure label="Точек" size="md" hint={d.hz + ' Гц' + (st.gaps ? ' · пропусков больше 0,5 с: ' + st.gaps : '')}>
          {num(d.n)}
        </Figure>
        <Figure label="Максимум" size="md" unit="км/ч" tone={(st.max_kmh ?? 0) >= 140 ? 'primary' : undefined}>
          {num(st.max_kmh)}
        </Figure>
        <Figure label="Путь" size="md" unit="км">
          {num(st.km, 1)}
        </Figure>
        <Figure label="Боковые" size="md" unit="g" hint={'торможение ' + num(st.g_brake, 2) + ' g, разгон ' + num(st.g_acc, 2) + ' g'}>
          {num(st.g_lat, 2)}
        </Figure>
        <Figure label="Спутники" size="md" hint="медиана">
          {num(st.sats)}
        </Figure>
      </div>

      <Section title="Сверка с машиной" sub="Сервер находит поездку по скорости и сдвигает время машины под RaceBox.">
        {d.match.state === 'none' ? (
          <p className="text-muted-foreground text-sm">Сверка с поездками ещё не сделана: обновите страницу через минуту.</p>
        ) : d.match.state === 'empty' ? (
          <p className="text-muted-foreground text-sm">Поездок машины в это время нет (±15 мин). Когда они придут, сверка сделается сама.</p>
        ) : (
          <div>
            {d.match.rows.map((r, i) => (
              <div key={i} className="border-hair grid gap-x-6 gap-y-1.5 border-b py-3 md:grid-cols-[150px_minmax(0,1fr)]">
                <div>
                  {r.tripThere ? (
                    <Link to={'/t/' + d.car + '/' + r.trip} className="fig text-[20px] hover:underline">
                      {r.start}
                    </Link>
                  ) : (
                    <span className="fig text-[20px] !text-[var(--muted-foreground)]">
                      {r.start} <span className="text-faint font-sans text-xs font-normal">удалена</span>
                    </span>
                  )}
                </div>
                <div className="text-[13px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={qClass(r.q)}>{r.qRu}</span>
                    {r.why && <span className="text-faint">{r.why}</span>}
                  </div>
                  <div className="text-muted-foreground mt-1.5 grid gap-x-6 gap-y-0.5 font-mono text-[12px] sm:grid-cols-2">
                    <span>сдвиг: {r.lag}</span>
                    <span>уход часов: {r.drift}</span>
                    <span>скорости: {r.fit}</span>
                    <span>спидометр: {r.speedo}</span>
                  </div>
                </div>
              </div>
            ))}
            {d.match.stale && <p className="text-faint mt-3 text-xs">Сверка скоро пересчитается.</p>}
          </div>
        )}
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="label">Скачать</span>
          <RbDownloads links={d.links} />
          {d.links.src && (
            <a className="text-faint hover:text-foreground text-[12.5px] underline decoration-[var(--faint)] underline-offset-4" href={d.links.src}>
              исходный файл
            </a>
          )}
        </div>
      </Section>

      {d.track && (
        <Section title="Трек RaceBox">
          <TrackMap track={d.track} fallback={<TrackPicture track={d.track} className="h-auto max-h-[440px] w-full" />} />
          <div className="mt-4">
            <TrackLegend />
          </div>
        </Section>
      )}

      {d.charts.length > 0 && (
        <Section title="Графики" sub="Скорость машины показана после сверки: если линии совпадают, время сведено верно.">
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
        </Section>
      )}
    </>
  );
}
