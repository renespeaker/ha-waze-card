// Beispieldaten: Renés Waze-Sensoren vom 17.12.2026 (Entitäts-IDs echt, Namen und Zeiten ausgedacht).
const HOME = { latitude: 50.73, longitude: 7.10 };
const AIR = {"flugplatz_hangelar": 6.5, "bh_beuel": 1.2, "bn_hbf": 3.4, "home_bnlw": 2.1, "bonn_nordost": 2.6, "heumar": 17.0, "augustin_west": 4.4, "flughafen": 13.5, "h_hbf": 240, "home_hq": 3.0, "kita": 2.4, "koln_hbf": 24.5, "bonn_nord_a555": 4.6, "bonn_siegburg": 9.8, "gremberg": 20.0, "koln_sud": 19.5, "meckenheim": 16.0, "schule": 1.6};
/** Ziel „lat,lon“ genau km Luftlinie nördlich von HOME. */
const dest = (id) => { const k = Object.keys(AIR).find((x) => id.includes(x)); return `${(HOME.latitude + AIR[k] / 111.2).toFixed(5)},${HOME.longitude}`; };
export const NOW = new Date('2026-12-17T07:40:00+01:00');
const HOUR = 3600000;

// [entity_id, friendly_name, Minuten frei, km, Route]
export const ROUTES = [
  ['sensor.umgebung_waze_home_flugplatz_hangelar', 'Waze Home Flugplatz Hangelar', 12, 9.8, 'L16'],
  ['sensor.umgebung_waze_bh_beuel_home_bh_beuel', 'Waze Home Bh Beuel Home Bh Beuel', 6, 2.4, 'Königswinterer Str.'],
  ['sensor.umgebung_waze_home_bn_hbf_home_bn_hbf', 'Waze Home BN Hbf Home BN Hbf', 13, 6.1, 'Kennedybrücke'],
  ['sensor.umgebung_waze_home_bnlw', 'Waze Home BNLW', 9, 5.6, 'A565'],
  ['sensor.umgebung_waze_home_dreieck_bonn_nordost_a59_a565_home_dreieck_bonn_nordost_a59_a565', 'Waze Home Dreieck Bonn-Nordost (A59/A565) Home Dreieck Bonn-Nordost (A59/A565)', 5, 3.1, 'A59'],
  ['sensor.umgebung_waze_home_dreieck_koln_heumar_a3_a4_a59_home_dreieck_koln_heumar_a3_a4_a59', 'Waze Home Dreieck Köln-Heumar (A3/A4/A59) Home Dreieck Köln-Heumar (A3/A4/A59)', 18, 22.5, 'A59'],
  ['sensor.umgebung_waze_home_dreieck_sankt_augustin_west_a59_a560_home_dreieck_sankt_augustin_west_a59_a560', 'Waze Home Dreieck Sankt Augustin-West (A59/A560) Home Dreieck Sankt Augustin-West (A59/A560)', 7, 5.2, 'A59'],
  ['sensor.umgebung_waze_home_flughafen_koln_bonn_home_flughafen_koln_bonn', 'Waze Home Flughafen Köln/Bonn Home Flughafen Köln/Bonn,', 17, 17.9, 'A59'],
  ['sensor.umgebung_waze_home_h_hbf_home_h_hbf', 'Waze Home H Hbf Home H Hbf', 215, 287, 'A3; A1; A2'],
  ['sensor.umgebung_waze_home_hq_home_hq', 'Waze Home HQ Home HQ', 15, 8.7, 'A565'],
  ['sensor.umgebung_waze_home_kita_home_kita', 'Waze Home KiTa Home KiTa', 4, 1.3, 'Nonnenpfad'],
  ['sensor.umgebung_waze_home_koln_hbf', 'Waze Home Köln Hbf', 27, 29.4, 'A59'],
  ['sensor.umgebung_waze_home_kreuz_bonn_nord_a555_a565_home_kreuz_bonn_nord_a555_a565', 'Waze Home Kreuz Bonn-Nord (A555/A565) Home Kreuz Bonn-Nord (A555/A565)', 8, 6.4, 'A565'],
  ['sensor.umgebung_waze_home_kreuz_bonn_siegburg_a3_a560_home_kreuz_bonn_siegburg_a3_a560', 'Waze Home Kreuz Bonn/Siegburg (A3/A560) Home Kreuz Bonn/Siegburg (A3/A560)', 11, 13.2, 'A560'],
  ['sensor.umgebung_waze_home_kreuz_koln_gremberg_a4_a559_home_kreuz_koln_gremberg_a4_a559', 'Waze Home Kreuz Köln-Gremberg (A4/A559) Home Kreuz Köln-Gremberg (A4/A559)', 21, 25.8, 'A59'],
  ['sensor.umgebung_waze_home_kreuz_koln_sud_a4_a555_home_kreuz_koln_sud_a4_a555', 'Waze Home Kreuz Köln-Süd (A4/A555) Home Kreuz Köln-Süd (A4/A555)', 19, 24.1, 'A555'],
  ['sensor.umgebung_waze_home_kreuz_meckenheim_a61_a565_home_kreuz_meckenheim_a61_a565', 'Waze Home Kreuz Meckenheim (A61/A565) Home Kreuz Meckenheim (A61/A565)', 16, 19.7, 'A565'],
  ['sensor.umgebung_waze_home_schule_travel_time', 'Waze Home Schule Travel Time', 7, 3.0, 'Siegburger Str.'],
];

