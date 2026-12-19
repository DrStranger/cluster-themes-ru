import { useEffect, useRef, useState, type ReactNode } from 'react';
import L from 'leaflet';
import type { Track } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useApp } from '@/components/app-shell';
import { speedTone } from '@/components/viz';

// the tiles come through the receiver (lib/tiles.js): the browser never asks a tile server itself
const TILES = '/ui/tiles/{z}/{x}/{y}.png';
const ATTR = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer noopener">участники OpenStreetMap</a>';
const SIZE = 'h-[340px] sm:h-[420px] lg:h-[460px]';

// Leaflet's scale bar, in Russian units
const Scale = L.Control.Scale.extend({
  _updateMetric(this: L.Control.Scale & { _mScale: HTMLElement; _getRoundNum(n: number): number; _updateScale(el: HTMLElement, text: string, ratio: number): void }, maxMeters: number) {
    const m = this._getRoundNum(maxMeters);
    this._updateScale(this._mScale, m < 1000 ? m + ' м' : m / 1000 + ' км', m / maxMeters);
  },
});

/** A dark map with the receiver's tiles; null when there are none. -> the map, and a flag for tiles that never came */
function useMap(el: React.RefObject<HTMLDivElement | null>, on: boolean, draw: (map: L.Map) => void, deps: unknown[]) {
  const [failed, setFailed] = useState(false);
  // another track: try the tiles again
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setFailed(false), deps);
  const live = on && !failed;
  useEffect(() => {
    if (!live || !el.current) return;
    const map = L.map(el.current, { scrollWheelZoom: false, zoomSnap: 0.25, attributionControl: true, preferCanvas: true });
    map.attributionControl.setPrefix(false);
    let loads = 0,
      errors = 0;
    const layer = L.tileLayer(TILES, { maxZoom: 18, minZoom: 2, keepBuffer: 1, className: 'cc-tiles', attribution: ATTR });
    layer.on('tileload', () => loads++);
    layer.on('tileerror', () => {
      // tiles that never come at all (the provider down, RECV_TILES off): the drawing without a map instead
      if (++errors >= 4 && loads === 0) setFailed(true);
    });
    layer.addTo(map);
    new (Scale as unknown as typeof L.Control.Scale)({ imperial: false, position: 'bottomleft', maxWidth: 110 }).addTo(map);
    // the wheel zooms only once the map is clicked: a scroll of the page never gets stuck in it
    map.on('click', () => map.scrollWheelZoom.enable());
    map.on('mouseout', () => map.scrollWheelZoom.disable());
    draw(map);
    // gone (no tiles, another track, the page left): Leaflet takes its own panes and listeners away
    return () => {
      map.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, ...deps]);
  return failed;
}

/** The track on the map: each stretch in the tone of its speed over a dark casing, the start a ring, the finish a blue square. */
export function TrackMap({ track, fallback, className }: { track: Track; fallback: ReactNode; className?: string }) {
  const { app } = useApp();
  const el = useRef<HTMLDivElement>(null);
  const ll = track.ll || [];
  const on = !!app?.tiles && ll.length >= 2;
  const failed = useMap(
    el,
    on,
    (map) => {
      const runs: { color: string; pts: L.LatLngExpression[] }[] = [];
      let cur: { color: string; pts: L.LatLngExpression[] } | null = null;
      ll.forEach((p, i) => {
        const tone = speedTone(track.pts[i] ? track.pts[i][2] : null);
        const gap = i > 0 && track.pts[i] && track.pts[i - 1] && track.pts[i][3] - track.pts[i - 1][3] > 10000;
        if (!cur || gap || cur.color !== tone) {
          const prev = cur && !gap ? cur.pts[cur.pts.length - 1] : null;
          cur = { color: tone, pts: prev ? [prev] : [] };
          runs.push(cur);
        }
        cur.pts.push([p[0], p[1]]);
      });
      const all = ll.map((p) => [p[0], p[1]] as L.LatLngTuple);
      L.polyline(all, { color: '#000', weight: 7, opacity: 0.55, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(map);
      runs.forEach((r) => r.pts.length > 1 && L.polyline(r.pts, { color: r.color, weight: 3.5, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(map));
      L.circleMarker(all[0], { radius: 6, color: '#ffffff', weight: 2.5, fillColor: '#0b0c0e', fillOpacity: 1 }).bindTooltip('начало').addTo(map);
      L.marker(all[all.length - 1], { icon: L.divIcon({ className: 'cc-end', iconSize: [12, 12] }), keyboard: false }).bindTooltip('конец').addTo(map);
      map.fitBounds(L.latLngBounds(all), { padding: [28, 28], maxZoom: 17 });
    },
    [track],
  );
  if (!on || failed) {
    return (
      <div key="drawing" className={className}>
        {failed && <p className="text-faint mb-3 text-xs">Карта не загрузилась — трек без подложки.</p>}
        {fallback}
      </div>
    );
  }
  return <div key="map" ref={el} className={cn('cc-map w-full border', SIZE, className)} role="region" aria-label="Карта трека" />;
}

export type MapPoint = { lat: number; lon: number; kind: 'mark' | 'own' | 'hidden'; label: string };
const POINT = { mark: '#f0a830', own: '#e8eaed', hidden: '#5d636b' };

/** Places on the map (the car's marks, the owner's records, the hidden cameras), each with its label. */
export function PointsMap({ points, className }: { points: MapPoint[]; className?: string }) {
  const { app } = useApp();
  const el = useRef<HTMLDivElement>(null);
  const on = !!app?.tiles && points.length > 0;
  const failed = useMap(
    el,
    on,
    (map) => {
      points.forEach((p) => {
        L.circleMarker([p.lat, p.lon], { radius: 7, color: '#0b0c0e', weight: 2, fillColor: POINT[p.kind], fillOpacity: 1 }).bindTooltip(p.label).addTo(map);
      });
      const b = L.latLngBounds(points.map((p) => [p.lat, p.lon] as L.LatLngTuple));
      map.fitBounds(b.pad(0.2), { maxZoom: 15, padding: [24, 24] });
    },
    [JSON.stringify(points)],
  );
  if (!on || failed) return null;
  return <div ref={el} className={cn('cc-map h-[300px] w-full border sm:h-[360px]', className)} role="region" aria-label="Карта отметок" />;
}
