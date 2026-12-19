import { createContext, useContext, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';
import { CarFront, Camera, LogOut, Route, Send, Timer, Trophy } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AppInfo } from '@/lib/types';

export const AppCtx = createContext<{ app: AppInfo | null; refreshApp: () => void }>({ app: null, refreshApp: () => {} });
export const useApp = () => useContext(AppCtx);

type Item = { to: string; label: string; icon: typeof Route; end?: boolean; badge?: number; need?: 'cams' | 'reports' | 'racebox' };

function items(app: AppInfo | null): Item[] {
  const all: Item[] = [
    { to: '/', label: 'Поездки', icon: Route, end: true },
    { to: '/records', label: 'Рекорды', icon: Trophy, need: 'reports' },
    { to: '/cams', label: 'Камеры', icon: Camera, need: 'cams' },
    { to: '/racebox', label: 'RaceBox', icon: Timer, need: 'racebox' },
    { to: '/tg', label: 'Telegram', icon: Send, need: 'reports' },
    { to: '/cars', label: 'Машины', icon: CarFront, badge: app?.pending || 0 },
  ];
  return all.filter((i) => !i.need || !app || app.modules[i.need]);
}

function Brand() {
  return (
    <div className="flex items-center gap-2.5 text-[12px] font-bold tracking-[0.22em] text-white uppercase">
      <span className="bg-primary inline-block size-2" />
      Cat Clusters
    </div>
  );
}

/**
 * «Выйти»: a real form (POST /logout with the session's token as _csrf), so it works like the old pages' button; the
 * server ends the session and answers with the login page.
 */
function Logout({ app, className, short }: { app: AppInfo | null; className?: string; short?: boolean }) {
  if (!app?.csrf) return null;
  return (
    <form method="post" action="/logout" className={className}>
      <input type="hidden" name="_csrf" value={app.csrf} />
      <button type="submit" className="hover:text-foreground inline-flex cursor-pointer items-center gap-1.5" title={app.user ? 'Выйти (' + app.user + ')' : 'Выйти'}>
        <LogOut className="size-3.5" strokeWidth={1.6} />
        {short ? null : 'Выйти'}
      </button>
    </form>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { app } = useApp();
  const nav = items(app);
  const loc = useLocation();
  const on = (i: Item, isActive: boolean) => isActive || (i.to === '/' && loc.pathname.startsWith('/t/'));
  return (
    <div className="min-h-dvh">
      {/* laptop: a narrow column on the left */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-56 flex-col border-r lg:flex">
        <div className="px-6 pt-7 pb-10">
          <Brand />
        </div>
        <nav className="flex flex-1 flex-col">
          {nav.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.end}>
              {({ isActive }) => (
                <span className={cn('relative flex items-center gap-3 px-6 py-2.5 text-[15px] transition-colors', on(i, isActive) ? 'text-white' : 'text-muted-foreground hover:text-foreground')}>
                  {on(i, isActive) && <span className="bg-primary absolute top-1/2 left-0 h-[2px] w-4 -translate-y-1/2" />}
                  {i.label}
                  {i.badge ? <span className="tag tag-warn ml-auto">{i.badge}</span> : null}
                </span>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="text-faint px-6 py-5 text-xs">
          <Logout app={app} className="mb-3" />
          <a href="/?old=1" className="hover:text-foreground">
            Прежний вид
          </a>
          {app?.version ? <span className="ml-2 font-mono">{app.version}</span> : null}
        </div>
      </aside>

      {/* phone and tablet: the brand on top */}
      <header className="bg-background sticky top-0 z-30 flex h-12 items-center border-b px-4 lg:hidden">
        <Brand />
        <a href="/?old=1" className="text-faint ml-auto text-xs">
          Прежний вид
        </a>
        <Logout app={app} className="text-faint ml-4 text-xs" />
      </header>

      <main className="pb-24 lg:pb-14 lg:pl-56">
        <div key={loc.pathname} className="rise mx-auto w-full max-w-[1180px] px-4 pt-6 sm:px-6 lg:px-12 lg:pt-9">
          {children}
        </div>
      </main>

      {/* phone and tablet: the tabs at the bottom */}
      <nav className="bg-background pb-safe fixed inset-x-0 bottom-0 z-30 border-t lg:hidden">
        <div className="mx-auto grid max-w-xl" style={{ gridTemplateColumns: `repeat(${nav.length}, minmax(0, 1fr))` }}>
          {nav.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.end} aria-label={i.label}>
              {({ isActive }) => (
                <span className={cn('relative flex flex-col items-center gap-1 pt-2.5 pb-2 text-[10px]', on(i, isActive) ? 'text-white' : 'text-faint')}>
                  {on(i, isActive) && <span className="bg-primary absolute top-0 left-1/2 h-[2px] w-6 -translate-x-1/2" />}
                  <i.icon className="size-[20px]" strokeWidth={1.6} />
                  {i.label}
                  {i.badge ? <span className="bg-warn absolute top-2 left-1/2 ml-2.5 size-[6px]" /> : null}
                </span>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
