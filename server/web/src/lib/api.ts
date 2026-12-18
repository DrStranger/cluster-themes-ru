import { useCallback, useEffect, useRef, useState } from 'react';

export class HttpError extends Error {
  status: number;
  constructor(status: number) {
    super('HTTP ' + status);
    this.status = status;
  }
}

export async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, { credentials: 'same-origin', headers: { accept: 'application/json' }, signal });
  if (r.status === 401) {
    // the Basic login ran out: the browser asks again on a full load
    window.location.reload();
    throw new HttpError(401);
  }
  if (!r.ok) throw new HttpError(r.status);
  return (await r.json()) as T;
}

/**
 * A POST of the page as the old page sends it (a form, or a file as multipart): -> where the answer redirects (the
 * old page's address with ?m=<code>), as a path and its code.
 */
export async function postTo(path: string, body: URLSearchParams | FormData): Promise<{ path: string; m: string | null }> {
  const r = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: body instanceof FormData ? undefined : { 'content-type': 'application/x-www-form-urlencoded' },
    body: body instanceof FormData ? body : body.toString(),
  });
  if (!r.ok) throw new HttpError(r.status);
  const u = new URL(r.url);
  return { path: u.pathname, m: u.searchParams.get('m') };
}

/**
 * A button of the page: the very form the old page posts (/cars/approve, /tg/code, ...), checked by the server as
 * before. The answer redirects to the old page with ?m=<code>; that code is all we take from it.
 */
export async function postForm(path: string, fields?: Record<string, string>): Promise<string | null> {
  const r = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields || {}).toString(),
  });
  if (!r.ok) throw new HttpError(r.status);
  try {
    return new URL(r.url).searchParams.get('m');
  } catch {
    return null;
  }
}

export type Loaded<T> = { data: T | null; error: HttpError | Error | null; loading: boolean; reload: (quiet?: boolean) => void };

/** GET a JSON on mount and whenever the url changes; reload() fetches again (quiet: keep showing the old data). */
export function useData<T>(url: string | null, everyMs?: number): Loaded<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(!!url);
  const ctrl = useRef<AbortController | null>(null);
  const load = useCallback(
    (quiet?: boolean) => {
      if (!url) return;
      ctrl.current?.abort();
      const c = new AbortController();
      ctrl.current = c;
      if (!quiet) setLoading(true);
      getJson<T>(url, c.signal).then(
        (d) => {
          if (c.signal.aborted) return;
          setData(d);
          setError(null);
          setLoading(false);
        },
        (e) => {
          if (c.signal.aborted) return;
          setError(e);
          setLoading(false);
        },
      );
    },
    [url],
  );
  useEffect(() => {
    load();
    return () => ctrl.current?.abort();
  }, [load]);
  useEffect(() => {
    if (!everyMs) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') load(true);
    }, everyMs);
    return () => clearInterval(t);
  }, [everyMs, load]);
  return { data, error, loading, reload: load };
}
