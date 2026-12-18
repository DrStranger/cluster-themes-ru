import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { BellRing, ExternalLink, KeyRound, Unlink } from 'lucide-react';
import { postForm, useData } from '@/lib/api';
import type { Tg } from '@/lib/types';
import { dateTime } from '@/lib/format';
import { Failed, Loading, Note, PageHeader, Section } from '@/components/common';
import { Code, Live } from '@/components/viz';
import { Button } from '@/components/ui/button';

export default function TelegramPage() {
  const [sp, setSp] = useSearchParams();
  const m = sp.get('m');
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const first = useData<Tg>('/ui/api/tg' + (m ? '?m=' + encodeURIComponent(m) : ''));
  const waiting = !!first.data?.code;
  const live = useData<Tg>(waiting ? '/ui/api/tg' : null, 5000);
  const d = (waiting && live.data) || first.data;

  async function act(path: string) {
    setBusy(true);
    setFail(null);
    try {
      const code = await postForm(path);
      setSp(code ? { m: code } : {}, { replace: true });
      first.reload(true);
    } catch {
      setFail('Не получилось: сервер не принял запрос. Обновите страницу и попробуйте ещё раз.');
    } finally {
      setBusy(false);
    }
  }

  if (first.error && !d) return <Failed error={first.error} retry={() => first.reload()} />;
  if (!d) return <Loading rows={2} />;
  const msg = first.data?.message;
  const bad = m === 'nodir' || m === 'error' || m === 'nochat';
  const state = !d.on ? (d.why === 'bad_token' ? 'токен не принят' : 'выключен') : d.bound ? 'привязан' : 'не привязан';
  return (
    <>
      <PageHeader kicker="Связь" title="Telegram" sub="Отчёты о поездках приходят в ваш чат с ботом" />
      <div className="mb-6 space-y-2.5 empty:hidden">
        {msg && <Note tone={bad ? 'warn' : 'ok'}>{msg}</Note>}
        {fail && <Note tone="warn">{fail}</Note>}
        {!d.dirOk && <Note tone="warn">{d.nodir}</Note>}
        {d.on && d.stale && (
          <Note tone="warn" title={'Мост Telegram не отвечает' + (d.stale.since ? ' с ' + dateTime(d.stale.since) : '')}>
            Сообщения ждут в очереди. На сервере: docker compose ps tg; docker compose logs tg
          </Note>
        )}
        {d.on && d.connecting && <Note tone="warn">Мост запущен, но связи с Telegram пока нет. Сообщения ждут в очереди. На сервере: docker compose logs tg</Note>}
        {d.on && d.blocked && <Note tone="warn">Бот заблокирован в чате: разблокируйте его в Telegram.</Note>}
      </div>

      <div className="grid gap-8 border-y py-8 lg:grid-cols-[1fr_1.2fr]">
        <div>
          <div className="label mb-3">{d.on && d.bot ? '@' + d.bot : 'Бот'}</div>
          <div className="flex items-center gap-3">
            {d.bound && <Live tone="ok" />}
            <span className={'fig text-[40px] ' + (d.bound ? '' : '!text-[var(--muted-foreground)]')}>{state}</span>
          </div>
          <p className="text-muted-foreground mt-3 max-w-md text-sm">
            {!d.on
              ? d.why === 'bad_token'
                ? 'Telegram не принял токен: проверьте RECV_TG_TOKEN в файле .env на сервере.'
                : 'Чтобы включить, нужен свой бот.'
              : d.bound
                ? 'Отчёты приходят в чат ••••' + d.bound.tail + (d.bound.since ? ' с ' + dateTime(d.bound.since).split(' ')[0] : '') + '.'
                : 'Чтобы получать отчёты о поездках, привяжите свой чат с ботом.'}
          </p>
          {d.on && (
            <div className="mt-5 flex gap-2">
              {d.bound ? (
                <>
                  <Button variant="outline" disabled={busy} onClick={() => act('/tg/test')}>
                    <BellRing /> Проверить
                  </Button>
                  <Button variant="ghost" disabled={busy} onClick={() => act('/tg/unbind')}>
                    <Unlink /> Отвязать
                  </Button>
                </>
              ) : (
                <Button disabled={busy} onClick={() => act('/tg/code')}>
                  <KeyRound /> {d.code ? 'Новый код' : 'Получить код'}
                </Button>
              )}
            </div>
          )}
        </div>
        {!d.on ? (
          <ol className="space-y-4">
            {(d.why === 'bad_token' ? [] : ['Создайте бота у @BotFather и скопируйте его токен.'])
              .concat(['В файле .env на сервере допишите строку RECV_TG_TOKEN=…', 'Перезапустите: docker compose up -d'])
              .map((t, i) => (
                <li key={i} className="flex gap-4 text-sm">
                  <span className="fig text-primary w-5 text-[22px]">{i + 1}</span>
                  <span className="text-muted-foreground pt-0.5">{t}</span>
                </li>
              ))}
          </ol>
        ) : !d.bound && (d.code || d.burned) ? (
          <div className="border-primary border-l-2 pl-5">
            {d.burned && <Note tone="warn">Код больше не действует, получите новый.</Note>}
            {d.code && (
              <>
                <div className="label !text-primary mb-3">Код · ещё {d.code.left_min} мин</div>
                <Code code={d.code.code} group={4} />
                <div className="mt-5 flex flex-wrap items-center gap-3 text-sm">
                  {d.code.link && (
                    <Button asChild size="sm">
                      <a href={d.code.link} target="_blank" rel="noreferrer noopener">
                        Открыть бота с кодом <ExternalLink />
                      </a>
                    </Button>
                  )}
                  <span className="text-muted-foreground">
                    или отправьте боту <code className="font-mono text-white">/start {d.code.code}</code>
                  </span>
                </div>
                <p className="text-faint mt-3 text-xs">Страница обновится сама, когда бот получит код.</p>
              </>
            )}
          </div>
        ) : null}
      </div>

      {d.on && d.sent && d.sent.length > 0 && (
        <Section title="Последние сообщения">
          <ul>
            {d.sent.map((s, i) => (
              <li key={i} className="border-hair flex items-center gap-4 border-b py-3 text-sm">
                <span className="font-mono text-[12.5px]">{dateTime(s.at)}</span>
                <span className="text-muted-foreground">{s.kind === 'test' ? 'проверка' : 'поездка'}</span>
                <span className={'ml-auto ' + (s.ok ? 'tag tag-ok' : 'tag tag-warn')}>{s.ok ? 'отправлено' : 'не отправлено: ' + s.why}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}
