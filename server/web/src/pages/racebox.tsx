import { useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Upload } from 'lucide-react';
import { HttpError, postTo, useData } from '@/lib/api';
import type { RbLinks, RbList } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Empty, Failed, Loading, Note, PageHeader, Section } from '@/components/common';
import { Button } from '@/components/ui/button';
import { field } from './cams';

export function RbDownloads({ links, short }: { links: RbLinks; short?: boolean }) {
  const a = 'text-muted-foreground hover:text-foreground underline decoration-[var(--faint)] underline-offset-4';
  return (
    <span className="inline-flex flex-wrap gap-x-3 gap-y-1 text-[12.5px]">
      <a className={a} href={links.to}>
        {short ? 'CSV TO' : 'CSV (Telemetry Overlay)'}
      </a>
      <a className={a} href={links.openlap}>
        {short ? 'CSV OpenLap' : 'CSV (OpenLap)'}
      </a>
      <a className={a} href={links.vbo}>
        {short ? 'VBO' : 'VBO (RaceChrono, Circuit Tools)'}
      </a>
    </span>
  );
}

export const qClass = (q: string) => (q === 'ok' ? 'tag' : q === 'bad' ? 'tag tag-warn' : 'tag tag-dim');

export default function RaceboxPage() {
  const [sp, setSp] = useSearchParams();
  const m = sp.get('m');
  const go = useNavigate();
  const { data, error, loading, reload } = useData<RbList>('/ui/api/racebox' + (m ? '?m=' + encodeURIComponent(m) : ''));
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [car, setCar] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function upload() {
    if (!file || !data) return;
    setBusy(true);
    setFail(null);
    try {
      const f = new FormData();
      if (data.cars.length > 1) f.append('car', car || data.cars[0]);
      f.append('file', file, file.name);
      const r = await postTo('/racebox/upload', f);
      setFile(null);
      if (input.current) input.current.value = '';
      // the answer goes to the file's own page when it was taken, else back here with the reason
      if (r.path !== '/racebox') go(r.path + (r.m ? '?m=' + encodeURIComponent(r.m) : ''));
      else {
        setSp(r.m ? { m: r.m } : {}, { replace: true });
        reload(true);
      }
    } catch (e) {
      const st = e instanceof HttpError ? e.status : 0;
      setFail(st === 413 ? 'Файл больше ' + data.uploadMb + ' МБ.' : st === 415 || st === 400 ? 'Запрос отклонён: это не похоже на файл RaceBox.' : 'Не получилось загрузить: сервер не ответил. Попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  }

  if (error && !data) return <Failed error={error} retry={() => reload()} />;
  if (loading && !data) return <Loading rows={4} />;
  const d = data!;
  const many = d.cars.length > 1;
  return (
    <>
      <PageHeader kicker="Трек-день" title="RaceBox" sub="Файл сессии RaceBox, сверенный с поездкой машины: позиция, скорость и перегрузки 25 раз в секунду плюс данные машины" />
      <div className="mb-6 space-y-2.5 empty:hidden">
        {d.message && <Note tone={d.message.tone === 'warn' ? 'warn' : 'ok'}>{d.message.text}</Note>}
        {fail && <Note tone="warn">{fail}</Note>}
        {d.nodir && <Note tone="warn">Нет доступа к папке data/racebox на сервере. На сервере: sudo chown -R 1000:1000 data</Note>}
      </div>

      <div className="grid gap-8 border-y py-8 lg:grid-cols-[1.1fr_1fr]">
        <div>
          <div className="label mb-3">Загрузить файл</div>
          <div className="flex flex-wrap items-center gap-3">
            {many && (
              <select className={field} value={car || d.cars[0]} onChange={(e) => setCar(e.target.value)} aria-label="Машина">
                {d.cars.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            )}
            <label className={cn('border-input hover:border-muted-foreground flex h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 border border-dashed px-3 text-[13px]', file ? 'text-white' : 'text-faint')}>
              <Upload className="size-4 shrink-0" />
              <span className="truncate">{file ? file.name : 'CSV или VBO, до ' + d.uploadMb + ' МБ'}</span>
              <input ref={input} type="file" accept=".csv,.vbo,text/csv" className="sr-only" onChange={(e) => setFile(e.target.files && e.target.files[0] ? e.target.files[0] : null)} />
            </label>
            <Button disabled={!file || busy || !d.cars.length} onClick={upload}>
              {busy ? 'Загружаю…' : 'Загрузить'}
            </Button>
          </div>
          {!d.cars.length && <p className="text-warn mt-3 text-sm">Сначала подключите машину в разделе «Машины».</p>}
          <p className="text-faint mt-3 text-xs">Сверка с поездкой занимает несколько секунд. RaceBox к машине по Bluetooth не подключается.</p>
        </div>
        <ol className="space-y-4">
          {['В приложении RaceBox или на racebox.pro: My Sessions → сессия → Export.', 'Формат CSV (время UTC) или VBO.', 'Загрузите файл здесь: сервер найдёт поездку по скорости и соберёт один файл с данными машины.'].map((t, i) => (
            <li key={i} className="flex gap-4 text-sm">
              <span className="fig text-primary w-5 text-[22px]">{i + 1}</span>
              <span className="text-muted-foreground pt-0.5">{t}</span>
            </li>
          ))}
        </ol>
      </div>

      <Section title="Файлы">
        {!d.files.length ? (
          <Empty title="Файлов пока нет">Загрузите выгрузку сессии RaceBox — она появится здесь.</Empty>
        ) : (
          d.files.map((x) => (
            <div key={x.car + x.id} className="border-hair grid gap-x-6 gap-y-2 border-b py-4 md:grid-cols-[minmax(0,1fr)_auto]">
              <div className="min-w-0">
                <Link to={'/racebox/' + x.car + '/' + x.id} className="fig text-[22px] hover:underline">
                  {x.span}
                </Link>
                <div className="text-faint mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
                  <span>{x.dur}</span>
                  <span className="font-mono">{x.hz ?? '—'} Гц</span>
                  {many && <span>{x.car}</span>}
                  <span className="max-w-[260px] truncate font-mono">{x.name}</span>
                  {x.matching ? <span className="tag tag-dim">сверяется</span> : x.trips.length ? x.trips.map((t, i) => <span key={i} className={qClass(t.q)}>{t.qRu}</span>) : <span className="tag tag-dim">поездок нет</span>}
                </div>
              </div>
              <div className="self-center">
                <RbDownloads links={x.links} short />
              </div>
            </div>
          ))
        )}
      </Section>
    </>
  );
}
