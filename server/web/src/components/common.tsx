import type { ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { HttpError } from '@/lib/api';

export function PageHeader({ kicker, title, sub, back, actions }: { kicker?: ReactNode; title: ReactNode; sub?: ReactNode; back?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {back}
        {kicker && <div className="label mb-2.5">{kicker}</div>}
        <h1 className="text-[26px] leading-tight font-bold tracking-tight text-white sm:text-[30px]">{title}</h1>
        {sub && <div className="text-muted-foreground mt-1.5 text-sm">{sub}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** A figure of the panel: its label, the number in the narrow face, its unit, a line under it. */
export function Figure({ label, children, unit, hint, size = 'md', tone, className }: { label: ReactNode; children: ReactNode; unit?: ReactNode; hint?: ReactNode; size?: 'xl' | 'lg' | 'md' | 'sm'; tone?: 'warn' | 'primary'; className?: string }) {
  const fs = size === 'xl' ? 'text-[72px] sm:text-[96px]' : size === 'lg' ? 'text-[48px] sm:text-[56px]' : size === 'md' ? 'text-[34px] sm:text-[40px]' : 'text-[24px]';
  return (
    <div className={cn('min-w-0', className)}>
      <div className="label mb-3">{label}</div>
      <div className={cn('fig whitespace-nowrap', fs, tone === 'warn' && '!text-warn', tone === 'primary' && '!text-primary')}>
        {children}
        {unit && <span className="u">{unit}</span>}
      </div>
      {hint && <div className="text-muted-foreground mt-2 text-xs leading-snug">{hint}</div>}
    </div>
  );
}

export function Note({ tone = 'info', title, children, className }: { tone?: 'info' | 'warn' | 'ok'; title?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div
      role={tone === 'warn' ? 'alert' : 'status'}
      className={cn(
        'border-l-2 py-1.5 pl-3.5 text-sm',
        tone === 'warn' ? 'border-warn' : tone === 'ok' ? 'border-ok' : 'border-input',
        className,
      )}
    >
      {title && <div className={cn('font-bold', tone === 'warn' ? 'text-warn' : 'text-white')}>{title}</div>}
      {children && <div className={cn(title ? 'text-muted-foreground mt-0.5' : tone === 'warn' ? 'text-warn' : 'text-muted-foreground')}>{children}</div>}
    </div>
  );
}

export function Empty({ title, children }: { icon?: ReactNode; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="border-t py-14">
      <div className="text-lg font-bold text-white">{title}</div>
      {children && <div className="text-muted-foreground mt-2 max-w-lg text-sm">{children}</div>}
    </div>
  );
}

export function Failed({ error, retry }: { error: Error; retry?: () => void }) {
  const st = error instanceof HttpError ? error.status : 0;
  return (
    <Empty title={st === 404 ? 'Не найдено' : 'Не получилось загрузить'}>
      {st === 404 ? 'Такой страницы нет: возможно, поездку удалили.' : 'Сервер не ответил. Попробуйте ещё раз чуть позже.'}
      {retry && st !== 404 && (
        <div className="mt-5">
          <Button variant="outline" size="sm" onClick={retry}>
            <RefreshCw /> Ещё раз
          </Button>
        </div>
      )}
    </Empty>
  );
}

export function Loading({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Загрузка">
      <div className="space-y-3">
        <Skeleton className="h-2.5 w-24 rounded-none" />
        <Skeleton className="h-8 w-56 rounded-none" />
      </div>
      <Skeleton className="h-24 rounded-none" />
      <div className="space-y-1">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-14 rounded-none" />
        ))}
      </div>
    </div>
  );
}

/** A part of the page: a hairline, a label in capitals, an optional note under it and actions on the right. */
export function Section({ title, sub, actions, children, className }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('mt-12', className)}>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3 border-t pt-4">
        <div>
          <h2 className="label !text-[11px] !text-[var(--muted-foreground)]">{title}</h2>
          {sub && <div className="text-faint mt-2 text-xs">{sub}</div>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** A duration as figures with small units: «1 ч 05 мин». */
export function Dur({ ms }: { ms: number }) {
  const m = Math.round(ms / 60000);
  if (m < 60)
    return (
      <>
        {m}
        <span className="u">мин</span>
      </>
    );
  return (
    <>
      {Math.floor(m / 60)}
      <span className="u mr-2">ч</span>
      {String(m % 60).padStart(2, '0')}
      <span className="u">мин</span>
    </>
  );
}
