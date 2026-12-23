// Reine Logik ohne DOM: Waze-Sensoren finden, Namen kürzen, Verlauf und Wochenprofil auswerten.

export const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

/** Kfz-Kennzeichen großer Städte, für Kurznamen wie „H Hbf“ → „Hannover Hbf“. */
const PLATES = {
  AC: 'Aachen', B: 'Berlin', BN: 'Bonn', D: 'Düsseldorf', DD: 'Dresden', DO: 'Dortmund', E: 'Essen', F: 'Frankfurt',
  H: 'Hannover', HB: 'Bremen', HH: 'Hamburg', K: 'Köln', KA: 'Karlsruhe', KO: 'Koblenz', KS: 'Kassel', L: 'Leipzig',
  M: 'München', MS: 'Münster', MZ: 'Mainz', N: 'Nürnberg', S: 'Stuttgart', WI: 'Wiesbaden',
};
const ABBR = [
  [/^([a-zäöü]{1,3}) hbf$/i, (m, p) => (PLATES[p.toUpperCase()] ? `${PLATES[p.toUpperCase()]} Hbf` : m)],
  [/^bh (.+)$/i, (m, x) => `Bahnhof ${x}`],
];

/** Anzeigenamen aus dem Namen in Home Assistant machen: „Waze Home H Hbf Home H Hbf“ → „Hannover Hbf“. */
export function shortName(name, entityId = '') {
  let s = String(name || '').trim();
  if (!s) s = String(entityId).replace(/^sensor\./, '').replace(/_/g, ' ');
  s = s.replace(/^umgebung\s+/i, '').replace(/^waze\s+/i, '').replace(/\s+(travel time|fahrzeit|reisezeit)$/i, '').replace(/,\s*$/, '').trim();
  // doppelte Hälften („Home X Home X“) zusammenfassen
  const w = s.split(/\s+/);
  if (w.length % 2 === 0) {
    const a = w.slice(0, w.length / 2).join(' ');
    const b = w.slice(w.length / 2).join(' ');
    if (a.toLowerCase() === b.toLowerCase()) s = a;
  }
  s = s.replace(/^home\s+/i, '').replace(/,\s*$/, '').trim() || s;
  for (const [re, to] of ABBR) s = s.replace(re, to);
  return s;
}

/** „Kreuz Nord (A7/A38)“ → { title: 'Kreuz Nord', roads: 'A7/A38', node: true } */
export function splitName(name) {
  const m = String(name).match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  const title = m ? m[1] : String(name);
  const roads = m ? m[2] : '';
  return { title, roads, node: /^(kreuz|dreieck|ak|ad|anschlussstelle|as)\b/i.test(title) };
}

const toEntry = (x) => (typeof x === 'string' ? { entity: x } : x && typeof x === 'object' ? { ...x, entity: x.entity || x.entity_id } : null);

/** exclude darf eine Liste, ein Text („a, b“ oder eine pro Zeile) oder eine Zuordnung sein. */
export function idList(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v.flatMap(idList);
  if (typeof v === 'object') return Object.keys(v).concat(Object.values(v).filter((x) => typeof x === 'string'));
  return String(v).split(/[\s,;]+/).map((x) => x.trim()).filter((x) => x.startsWith('sensor.'));
}

/** Alle Waze-Strecken finden (Integration waze_travel_time), oder die in config.entities genannten. */
export function findRoutes(hass, config = {}) {
  const states = hass.states || {};
  let list;
  if (Array.isArray(config.entities) && config.entities.length) {
    list = config.entities.map(toEntry).filter((e) => e && e.entity);
  } else {
    const reg = Object.values(hass.entities || {}).filter((e) => e.platform === 'waze_travel_time' && String(e.entity_id).startsWith('sensor.'));
    let ids = reg.map((e) => e.entity_id);
    if (!ids.length) ids = Object.keys(states).filter((id) => id.startsWith('sensor.') && /waze/i.test(id));
    const ex = new Set(idList(config.exclude));
    list = ids.filter((id) => !ex.has(id)).map((entity) => ({ entity }));
  }
  const names = config.names || {};
  const routes = list.map((e) => {
    const s = states[e.entity];
    const raw = e.name || names[e.entity] || shortName(s && s.attributes && s.attributes.friendly_name, e.entity);
    const { title, roads, node } = splitName(raw);
    return { id: e.entity, name: title, roads, node: e.group ? e.group === 'nodes' : node };
  });
  if (!(Array.isArray(config.entities) && config.entities.length)) {
    routes.sort((a, b) => a.node - b.node || a.name.localeCompare(b.name, 'de'));
  }
  return routes;
}

