import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import './index.css';
import { getJson } from '@/lib/api';
import { setZone } from '@/lib/format';
import type { AppInfo } from '@/lib/types';
import { AppCtx, AppShell } from '@/components/app-shell';
import { Loading } from '@/components/common';
import { TooltipProvider } from '@/components/ui/tooltip';
import TripsPage from '@/pages/trips';
import CarsPage from '@/pages/cars';
import RecordsPage from '@/pages/records';
import TelegramPage from '@/pages/telegram';
import CamsPage from '@/pages/cams';
import RaceboxPage from '@/pages/racebox';
import NotFound from '@/pages/not-found';

// the charts are the heavy part: loaded with the trip page only
const TripPage = lazy(() => import('@/pages/trip'));
const RaceboxFilePage = lazy(() => import('@/pages/racebox-file'));

function App() {
  const [app, setApp] = useState<AppInfo | null>(null);
  const refreshApp = () =>
    getJson<AppInfo>('/ui/api/app').then(
      (a) => {
        setZone(a.tz);
        setApp(a);
      },
      () => {},
    );
  useEffect(() => {
    refreshApp();
    const t = setInterval(() => document.visibilityState === 'visible' && refreshApp(), 30000);
    return () => clearInterval(t);
  }, []);
  return (
    <AppCtx.Provider value={{ app, refreshApp }}>
      <TooltipProvider delayDuration={200}>
        <BrowserRouter>
          <AppShell>
            {!app ? (
              <Loading />
            ) : (
              <Suspense fallback={<Loading />}>
                <Routes>
                  <Route path="/" element={<TripsPage />} />
                  <Route path="/t/:car/:trip" element={<TripPage />} />
                  <Route path="/cars" element={<CarsPage />} />
                  <Route path="/records" element={<RecordsPage />} />
                  <Route path="/tg" element={<TelegramPage />} />
                  <Route path="/cams" element={<CamsPage />} />
                  <Route path="/racebox" element={<RaceboxPage />} />
                  <Route path="/racebox/:car/:id" element={<RaceboxFilePage />} />
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </Suspense>
            )}
          </AppShell>
        </BrowserRouter>
      </TooltipProvider>
    </AppCtx.Provider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