/** Berufsverkehr: werktags 7–9 und 16–18 Uhr langsamer. */
function load(d) {
  const wd = (d.getDay() + 6) % 7;
  const h = d.getHours() + d.getMinutes() / 60;
  const bump = (c, w, a) => a * Math.exp(-((h - c) ** 2) / (2 * w * w));
  if (wd >= 5) return 1 + bump(13, 2.5, 0.12);
  return 1 + bump(7.9, 0.8, 0.45) + bump(17, 1.2, 0.35) + bump(12.5, 1.5, 0.06) + (wd === 4 ? bump(14.5, 1.5, 0.2) : 0);
}
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

export function makeHass({ dark = false, empty = false, down = false } = {}) {
  const states = {};
  const entities = {};
  const hist = {};
  const stats = {};
  ROUTES.forEach(([id, name, free, km, route], i) => {
    entities[id] = { entity_id: id, platform: 'waze_travel_time' };
    const jam = id.includes('koln_hbf') || id.includes('gremberg') ? 1.25 : id.includes('bn_hbf') ? 1.12 : 1;
    const cur = Math.round(free * load(NOW) * jam * 10) / 10;
    states[id] = down
      ? { entity_id: id, state: 'unavailable', attributes: { friendly_name: name } }
      : { entity_id: id, state: String(cur), attributes: { friendly_name: name, unit_of_measurement: 'min', device_class: 'duration', duration: cur, distance: km, route, origin: `${HOME.latitude},${HOME.longitude}`, destination: dest(id) } };
    hist[id] = [];
    for (let t = NOW.getTime() - 24 * HOUR; t < NOW.getTime(); t += 5 * 60000) {
      const v = free * load(new Date(t)) * (1 + (rnd() - 0.5) * 0.08) * (t > NOW.getTime() - HOUR ? jam : 1);
      hist[id].push(hist[id].length ? { s: v.toFixed(1), lu: t / 1000 } : { s: v.toFixed(1), a: { distance: km, route, destination: dest(id) }, lu: t / 1000 });
    }
    stats[id] = [];
    if (!(empty && i === 0)) {
      for (let t = NOW.getTime() - 28 * 24 * HOUR; t < NOW.getTime() - HOUR; t += HOUR) {
        const d = new Date(t);
        d.setMinutes(0, 0, 0);
        const mid = new Date(d.getTime() + 30 * 60000);
        stats[id].push({ start: d.getTime(), end: d.getTime() + HOUR, mean: free * load(mid) * (1 + (rnd() - 0.5) * 0.1) });
      }
    }
  });
  return {
    states,
    entities,
    themes: { darkMode: dark },
    config: { ...HOME },
    callWS: async (msg) => (msg.type === 'history/history_during_period' ? hist : msg.type === 'recorder/statistics_during_period' ? stats : null),
  };
}
