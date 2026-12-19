// The JSON of server/lib/ui_web.js (and the reports module's data, lib/report_pages.js).

export type AppInfo = {
  version: string | null;
  tz: string;
  built: boolean;
  modules: { cams: boolean; reports: boolean; racebox: boolean };
  pending: number;
  pairOpen: boolean;
  tiles: boolean;
  /** the session's CSRF token: every POST of the page sends it as x-csrf-token (lib/api.ts) */
  csrf: string | null;
  /** the owner's login name */
  user: string | null;
};

export type Max = { speed: number | null; rpm: number | null; boost: number | null; oil: number | null; coolant: number | null; gearbox: number | null };

export type TripRow = {
  car: string;
  trip: string;
  start: number | null;
  duration_ms: number;
  moving_ms: number;
  km: number | null;
  max: Max;
  segs: number;
  missing: [number, number][];
  final: boolean;
  bytes: number;
};

export type Trips = {
  disk: { used: number; max: number; free: number | null; pct: number | null };
  pending: number;
  total: number;
  month: { trips: number; km: number | null; moving_ms: number };
  days: { day: string; km: number | null; n: number }[];
  page: number;
  pages: number;
  manyCars: boolean;
  trips: TripRow[];
};

export type Series = { key: string; label: string; color: string; dash: boolean };
export type Chart = { title: string; unit: string; h: number | null; series: Series[] };
export type Column = { v?: (number | null)[]; lo?: (number | null)[]; hi?: (number | null)[]; brk: number[] };

export type Run = {
  kind: string;
  label: string;
  t_s: number | null;
  at: number | null;
  trip: string | null;
  tripThere: boolean;
  gear: [number | null, number | null];
  ambient_c: number | null;
  oil_c: number | null;
  mode: string | null;
  max_g?: number | null;
  car: boolean;
  inexact: boolean;
  record: boolean;
};

export type Wheels = { fl: number | null; fr: number | null; rl: number | null; rr: number | null };

export type Report =
  | { state: 'wait' | 'computing'; waitH: number }
  | {
      state: 'ok';
      stale: 'segs' | 'rules' | null;
      partial: boolean;
      warnings: string[];
      /** the drive modes' shares of the trip (receiver 0.34.0); null for an older report or none recorded */
      modes?: { text: string; list: { code: string; label: string; ms: number; pct: number }[] } | null;
      runs: Run[];
      runsMore: number;
      notes: { inexact: boolean; car: boolean };
      tyres: { start: Wheels | null; med: Wheels | null; end: Wheels | null; delta: Wheels | null } | null;
      tg: string;
    };

export type TripView = {
  start: number | null;
  end: number | null;
  timeKnown: boolean;
  clock: 'ok' | 'partial' | 'unset';
  duration_ms: number;
  moving_ms: number;
  km: number | null;
  dist_src: 'speed' | 'gps' | null;
  avg: number | null;
  max: Max & { boost_fes: number | null; boost_dme: number | null; intake: number | null };
  ambient: [number | null, number | null];
  g: { long: [number | null, number | null]; lat: [number | null, number | null] };
  segs: number;
  missing: [number, number][];
  final: boolean;
  variants: number;
  rows: number;
  bytes: number;
  app: string | null;
  lost: number;
  warn: number;
};

export type Track = {
  src: 'pos' | 'gnss';
  w: number;
  h: number;
  pts: [number, number, number | null, number][];
  ll: [number, number][];
  bands?: [number | null, string][];
  osm: string;
};

export type Trip = {
  car: string;
  trip: string;
  view: TripView;
  t0: number;
  t1: number;
  off: number | null;
  cols: number;
  charts: Chart[];
  others: { title: string; unit: string; n: number }[];
  data: Record<string, Column>;
  gg: { n: number; range: number; cells: Record<string, number> } | null;
  track: Track | null;
  report: Report | null;
  racebox: RbHit[];
  files: { csv: string; excel: string; gpx: string | null };
};

export type TripMore = { t0: number; t1: number; cols: number; others: Chart[]; data: Record<string, Column> };