/** Aktuelle Fahrzeit in Minuten oder null. */
export function minutes(state) {
  if (!state) return null;
  const v = parseFloat(state.state);
  return Number.isFinite(v) ? v : null;
}

const toMs = (t) => (typeof t === 'number' ? (t < 1e11 ? t * 1000 : t) : Date.parse(t));

/** Verlauf aus history/history_during_period in [{t, v}] umwandeln. */
export function historyPoints(list) {
  const out = [];
  for (const p of list || []) {
    const v = parseFloat(p.s !== undefined ? p.s : p.state);
    const t = toMs(p.lu !== undefined ? p.lu : p.lc !== undefined ? p.lc : p.last_updated || p.last_changed);
    if (Number.isFinite(v) && Number.isFinite(t)) out.push({ t, v });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Letzte bekannte Entfernung und Ziel aus einem Verlauf mit Attributen (erster Punkt trägt sie bei minimal_response). */
export function lastAttrs(list) {
  const out = {};
  for (const p of list || []) {
    const a = p.a || p.attributes;
    if (!a) continue;
    const d = parseFloat(a.distance);
    if (Number.isFinite(d)) out.distance = d;
    if (a.destination) out.destination = a.destination;
    if (a.origin) out.origin = a.origin;
  }
  return out;
}

/** Wochentag 0 = Montag. */
export const weekday = (d) => (d.getDay() + 6) % 7;

/** Stundenwerte (recorder/statistics_during_period, period hour) zu Wochenprofil [7][24] mitteln. */
export function buildProfile(stats) {
  const sum = Array.from({ length: 7 }, () => Array(24).fill(0));
  const n = Array.from({ length: 7 }, () => Array(24).fill(0));
  let samples = 0;
  for (const r of stats || []) {
    const v = r.mean;
    const t = toMs(r.start);
    if (!Number.isFinite(v) || !Number.isFinite(t)) continue;
    const d = new Date(t);
    sum[weekday(d)][d.getHours()] += v;
    n[weekday(d)][d.getHours()] += 1;
    samples++;
  }
  const cell = sum.map((row, w) => row.map((s, h) => (n[w][h] ? s / n[w][h] : null)));
  const hour = Array.from({ length: 24 }, (_, h) => {
    let s = 0;
    let c = 0;
    for (let w = 0; w < 7; w++) { s += sum[w][h]; c += n[w][h]; }
    return c ? s / c : null;
  });
  const vals = cell.flat().filter((v) => v !== null);
  return { cell, hour, samples, min: vals.length ? Math.min(...vals) : null, max: vals.length ? Math.max(...vals) : null };
}

/** Übliche Fahrzeit zu einem Zeitpunkt: gleicher Wochentag und Stunde, sonst Mittel dieser Stunde. */
export function typicalAt(profile, date) {
  if (!profile) return null;
  const v = profile.cell[weekday(date)][date.getHours()];
  return v !== null ? v : profile.hour[date.getHours()];
}

/** Vergleich mit üblich: good | warn | bad | none */
export function level(cur, typ) {
  if (cur === null || typ === null || typ === undefined || typ <= 0) return 'none';
  const r = cur / typ;
  const d = cur - typ;
  if (r >= 1.35 && d >= 5) return 'bad';
  if (r >= 1.15 && d >= 2) return 'warn';
  return 'good';
}

/** Stufe einer Zelle im Wochenprofil, gemessen an der schnellsten Zeit der Strecke. */
export function heat(v, min) {
  if (v === null || !min) return 'none';
  const r = v / min;
  if (r >= 1.4) return 'bad';
  if (r >= 1.15) return 'warn';
  return 'good';
}

/** Die nächsten Stunden mit üblicher Fahrzeit, dazu die schnellste und langsamste. */
export function nextHours(profile, from, count = 12) {
  const out = [];
  const base = new Date(from);
  base.setMinutes(0, 0, 0);
  for (let i = 0; i < count; i++) {
    const d = new Date(base.getTime() + i * 3600000);
    out.push({ date: d, hour: d.getHours(), v: typicalAt(profile, d) });
  }
  const known = out.filter((x) => x.v !== null);
  const best = known.length ? known.reduce((a, b) => (b.v < a.v ? b : a)) : null;
  const worst = known.length ? known.reduce((a, b) => (b.v > a.v ? b : a)) : null;
  return { hours: out, best, worst };
}

/** „10 Min.“, „1 Std. 25 Min.“ */
export function fmtMin(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  const m = Math.round(v);
  if (m < 60) return `${m} Min.`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} Std. ${r} Min.` : `${h} Std.`;
}

/** Kurz für Zellen: „12“, „1:25“ */
export function fmtShort(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '';
  const m = Math.round(v);
  return m < 60 ? String(m) : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

export const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** „+4 Min. mehr als üblich“ */
export function deltaText(cur, typ) {
  if (cur === null || typ === null || typ === undefined) return '';
  const d = Math.round(cur - typ);
  if (d >= 1) return `+${d} Min.`;
  if (d <= -1) return `${d} Min.`.replace('-', '−');
  return 'wie üblich';
}

/** Zusammenfassung für den Kopf. */
export function summary(rows) {
  const slow = rows.filter((r) => r.level === 'bad' || r.level === 'warn').sort((a, b) => (b.cur - b.typ) - (a.cur - a.typ));
  if (!rows.some((r) => r.cur !== null)) return { text: 'Noch keine Fahrzeiten', tone: 'none' };
  const stale = rows.filter((r) => r.staleAt);
  if (stale.length === rows.length) {
    const last = new Date(Math.max(...stale.map((r) => r.staleAt.getTime())));
    return { text: `Waze liefert gerade keine Fahrzeiten · letzter Stand ${hhmm(last)}`, tone: 'warn' };
  }
  if (!slow.length) return { text: 'Alle Strecken frei', tone: 'good' };
  const names = slow.slice(0, 3).map((r) => `${r.name} ${deltaText(r.cur, r.typ)}`).join(' · ');
  return { text: `${slow.length === 1 ? 'Eine Strecke' : `${slow.length} Strecken`} langsamer als üblich: ${names}`, tone: slow.some((r) => r.level === 'bad') ? 'bad' : 'warn' };
}

/** Luftlinie in km zwischen Home ({latitude, longitude}) und einem Ziel „lat,lon“; sonst null. */
export function parseLatLon(v) {
  if (Array.isArray(v) && v.length === 2) return { latitude: +v[0], longitude: +v[1] };
  const m = String(v || '').match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  return m ? { latitude: +m[1], longitude: +m[2] } : null;
}

export function airKm(home, dest) {
  if (Array.isArray(dest)) dest = dest.join(',');
  const m = String(dest || '').match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!m || !home || !Number.isFinite(home.latitude) || !Number.isFinite(home.longitude)) return null;
  const rad = (d) => (d * Math.PI) / 180;
  const [la1, lo1, la2, lo2] = [home.latitude, home.longitude, +m[1], +m[2]].map(rad);
  const h = Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * Entfernung je Strecke festlegen: Waze-Strecke in km, sonst Luftlinie × 1,3,
 * sonst aus der schnellsten Fahrzeit geschätzt (mit dem km-pro-Minute-Verhältnis der übrigen Strecken).
 * Setzt r.km und r.kmGuess.
 */
export function fillDistance(rows) {
  const ratios = rows.filter((r) => Number.isFinite(r.dist) && Number.isFinite(r.free) && r.free > 0).map((r) => r.dist / r.free).sort((a, b) => a - b);
  const perMin = ratios.length ? ratios[Math.floor(ratios.length / 2)] : 0.8;
  for (const r of rows) {
    r.kmGuess = false;
    r.airGuess = false;
    if (Number.isFinite(r.dist)) r.km = r.dist;
    else if (Number.isFinite(r.air)) { r.km = r.air * 1.3; r.kmGuess = true; }
    else if (Number.isFinite(r.free)) { r.km = r.free * perMin; r.kmGuess = true; }
    else r.km = Infinity;
    // Sortiert wird nach Luftlinie ab Home; fehlt sie, aus der Strecke geschätzt (Straße ≈ 1,3 × Luftlinie).
    if (Number.isFinite(r.air)) r.sortKm = r.air;
    else { r.sortKm = r.km / 1.3; r.airGuess = true; }
  }
  return rows;
}

/** Strecken sortieren: 'distance' = nächstes Ziel oben (Luftlinie ab Home), 'name' = A–Z, 'config' = wie eingetragen. */
export function sortRows(rows, mode = 'distance') {
  const byName = (a, b) => a.name.localeCompare(b.name, 'de');
  if (mode === 'name') return [...rows].sort(byName);
  if (mode === 'config') return rows;
  const list = fillDistance([...rows]);
  return list.sort((a, b) => a.sortKm - b.sortKm || byName(a, b));
}
