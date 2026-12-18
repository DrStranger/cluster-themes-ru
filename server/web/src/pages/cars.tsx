import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Check, FileDown, Link2, Link2Off, X } from 'lucide-react';
import { postForm, useData } from '@/lib/api';
import type { Cars } from '@/lib/types';
import { bytes, dateTime } from '@/lib/format';
import { useApp } from '@/components/app-shell';
import { Empty, Failed, Loading, Note, PageHeader, Section } from '@/components/common';
import { Code, Live } from '@/components/viz';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

function useCountdown(ms: number) {
  const [left, setLeft] = useState(ms);
  useEffect(() => {
    setLeft(ms);
    if (!(ms > 0)) return;
    const end = Date.now() + ms;
    const t = setInterval(() => setLeft(Math.max(0, end - Date.now())), 1000);
    return () => clearInterval(t);
  }, [ms]);
  return left;
}

export default function CarsPage() {
  const [sp, setSp] = useSearchParams();
  const m = sp.get('m');
  const { refreshApp } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const first = useData<Cars>('/ui/api/cars' + (m ? '?m=' + encodeURIComponent(m) : ''));
  const open = !!(first.data && first.data.left > 0);
  // while the window is open: look for the car's request every 4 s
  const live = useData<Cars>(open ? '/ui/api/cars' : null, 4000);
  const data = (open && live.data) || first.data;
  const left = useCountdown(data?.left || 0);
  const message = first.data?.message;

  async function act(path: string, fields?: Record<string, string>) {
    setBusy(path);
    setFail(null);
    try {
      const code = await postForm(path, fields);
      setSp(code ? { m: code } : {}, { replace: true });
      first.reload(true);
      live.reload(true);
      refreshApp();
    } catch {
      setFail('Не получилось: сервер не принял запрос. Обновите страницу и попробуйте ещё раз.');
    } finally {
      setBusy(null);
    }
  }

  if (first.error && !data) return <Failed error={first.error} retry={() => first.reload()} />;
  if (!data) return <Loading rows={3} />;
  const d = data;
  const mm = Math.floor(left / 60000),
    ss = Math.floor((left % 60000) / 1000);
  return (
    <>
      <PageHeader kicker="Гараж" title="Машины и сопряжение" sub="Подключение машины к серверу и её ключи" />
      <div className="mb-6 space-y-2.5 empty:hidden">
        {message && <Note tone="ok">{message}</Note>}
        {fail && <Note tone="warn">{fail}</Note>}
      </div>

      <div className="grid gap-8 border-y py-8 lg:grid-cols-[1fr_1.2fr]">
        <div>
          <div className="label mb-3">Сопряжение</div>
          <div className="flex items-center gap-3">
            {d.pair === 'off' ? (
              <span className="fig text-[40px] !text-[var(--faint)]">выключено</span>
            ) : left > 0 ? (
              <>
                <Live />
                <span className="fig text-[40px]">
                  {mm}:{String(ss).padStart(2, '0')}
                </span>
                <span className="text-muted-foreground text-sm">открыто</span>
              </>
            ) : (
              <span className="fig text-[40px] !text-[var(--muted-foreground)]">закрыто</span>
            )}
          </div>
          <p className="text-muted-foreground mt-3 max-w-md text-sm">
            {d.pair === 'off' ? 'Сопряжение выключено на сервере (RECV_PAIR=off).' : 'Машина подключается сама, вы только сверяете код.'}
          </p>
          {d.pair !== 'off' && (
            <div className="mt-5">
              {left > 0 ? (
                <Button variant="outline" disabled={!!busy} onClick={() => act('/cars/close')}>
                  <Link2Off /> Закрыть
                </Button>
              ) : (
                <Button disabled={!!busy} onClick={() => act('/cars/open')}>
                  <Link2 /> Открыть на 10 минут
                </Button>
              )}
            </div>
          )}
        </div>
        {d.pair !== 'off' && (
          <ol className="space-y-4">
            {['Откройте сопряжение здесь.', 'В машине: «Ещё › Самописец › Сервер» — наберите адрес этого сайта.', 'Сверьте код на экране машины с кодом ниже и нажмите «Принять».'].map((t, i) => (
              <li key={i} className="flex gap-4 text-sm">
                <span className="fig text-primary w-5 text-[22px]">{i + 1}</span>
                <span className="text-muted-foreground pt-0.5">{t}</span>
              </li>
            ))}
          </ol>
        )}
      </div>

      {d.pending.length > 0 ? (
        <div className="mt-8 grid gap-8 md:grid-cols-2">
          {d.pending.map((p) => (
            <div key={p.id} className="border-warn border-l-2 pl-5">
              <div className="label !text-warn mb-3">Код в машине</div>
              <Code code={p.code} />
              <div className="text-muted-foreground mt-4 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <span className="text-white">{p.car}</span>
                {p.app && <span>Cat Clusters {p.app}</span>}
                {p.ip && <span className="font-mono">{p.ip}</span>}
                <span className="font-mono">{dateTime(p.at)}</span>
              </div>
              <div className="mt-5 flex gap-2">
                <Button disabled={!!busy} onClick={() => act('/cars/approve', { id: p.id })}>
                  <Check /> Принять
                </Button>
                <Button variant="outline" disabled={!!busy} onClick={() => act('/cars/reject', { id: p.id })}>
                  <X /> Отклонить
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : left > 0 ? (
        <p className="text-muted-foreground mt-6 flex items-center gap-3 text-sm">
          <Live /> Ждём машину: её код появится здесь сам.
        </p>
      ) : null}

      <Section title="Машины">
        {!d.cars.length ? (
          <Empty title="Пока ни одной">Откройте сопряжение и подключите машину.</Empty>
        ) : (
          <div className="space-y-10">
            {d.cars.map((c) => (
              <div key={c.car}>
                <div className="fig mb-3 text-[28px]">{c.car}</div>
                {!c.keys.length && <p className="text-muted-foreground text-sm">Ключей нет: машина не сможет отправлять, пока её не подключат снова.</p>}
                {c.keys.length > 0 && (
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="label pl-0">Ключ</TableHead>
                        <TableHead className="label hidden sm:table-cell">Добавлен</TableHead>
                        <TableHead className="label">Последний раз</TableHead>
                        <TableHead className="label hidden sm:table-cell">Версия</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {c.keys.map((k) => (
                        <TableRow key={k.fp}>
                          <TableCell className="pl-0 font-mono text-[12.5px]">
                            {k.fp}
                            {k.static && <div className="text-faint mt-0.5 font-sans text-[11px] sm:hidden">RECV_TOKENS, для проверки</div>}
                          </TableCell>
                          <TableCell className="text-muted-foreground hidden text-[13px] sm:table-cell">{k.static ? 'RECV_TOKENS (для проверки)' : dateTime(k.added)}</TableCell>
                          <TableCell className="font-mono text-[12.5px]">{k.used ? dateTime(k.used) : '—'}</TableCell>
                          <TableCell className="hidden font-mono text-[12.5px] sm:table-cell">{k.app || '—'}</TableCell>
                          <TableCell className="pr-0 text-right">{!k.static && <RevokeButton disabled={!!busy} onConfirm={() => act('/cars/revoke', { car: c.car, fp: k.fp })} />}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
                {c.logs.length > 0 && (
                  <div className="mt-5">
                    <div className="label mb-2.5">Журналы приложения</div>
                    <div className="flex flex-wrap gap-2">
                      {c.logs.map((l) => (
                        <Button key={l.name} variant="outline" size="sm" asChild>
                          <a href={l.href}>
                            <FileDown /> <span className="font-mono text-xs">{l.name}</span> <span className="text-faint">{bytes(l.bytes)}</span>
                          </a>
                        </Button>
                      ))}
                      {c.logsMore > 0 && <span className="text-muted-foreground self-center text-sm">и ещё {c.logsMore}</span>}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Section>
    </>
  );
}

/** «Отключить ключ» asks once more: the car with it sends nothing after. */
function RevokeButton({ onConfirm, disabled }: { onConfirm: () => void; disabled?: boolean }) {
  const [ask, setAsk] = useState(false);
  if (!ask) {
    return (
      <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" disabled={disabled} onClick={() => setAsk(true)}>
        Отключить ключ
      </Button>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      <Button variant="destructive" size="sm" disabled={disabled} onClick={onConfirm}>
        Отключить
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setAsk(false)}>
        Отмена
      </Button>
    </span>
  );
}
