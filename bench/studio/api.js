// Talking to the bench server: JSON requests (every POST is application/json, API.md §3) and the event stream.

/** An error from the server, with its code ('editing', 'exists', ...) and Russian message when it sent one. */
function apiError(status, body) {
  const e = new Error((body && body.message) || ('Ошибка сервера (' + status + ')'));
  e.status = status;
  e.code = body && body.error;
  e.body = body;
  return e;
}

export async function getJSON(url) {
  let r;
  try { r = await fetch(url, { cache: 'no-store' }); } catch (e) { throw apiError(0, { message: 'Нет связи со стендом' }); }
  let body = null;
  try { body = await r.json(); } catch (e) { /* not JSON */ }
  if (!r.ok) throw apiError(r.status, body);
  return body;
}

export async function postJSON(url, data) {
  let r;
  try {
    r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data || {}), cache: 'no-store' });
  } catch (e) { throw apiError(0, { message: 'Нет связи со стендом' }); }
  let body = null;
  try { body = await r.json(); } catch (e) { /* not JSON */ }
  if (!r.ok) throw apiError(r.status, body);
  return body;
}

/**
 * Reads GET /events with fetch and a stream reader (never EventSource: Chrome's stopped delivering after a few hundred
 * KB of pixel notices, README). Each message is "data: <json>\n\n". Reconnects 2 s after the stream ends.
 * onState(true|false): the stream is up / gone.
 */
export function readEvents(onMessage, onState) {
  async function once() {
    try {
      const res = await fetch('/events', { cache: 'no-store' });
      if (!res.ok || !res.body) throw new Error('events: HTTP ' + res.status);
      onState(true);
      const reader = res.body.getReader(), dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const msg = buf.slice(0, i);
          buf = buf.slice(i + 2);
          msg.split('\n').forEach((line) => {
            if (line.indexOf('data: ') !== 0) return;
            let m;
            try { m = JSON.parse(line.slice(6)); } catch (e) { console.warn('studio: bad event', line.slice(0, 80)); return; }
            try { onMessage(m); } catch (e) { console.error('studio: event ' + m.t + ':', e); }
          });
        }
      }
    } catch (e) {
      console.warn('studio: event stream:', e && e.message || e);
    }
    onState(false);
    setTimeout(once, 2000);
  }
  once();
}
