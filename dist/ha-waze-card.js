/* ha-waze-card – erzeugt aus src/, nicht von Hand ändern */
(() => {
// Reine Logik ohne DOM: Waze-Sensoren finden, Namen kürzen, Verlauf und Wochenprofil auswerten.

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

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
function shortName(name, entityId = '') {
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
function splitName(name) {
  const m = String(name).match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  const title = m ? m[1] : String(name);
  const roads = m ? m[2] : '';
  return { title, roads, node: /^(kreuz|dreieck|ak|ad|anschlussstelle|as)\b/i.test(title) };
}

const toEntry = (x) => (typeof x === 'string' ? { entity: x } : x && typeof x === 'object' ? { ...x, entity: x.entity || x.entity_id } : null);

/** exclude darf eine Liste, ein Text („a, b“ oder eine pro Zeile) oder eine Zuordnung sein. */
function idList(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v.flatMap(idList);
  if (typeof v === 'object') return Object.keys(v).concat(Object.values(v).filter((x) => typeof x === 'string'));
  return String(v).split(/[\s,;]+/).map((x) => x.trim()).filter((x) => x.startsWith('sensor.'));
}

/** Alle Waze-Strecken finden (Integration waze_travel_time), oder die in config.entities genannten. */
function findRoutes(hass, config = {}) {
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
function minutes(state) {
  if (!state) return null;
  const v = parseFloat(state.state);
  return Number.isFinite(v) ? v : null;
}

const toMs = (t) => (typeof t === 'number' ? (t < 1e11 ? t * 1000 : t) : Date.parse(t));

/** Verlauf aus history/history_during_period in [{t, v}] umwandeln. */
function historyPoints(list) {
  const out = [];
  for (const p of list || []) {
    const v = parseFloat(p.s !== undefined ? p.s : p.state);
    const t = toMs(p.lu !== undefined ? p.lu : p.lc !== undefined ? p.lc : p.last_updated || p.last_changed);
    if (Number.isFinite(v) && Number.isFinite(t)) out.push({ t, v });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Letzte bekannte Entfernung und Ziel aus einem Verlauf mit Attributen (erster Punkt trägt sie bei minimal_response). */
function lastAttrs(list) {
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
const weekday = (d) => (d.getDay() + 6) % 7;

/** Stundenwerte (recorder/statistics_during_period, period hour) zu Wochenprofil [7][24] mitteln. */
function buildProfile(stats) {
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
function typicalAt(profile, date) {
  if (!profile) return null;
  const v = profile.cell[weekday(date)][date.getHours()];
  return v !== null ? v : profile.hour[date.getHours()];
}

/** Vergleich mit üblich: good | warn | bad | none */
function level(cur, typ) {
  if (cur === null || typ === null || typ === undefined || typ <= 0) return 'none';
  const r = cur / typ;
  const d = cur - typ;
  if (r >= 1.35 && d >= 5) return 'bad';
  if (r >= 1.15 && d >= 2) return 'warn';
  return 'good';
}

/** Stufe einer Zelle im Wochenprofil, gemessen an der schnellsten Zeit der Strecke. */
function heat(v, min) {
  if (v === null || !min) return 'none';
  const r = v / min;
  if (r >= 1.4) return 'bad';
  if (r >= 1.15) return 'warn';
  return 'good';
}

/** Die nächsten Stunden mit üblicher Fahrzeit, dazu die schnellste und langsamste. */
function nextHours(profile, from, count = 12) {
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
function fmtMin(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  const m = Math.round(v);
  if (m < 60) return `${m} Min.`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} Std. ${r} Min.` : `${h} Std.`;
}

/** Kurz für Zellen: „12“, „1:25“ */
function fmtShort(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '';
  const m = Math.round(v);
  return m < 60 ? String(m) : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** „+4 Min. mehr als üblich“ */
function deltaText(cur, typ) {
  if (cur === null || typ === null || typ === undefined) return '';
  const d = Math.round(cur - typ);
  if (d >= 1) return `+${d} Min.`;
  if (d <= -1) return `${d} Min.`.replace('-', '−');
  return 'wie üblich';
}

/** Zusammenfassung für den Kopf. */
function summary(rows) {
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
function parseLatLon(v) {
  if (Array.isArray(v) && v.length === 2) return { latitude: +v[0], longitude: +v[1] };
  const m = String(v || '').match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  return m ? { latitude: +m[1], longitude: +m[2] } : null;
}

function airKm(home, dest) {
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
function fillDistance(rows) {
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
function sortRows(rows, mode = 'distance') {
  const byName = (a, b) => a.name.localeCompare(b.name, 'de');
  if (mode === 'name') return [...rows].sort(byName);
  if (mode === 'config') return rows;
  const list = fillDistance([...rows]);
  return list.sort((a, b) => a.sortKm - b.sortKm || byName(a, b));
}


const VERSION = '0.1.7';
const DESIGN_W = 1280;
const DESIGN_H = 1024;
const HOUR = 3600000;

const P = {
  car: '<path d="M5 17h14M6 17v2M18 17v2M4 13l2-5a2 2 0 0 1 1.9-1.4h8.2A2 2 0 0 1 18 8l2 5v4H4z"/><path d="M7.5 14h.01M16.5 14h.01"/>',
  node: '<path d="M12 3v18M3 12h18"/><circle cx="12" cy="12" r="3"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  chart: '<path d="M4 19h16M6 16l4-5 3 3 5-7"/>',
};
const ic = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[name] || ''}</svg>`;
const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Große Zahl mit Einheit: „13 Min.“ oder ab 100 Minuten „5:08 Std.“ */
const fmtKm = (v) => (v < 10 ? v.toFixed(1).replace('.', ',') : String(Math.round(v)));
const bigNum = (v) => (v === null ? '–' : v >= 100 ? `${fmtShort(v)}<small>Std.</small>` : `${Math.round(v)}<small>Min.</small>`);

const STYLE = `
:host{display:block;position:relative;overflow:hidden;box-sizing:border-box;font-family:Inter,Roboto,system-ui,sans-serif;background:var(--bg);
  --bg:#F2F4F6;--card:#FFFFFF;--inner:#EEF1F4;--line:#D9DFE5;--text:#16202A;--muted:#55626E;--border:#B5C0CA;
  --accent:#F2B544;--good:#1E9E7A;--warn:#C98A00;--bad:#D64545}
:host([data-theme="dark"]){--bg:#0F1418;--card:#182028;--inner:#1F2933;--line:#26313B;--text:#E8EEF2;--muted:#9AA8B4;--border:#33414D;
  --good:#5FD4B1;--warn:#F2B544;--bad:#FF6B6B}
*{box-sizing:border-box;margin:0}
.stage{position:absolute;left:0;top:0;width:${DESIGN_W}px;height:${DESIGN_H}px;transform-origin:0 0;padding:16px;display:grid;gap:12px;
  grid-template-columns:456px minmax(0,1fr);grid-template-rows:96px minmax(0,1fr);background:var(--bg);color:var(--text);font-size:13px;line-height:1.3}
.c{background:var(--card);border-radius:12px;padding:16px;display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden;position:relative}
h3{font-size:11.5px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:var(--muted);display:flex;align-items:center;gap:8px;min-height:22px;white-space:nowrap}
h3 .r{margin-left:auto;letter-spacing:0;text-transform:none;font-weight:600}
.num{font-variant-numeric:tabular-nums}
.mu{color:var(--muted)}
svg.i{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
button{font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;border:0;background:none;padding:0;text-align:left}
.pill{font-size:12px;font-weight:700;padding:3px 9px;border-radius:20px;background:var(--inner);color:var(--muted);display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.pill.good{background:color-mix(in srgb,var(--good) 16%,transparent);color:var(--good)}
.pill.warn{background:color-mix(in srgb,var(--warn) 18%,transparent);color:var(--warn)}
.pill.bad{background:color-mix(in srgb,var(--bad) 16%,transparent);color:var(--bad)}

.head{grid-column:1/3;flex-direction:row;align-items:center;gap:18px;padding:14px 22px}
.head .ico{width:52px;height:52px;border-radius:12px;background:var(--inner);display:grid;place-items:center;flex:none}
.head .ico svg{width:28px;height:28px}
.head .t{flex:1;min-width:0}
.head .t b{font-size:26px;font-weight:700;display:block}
.head .t span{font-size:15px;font-weight:600;display:block;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.head .t span.good{color:var(--good)}.head .t span.warn{color:var(--warn)}.head .t span.bad{color:var(--bad)}
.head .clock{text-align:right}
.head .clock b{font-size:34px;font-weight:700;display:block;line-height:1}
.head .clock span{font-size:13px;color:var(--muted)}

.list{padding:12px 10px 10px}
.list h3{padding:0 8px}
.list .grp+.grp{margin-top:10px}
.rows{overflow-y:auto;min-height:0;flex:1;scrollbar-width:none}
.rows::-webkit-scrollbar{display:none}
.row{display:grid;grid-template-columns:minmax(0,1fr) 80px 66px 76px;align-items:center;gap:10px;width:100%;min-height:44px;padding:5px 8px;border-radius:10px}
.row+.row{border-top:1px solid var(--line)}
.row.sel{background:var(--inner);border-top-color:transparent}
.row.sel+.row{border-top-color:transparent}
.row .nm{min-width:0}
.row .nm b{display:block;font-size:14.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.row .nm span{display:block;font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.row .v{font-size:20px;font-weight:700;text-align:right;white-space:nowrap}
.row .v small{font-size:11px;font-weight:600;color:var(--muted);margin-left:2px}
.row .d{justify-self:end}
.row .v.old{color:var(--muted)}
.sort{display:flex;gap:4px}
.sort button{font-size:11.5px;font-weight:700;padding:4px 10px;border-radius:14px;color:var(--muted);border:1px solid var(--line)}
.sort button.on{background:var(--text);color:var(--card);border-color:var(--text)}
.spark{width:80px;height:28px;display:block}
.spark path{fill:none;stroke:var(--muted);stroke-width:1.5;stroke-linejoin:round}
.spark .area{fill:color-mix(in srgb,var(--muted) 12%,transparent);stroke:none}
.spark.good path{stroke:var(--good)}.spark.good .area{fill:color-mix(in srgb,var(--good) 12%,transparent)}
.spark.warn path{stroke:var(--warn)}.spark.warn .area{fill:color-mix(in srgb,var(--warn) 14%,transparent)}
.spark.bad path{stroke:var(--bad)}.spark.bad .area{fill:color-mix(in srgb,var(--bad) 12%,transparent)}

.det{padding:18px 20px;gap:14px}
.top{display:flex;align-items:flex-start;gap:16px}
.top .nm{flex:1;min-width:0}
.top .nm b{font-size:28px;font-weight:700;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.top .nm span{display:block;font-size:13.5px;color:var(--muted);margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.top .nm .facts{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}
.top .big{text-align:right}
.top .big b{font-size:64px;font-weight:700;line-height:.95;display:block}
.top .big b small{font-size:20px;color:var(--muted);font-weight:600;margin-left:4px}
.top .big b.good{color:var(--good)}.top .big b.warn{color:var(--warn)}.top .big b.bad{color:var(--bad)}
.top .big span{font-size:13px;color:var(--muted);display:block;margin-top:6px}
.box{background:var(--inner);border-radius:10px;padding:12px 14px}
.chart{display:block;width:100%;height:250px}
.chart .grid line{stroke:var(--line);stroke-width:1}
.chart text{fill:var(--muted);font-size:11px;font-family:inherit}
.chart .typ{fill:none;stroke:var(--muted);stroke-width:2;stroke-dasharray:5 5}
.chart .act{fill:none;stroke:var(--text);stroke-width:2.4;stroke-linejoin:round}
.chart .now{stroke:var(--accent);stroke-width:2}
.chart .dot{fill:var(--accent)}
.legend{display:flex;gap:16px;font-size:12px;color:var(--muted);margin-top:6px}
.legend i{display:inline-block;width:18px;height:0;border-top:2.4px solid var(--text);vertical-align:middle;margin-right:6px}
.legend i.d{border-top:2px dashed var(--muted)}
.legend i.n{border-top:2px solid var(--accent)}
.hm{display:grid;grid-template-columns:30px repeat(24,minmax(0,1fr));gap:2px}
.hm .h{font-size:10.5px;color:var(--muted);text-align:center;height:16px}
.hm .w{font-size:11.5px;font-weight:700;color:var(--muted);display:flex;align-items:center}
.hm .w.today{color:var(--text)}
.hm .x{height:27px;border-radius:4px;display:grid;place-items:center;font-size:11px;font-weight:600;font-variant-numeric:tabular-nums;background:var(--card);color:var(--muted)}
.hm .x.good{background:color-mix(in srgb,var(--good) 20%,var(--card));color:var(--text)}
.hm .x.warn{background:color-mix(in srgb,var(--warn) 34%,var(--card));color:var(--text)}
.hm .x.bad{background:color-mix(in srgb,var(--bad) 40%,var(--card));color:var(--text)}
.hm .x.cur{outline:2.5px solid var(--accent);outline-offset:-1px}
.next{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:6px}
.next div{background:var(--card);border-radius:8px;padding:7px 2px 6px;text-align:center}
.next div b{display:block;font-size:17px;font-weight:700}
.next div span{display:block;font-size:11px;color:var(--muted)}
.next div.best{box-shadow:inset 0 0 0 2px var(--good)}
.next div.worst{box-shadow:inset 0 0 0 2px var(--bad)}
.next div.best span,.next div.worst span{font-weight:700}
.next div.best span{color:var(--good)}.next div.worst span{color:var(--bad)}
.hint{font-size:12.5px;color:var(--muted);margin-top:8px}
.empty{flex:1;display:grid;place-items:center;text-align:center;color:var(--muted);font-size:14px;padding:20px}
`;

class HaWazeCard extends HTMLElement {
  setConfig(config) {
    if (config && config.entities !== undefined && !Array.isArray(config.entities)) {
      throw new Error('ha-waze-card: "entities" muss eine Liste sein, z. B. - sensor.waze_home_buero');
    }
    this._config = { theme: 'light', days: 28, ...(config || {}) };
    this._routes = null;
    this._loaded = 0;
    this._queue();
  }

  set hass(hass) {
    const old = this._hass;
    this._hass = hass;
    if (!this._config) return;
    if (!old || old.entities !== hass.entities) this._routes = null;
    if (this.isConnected && !this._root) this._build();
    if (Date.now() - this._loaded > 5 * 60000) this._load();
    this._queue();
  }

  getCardSize() {
    return 12;
  }

  connectedCallback() {
    if (this._hass && this._config && !this._root) this._build();
    this._timer = setInterval(() => { this._load(); this._queue(); }, 5 * 60000);
    this._clock = setInterval(() => this._queue(), 30000);
    if (typeof ResizeObserver !== 'undefined' && this._root && !this._ro) {
      this._ro = new ResizeObserver(() => this._fit());
      this._ro.observe(this);
    }
  }

  disconnectedCallback() {
    clearInterval(this._timer);
    clearInterval(this._clock);
    if (this._ro) this._ro.disconnect();
    this._ro = null;
  }

  _build() {
    if (!this.shadowRoot) this.attachShadow({ mode: 'open' });
    this.style.height = String(this._config.height || 'calc(100vh - var(--header-height, 56px))');
    this.shadowRoot.innerHTML = `<style>${STYLE}</style><div class="stage" id="stage"></div>`;
    this._root = this.shadowRoot;
    this._stage = this._root.getElementById('stage');
    this._root.addEventListener('click', (ev) => this._onClick(ev));
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this._fit());
      this._ro.observe(this);
    }
  }

  /** Die Entwurfsfläche 1280 × 1024 als Ganzes auf die verfügbare Größe skalieren und mittig setzen. */
  _fit() {
    const w = this.clientWidth;
    const h = this.clientHeight;
    if (!w || !h || !this._stage) return;
    const k = Math.min(w / DESIGN_W, h / DESIGN_H);
    this._stage.style.transform = `translate(${Math.max(0, (w - DESIGN_W * k) / 2)}px, ${Math.max(0, (h - DESIGN_H * k) / 2)}px) scale(${k})`;
  }

  _queue() {
    if (this._raf || !this._root) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = null;
      try {
        this._render();
      } catch (e) {
        console.error('ha-waze-card:', e);
        if (this._stage) {
          this._stage.innerHTML = `<div class="c" style="grid-column:1/3;grid-row:1/3"><div class="empty">Die Karte konnte nicht zeichnen: ${esc(e && e.message)}<br>Bitte die Einstellungen der Karte prüfen (z. B. <b>exclude</b> als Liste).</div></div>`;
        }
      }
    });
  }

  _getRoutes() {
    if (!this._routes) this._routes = findRoutes(this._hass, this._config);
    return this._routes;
  }

  /** Verlauf der letzten 24 Stunden und Stundenmittel der letzten Wochen holen. */
  async _load() {
    if (!this._hass || !this._config || this._loading) return;
    const ids = this._getRoutes().map((r) => r.id);
    if (!ids.length) return;
    this._loading = true;
    this._loaded = Date.now();
    const now = new Date();
    try {
      const hist = await this._hass.callWS({
        type: 'history/history_during_period',
        start_time: new Date(now.getTime() - 24 * HOUR).toISOString(),
        end_time: now.toISOString(),
        entity_ids: ids,
        minimal_response: true,
        no_attributes: false,
        significant_changes_only: false,
      });
      this._hist = {};
      this._attrs = {};
      for (const id of ids) {
        this._hist[id] = historyPoints(hist && hist[id]);
        this._attrs[id] = lastAttrs(hist && hist[id]);
      }
    } catch (e) {
      console.warn('ha-waze-card: Verlauf nicht geladen', e);
    }
    try {
      const days = Math.max(1, Number(this._config.days) || 28);
      const stats = await this._hass.callWS({
        type: 'recorder/statistics_during_period',
        start_time: new Date(now.getTime() - days * 24 * HOUR).toISOString(),
        end_time: now.toISOString(),
        statistic_ids: ids,
        period: 'hour',
        types: ['mean'],
      });
      this._prof = {};
      for (const id of ids) this._prof[id] = buildProfile(stats && stats[id]);
    } catch (e) {
      console.warn('ha-waze-card: Statistik nicht geladen', e);
    }
    this._loading = false;
    this._queue();
  }

  _rows(now) {
    const states = this._hass.states;
    return this._getRoutes().map((r) => {
      const s = states[r.id];
      const live = minutes(s);
      const prof = this._prof && this._prof[r.id];
      let typ = typicalAt(prof, now);
      if ((typ === null || typ === undefined) && this._hist && this._hist[r.id] && this._hist[r.id].length > 6) {
        const v = this._hist[r.id].map((p) => p.v).sort((a, b) => a - b);
        typ = v[Math.floor(v.length / 2)];
      }
      const a = (s && s.attributes) || {};
      // Liefert Waze gerade nichts (unavailable), den letzten Wert aus dem Verlauf zeigen.
      let cur = live;
      let staleAt = null;
      const hist = this._hist && this._hist[r.id];
      if (cur === null && hist && hist.length) {
        cur = hist[hist.length - 1].v;
        staleAt = new Date(hist[hist.length - 1].t);
      }
      let dist = parseFloat(a.distance);
      const cache = this._distCache();
      if (Number.isFinite(dist)) {
        if (cache[r.id] !== dist) { cache[r.id] = dist; this._distSave(); }
      } else if (Number.isFinite(cache[r.id])) dist = cache[r.id];
      const old = (this._attrs && this._attrs[r.id]) || {};
      if (!Number.isFinite(dist) && Number.isFinite(old.distance)) dist = old.distance;
      const coords = this._config.coords || {};
      const home = parseLatLon(coords.home) || parseLatLon(a.origin || old.origin) || this._hass.config;
      const air = airKm(home, coords[r.id] || a.destination || old.destination);
      const t = typ === undefined ? null : typ;
      return { ...r, state: s, cur, staleAt, typ: t, level: level(cur, t), dist, air, free: prof && prof.min, via: a.route || '', prof };
    });
  }

  _distCache() {
    if (!this._dist) {
      try { this._dist = JSON.parse(localStorage.getItem('ha-waze-card:dist') || '{}'); } catch (e) { this._dist = {}; }
    }
    return this._dist;
  }

  _distSave() {
    try { localStorage.setItem('ha-waze-card:dist', JSON.stringify(this._dist)); } catch (e) { /* egal */ }
  }

  _sortMode() {
    if (this._sort) return this._sort;
    let m = null;
    try { m = localStorage.getItem('ha-waze-card:sort'); } catch (e) { /* egal */ }
    return m || this._config.sort || (Array.isArray(this._config.entities) && this._config.entities.length ? 'config' : 'distance');
  }

  _render() {
    const h = this._hass;
    const c = this._config;
    if (!h || !c || !this._stage) return;
    const dark = c.theme === 'dark' || (c.theme === 'auto' && h.themes && h.themes.darkMode);
    this.setAttribute('data-theme', dark ? 'dark' : 'light');
    this._fit();
    const now = this._now ? this._now() : new Date();
    const rows = this._rows(now);
    if (!rows.length) {
      this._stage.innerHTML = `<div class="c head">${this._headHtml(now, { text: 'Keine Waze-Strecken gefunden', tone: 'none' })}</div>
        <div class="c" style="grid-column:1/3"><div class="empty">Keine Sensoren der Integration „Waze-Fahrzeit“ gefunden.<br>Unter <b>entities</b> lassen sie sich auch einzeln eintragen.</div></div>`;
      return;
    }
    if (!this._sel || !rows.some((r) => r.id === this._sel)) this._sel = (rows.find((r) => r.id === c.selected) || rows[0]).id;
    const sel = rows.find((r) => r.id === this._sel);
    this._stage.innerHTML = `<div class="c head">${this._headHtml(now, summary(rows))}</div>
      <div class="c list">${this._listHtml(rows)}</div>
      <div class="c det">${this._detailHtml(sel, now)}</div>`;
  }

  _headHtml(now, sum) {
    const date = now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
    return `<div class="ico">${ic('car')}</div>
      <div class="t"><b>${esc(this._config.title || 'Fahrzeit')}</b><span class="${sum.tone}">${esc(sum.text)}</span></div>
      <div class="clock"><b class="num">${hhmm(now)}</b><span>${esc(date)}</span></div>`;
  }

  _listHtml(rows) {
    const mode = this._sortMode();
    fillDistance(rows);
    const groups = [
      ['Ziele', sortRows(rows.filter((r) => !r.node), mode)],
      ['Autobahnkreuze', sortRows(rows.filter((r) => r.node), mode)],
    ].filter(([, list]) => list.length);
    const row = (r) => {
      const shown = Number.isFinite(r.air) ? r.air : r.km;
      const km = Number.isFinite(shown) ? `${!Number.isFinite(r.air) && r.kmGuess ? 'ca. ' : ''}${fmtKm(shown)} km` : '';
      const sub = [r.roads, km].filter(Boolean).join(' · ');
      const pill = r.level === 'none' ? '' : `<span class="pill ${r.level}">${esc(deltaText(r.cur, r.typ))}</span>`;
      return `<button class="row${r.id === this._sel ? ' sel' : ''}" data-a="sel" data-id="${esc(r.id)}">
        <span class="nm"><b>${esc(r.name)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</span>
        ${this._spark(this._hist && this._hist[r.id], r.level)}
        <span class="v num${r.staleAt ? ' old' : ''}">${bigNum(r.cur)}</span>
        <span class="d">${pill}</span></button>`;
    };
    return `<div class="rows">${groups.map(([t, list], i) => `<div class="grp"><h3>${t}${i ? '' : `<span class="r sort"><button data-a="sort" data-m="distance" class="${mode === 'distance' ? 'on' : ''}">nächste oben</button><button data-a="sort" data-m="name" class="${mode === 'name' ? 'on' : ''}">A–Z</button></span>`}</h3>${list.map(row).join('')}</div>`).join('')}</div>`;
  }

  _spark(pts, lvl) {
    const W = 80;
    const H = 28;
    if (!pts || pts.length < 2) return `<svg class="spark" viewBox="0 0 ${W} ${H}"></svg>`;
    const t1 = pts[pts.length - 1].t;
    const t0 = t1 - 24 * HOUR;
    const vs = pts.map((p) => p.v);
    const lo = Math.min(...vs);
    const hi = Math.max(...vs, lo + 1);
    const xy = pts.filter((p) => p.t >= t0).map((p) => [((p.t - t0) / (t1 - t0)) * W, H - 2 - ((p.v - lo) / (hi - lo)) * (H - 4)]);
    if (xy.length < 2) return `<svg class="spark" viewBox="0 0 ${W} ${H}"></svg>`;
    const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
    return `<svg class="spark ${lvl}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path class="area" d="${line}L${xy[xy.length - 1][0].toFixed(1)} ${H}L${xy[0][0].toFixed(1)} ${H}Z"/><path d="${line}"/></svg>`;
  }

  _detailHtml(r, now) {
    const sub = [r.roads, Number.isFinite(r.air) ? `Luftlinie ${fmtKm(r.air)} km` : '', Number.isFinite(r.dist) ? `Strecke ${fmtKm(r.dist)} km` : '', r.via ? `über ${r.via}` : ''].filter(Boolean).join(' · ');
    const arrive = r.cur === null || r.staleAt ? '' : hhmm(new Date(now.getTime() + r.cur * 60000));
    const facts = [
      r.typ !== null ? `<span class="pill">üblich jetzt ${esc(fmtMin(r.typ))}</span>` : '',
      r.level !== 'none' ? `<span class="pill ${r.level}">${esc(deltaText(r.cur, r.typ))}</span>` : '',
      arrive ? `<span class="pill">Ankunft ${arrive}</span>` : '',
    ].join('');
    const prof = r.prof;
    const hasProf = prof && prof.samples > 0;
    const nx = hasProf ? nextHours(prof, now, 12) : null;
    let hint = '';
    if (nx && nx.best && nx.worst && nx.worst.v - nx.best.v >= 2) {
      hint = `Am schnellsten um ${String(nx.best.hour).padStart(2, '0')} Uhr (${fmtMin(nx.best.v)}), am langsamsten um ${String(nx.worst.hour).padStart(2, '0')} Uhr (${fmtMin(nx.worst.v)}).`;
    } else if (nx) {
      hint = 'In den nächsten Stunden kaum Unterschied.';
    }
    const days = Math.max(1, Number(this._config.days) || 28);
    return `<div class="top">
        <div class="nm"><b>${esc(r.name)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}<div class="facts">${facts}</div></div>
        <button class="big" data-a="more" data-id="${esc(r.id)}"><b class="num ${r.staleAt ? '' : r.level}">${bigNum(r.cur)}</b><span>${r.staleAt ? `Waze liefert gerade nichts · Stand ${hhmm(r.staleAt)}` : 'ab Home, gerade eben'}</span></button>
      </div>
      <div class="box"><h3>${ic('chart')}Verlauf · letzte 18 Std. und die nächsten 6</h3>${this._chart(r, now)}
        <div class="legend"><span><i></i>gemessen</span><span><i class="d"></i>üblich an diesem Wochentag</span><span><i class="n"></i>jetzt</span></div></div>
      <div class="box"><h3>${ic('clock')}Wann wie lange<span class="r mu">Minuten je Stunde · Mittel der letzten ${days} Tage</span></h3>
        ${hasProf ? this._heatmap(prof, now) : `<div class="empty">Noch keine Statistik. Home Assistant bildet sie stündlich, nach einem Tag steht hier das erste Bild, nach einer Woche jeder Wochentag.</div>`}</div>
      <div class="box"><h3>${ic('flag')}Abfahrt in den nächsten Stunden<span class="r mu">üblich</span></h3>
        ${nx ? `${this._next(nx)}<div class="hint">${esc(hint)}</div>` : '<div class="hint">Sobald Statistik da ist, steht hier, wann sich die Abfahrt lohnt.</div>'}</div>`;
  }

  _chart(r, now) {
    const W = 740;
    const H = 250;
    const L = 30;
    const B = 20;
    const T = 6;
    const t0 = now.getTime() - 18 * HOUR;
    const t1 = now.getTime() + 6 * HOUR;
    const x = (t) => L + ((t - t0) / (t1 - t0)) * (W - L - 4);
    const pts = ((this._hist && this._hist[r.id]) || []).filter((p) => p.t >= t0);
    if (r.cur !== null) pts.push({ t: now.getTime(), v: r.cur });
    const typ = [];
    if (r.prof && r.prof.samples) {
      const start = new Date(t0);
      start.setMinutes(0, 0, 0);
      for (let t = start.getTime(); t <= t1 + HOUR; t += HOUR) {
        const v = typicalAt(r.prof, new Date(t));
        if (v !== null && v !== undefined) typ.push({ t: t + HOUR / 2, v });
      }
    }
    const all = pts.map((p) => p.v).concat(typ.map((p) => p.v));
    if (!all.length) return '<div class="empty" style="height:250px">Noch kein Verlauf.</div>';
    let lo = Math.floor(Math.min(...all) - 1);
    let hi = Math.ceil(Math.max(...all) + 1);
    if (hi - lo < 4) { lo -= 2; hi += 2; }
    lo = Math.max(0, lo);
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const path = (list) => list.filter((p) => p.t >= t0 && p.t <= t1).map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join('');
    const step = hi - lo > 30 ? 10 : hi - lo > 12 ? 5 : 2;
    let grid = '';
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
      grid += `<line x1="${L}" x2="${W}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${v}</text>`;
    }
    const first = new Date(t0);
    first.setMinutes(0, 0, 0);
    let labels = '';
    for (let t = first.getTime() + HOUR; t < t1; t += HOUR) {
      const d = new Date(t);
      if (d.getHours() % 3) continue;
      labels += `<text x="${x(t).toFixed(1)}" y="${H - 4}" text-anchor="middle">${d.getHours() === 0 ? WEEKDAYS[weekday(d)] : `${d.getHours()}:00`}</text>`;
    }
    const nx = x(now.getTime());
    const cy = r.cur !== null ? `<circle class="dot" cx="${nx.toFixed(1)}" cy="${y(r.cur).toFixed(1)}" r="5"/>` : '';
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><g class="grid">${grid}</g>${labels}
      ${typ.length ? `<path class="typ" d="${path(typ)}"/>` : ''}${pts.length > 1 ? `<path class="act" d="${path(pts)}"/>` : ''}
      <line class="now" x1="${nx.toFixed(1)}" x2="${nx.toFixed(1)}" y1="${T}" y2="${H - B}"/>${cy}</svg>`;
  }

  _heatmap(prof, now) {
    const wd = weekday(now);
    const hr = now.getHours();
    let html = '<span></span>';
    for (let h = 0; h < 24; h++) html += `<span class="h">${h % 3 ? '' : h}</span>`;
    for (let w = 0; w < 7; w++) {
      html += `<span class="w${w === wd ? ' today' : ''}">${WEEKDAYS[w]}</span>`;
      for (let h = 0; h < 24; h++) {
        const v = prof.cell[w][h];
        html += `<span class="x ${heat(v, prof.min)}${w === wd && h === hr ? ' cur' : ''}">${fmtShort(v)}</span>`;
      }
    }
    return `<div class="hm num">${html}</div>`;
  }

  _next(nx) {
    return `<div class="next num">${nx.hours.map((x) => {
      const cls = nx.best && x === nx.best && nx.worst.v - nx.best.v >= 2 ? 'best' : nx.worst && x === nx.worst && nx.worst.v - nx.best.v >= 2 ? 'worst' : '';
      return `<div class="${cls}"><b>${x.v === null ? '–' : Math.round(x.v)}</b><span>${String(x.hour).padStart(2, '0')}:00</span></div>`;
    }).join('')}</div>`;
  }

  _onClick(ev) {
    const el = ev.composedPath().find((n) => n.dataset && n.dataset.a);
    if (!el) return;
    if (el.dataset.a === 'sel') {
      this._sel = el.dataset.id;
      this._queue();
    } else if (el.dataset.a === 'sort') {
      this._sort = el.dataset.m;
      try { localStorage.setItem('ha-waze-card:sort', this._sort); } catch (e) { /* egal */ }
      this._queue();
    } else if (el.dataset.a === 'more') {
      this.dispatchEvent(new CustomEvent('hass-more-info', { detail: { entityId: el.dataset.id }, bubbles: true, composed: true }));
    }
  }

  static getStubConfig() {
    return { theme: 'auto' };
  }
}

if (!customElements.get('ha-waze-card')) {
  customElements.define('ha-waze-card', HaWazeCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: 'ha-waze-card',
    name: 'ha-waze-card',
    description: 'Alle Waze-Strecken ab Home: jetzt, üblich, Verlauf und wann man wie lange braucht.',
  });
  console.info(`%c ha-waze-card ${VERSION} `, 'background:#1E9E7A;color:#fff;border-radius:3px');
}

})();