export type Cars = {
  message: string | null;
  pair: 'on' | 'off';
  left: number;
  pending: { id: string; code: string; car: string; app: string | null; ip: string | null; at: number }[];
  cars: {
    car: string;
    keys: { fp: string; static: boolean; added: number | null; used: number | null; app: string | null }[];
    logs: { name: string; bytes: number; href: string }[];
    logsMore: number;
  }[];
};

export type Mark = { v: number | null; trip: string | null; tripThere: boolean; at: number | null } | null;

export type Records = {
  cars: {
    car: string;
    top: { '0-100': Run[]; '80-120': Run[] };
    last: Run[];
    other: { max_kmh: Mark; g_lat: Mark; g_brake: Mark; longest: Mark };
    tyres: { trip: string; tripThere: boolean; at: number | null; med: Wheels | null; delta: Wheels | null }[];
  }[];
  empty: string;
  carNote: string;
};

export type Tg = {
  message: string | null;
  dirOk: boolean;
  nodir: string;
  on: boolean;
  why?: 'bad_token' | 'off';
  stale?: { since: number | null } | null;
  connecting?: boolean;
  bot?: string | null;
  bound?: { tail: string; since: number | null } | null;
  code?: { code: string; left_min: number; link: string | null } | null;
  burned?: boolean;
  blocked?: boolean;
  sent?: { at: number | null; kind: 'test' | 'trip'; ok: boolean; why: string | null }[];
};

export type Msg = { code: string; tone: string; text: string } | null;
export type Line = { tone: string; text: string };

export type Cams = {
  message: Msg;
  lines: Line[];
  attention: { text: string; held?: { source: string; cc: string; held: string } }[];
  files: string[];
  dups: Line | null;
  footer: string[];
  countries: {
    cc: string;
    ru: string;
    mode: string;
    mobile: boolean;
    fetch: boolean;
    total: number;
    hidden: number;
    types: { fixed: number; red_light: number; average_section: number; mobile_zone: number; zone: number };
    sources: string;
    fresh: string;
    legal: string;
    legalRu: string;
    note: string;
  }[];
  sources: { id: string; ru: string; lic: string; link: string; file: boolean; last: string; count: number; merged: number; added: number; on: boolean }[];
  marks: {
    id: string;
    when: string;
    kind: string;
    kindRu: string;
    kmh: number | null;
    lat: number;
    lon: number;
    near: string;
    accept: null | { hide: true } | { kinds: { k: string; ru: string }[]; t: string; p: string; v: string; d: string; c: string };
  }[];
  marksTotal: number;
  manual: { id: string; type: string; typeRu: string; unofficial: boolean; maxspeed: number; dir: string; cc: string; ccRu: string; note: string; lat: number; lon: number }[];
  manualTotal: number;
  hidden: { mark: string; typeRu: string; maxspeed: number; ccRu: string; lat: number; lon: number }[];
  packs: { set: string; serial: number | null; count: number | null; size: string; built: string }[];
  choices: { types: { k: string; ru: string }[]; modes: { mo: string; ru: string }[]; countries: { cc: string; ru: string }[] };
};

export type RbLinks = { to: string; openlap: string; vbo: string; src?: string };
export type RbHit = { car: string; id: string; span: string; hz: number | null; q: string; qRu: string; links: RbLinks };

export type RbList = {
  message: Msg;
  cars: string[];
  uploadMb: number;
  ready: boolean;
  nodir: boolean;
  files: { car: string; id: string; span: string; t0: number; dur: string; hz: number | null; name: string; matching: boolean; trips: { q: string; qRu: string }[]; links: RbLinks }[];
};

export type RbFile = {
  car: string;
  id: string;
  message: Msg;
  span: string;
  name: string;
  kind: string;
  mb: string;
  from: string;
  to: string;
  dur: string;
  n: number;
  hz: string;
  stats: { gaps: number; max_kmh: number | null; km: number | null; g_lat: number | null; g_brake: number | null; g_acc: number | null; sats: number | null };
  warnings: string[];
  match: {
    state: 'none' | 'empty' | 'ok';
    stale: boolean;
    rows: { trip: string; tripThere: boolean; start: string; q: string; qRu: string; why: string | null; lag: string; drift: string; fit: string; speedo: string }[];
  };
  links: RbLinks;
  t0: number;
  t1: number;
  off: number;
  cols: number;
  charts: Chart[];
  data: Record<string, Column>;
  track: Track | null;
};
