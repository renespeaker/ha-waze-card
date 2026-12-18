// Beispieldaten: ausgedachte Strecken rund um einen ausgedachten Standort (Namen, Orte und Zeiten erfunden).
const HOME = { latitude: 51.0, longitude: 10.0 };
/** Ziel „lat,lon“ genau km Luftlinie nördlich von HOME. */
const dest = (air) => `${(HOME.latitude + air / 111.2).toFixed(5)},${HOME.longitude}`;
export const NOW = new Date('2026-12-17T07:40:00+01:00');
const HOUR = 3600000;

// [entity_id, friendly_name, Minuten frei, km, Route, Luftlinie km]
export const ROUTES = [
  ['sensor.waze_home_flugplatz', 'Waze Home Flugplatz', 12, 9.8, 'L3080', 6.5],
  ['sensor.waze_home_bh_mitte_home_bh_mitte', 'Waze Home Bh Mitte Home Bh Mitte', 6, 2.4, 'Bahnhofstr.', 1.2],
  ['sensor.waze_home_innenstadt', 'Waze Home Innenstadt', 13, 6.1, 'Hauptstr.', 3.4],
  ['sensor.waze_home_buero', 'Waze Home Büro', 9, 5.6, 'B27', 2.1],
  ['sensor.waze_home_dreieck_nordost_a7_a44_home_dreieck_nordost_a7_a44', 'Waze Home Dreieck Nordost (A7/A44) Home Dreieck Nordost (A7/A44)', 5, 3.1, 'B27', 2.6],
  ['sensor.waze_home_kreuz_ost_a4_a7_home_kreuz_ost_a4_a7', 'Waze Home Kreuz Ost (A4/A7) Home Kreuz Ost (A4/A7)', 18, 22.5, 'A7', 17.0],
  ['sensor.waze_home_dreieck_west_a7_a49_home_dreieck_west_a7_a49', 'Waze Home Dreieck West (A7/A49) Home Dreieck West (A7/A49)', 7, 5.2, 'A7', 4.4],
  ['sensor.waze_home_flughafen_home_flughafen', 'Waze Home Flughafen Home Flughafen,', 17, 17.9, 'A7', 13.5],
  ['sensor.waze_home_h_hbf_home_h_hbf', 'Waze Home H Hbf Home H Hbf', 215, 287, 'A7; A2', 240],
  ['sensor.waze_home_baumarkt_home_baumarkt', 'Waze Home Baumarkt Home Baumarkt', 15, 8.7, 'B27', 3.0],
  ['sensor.waze_home_sportverein_home_sportverein', 'Waze Home Sportverein Home Sportverein', 4, 1.3, 'Ringstr.', 1.0],
  ['sensor.waze_home_f_hbf', 'Waze Home F Hbf', 27, 29.4, 'A5', 24.5],
  ['sensor.waze_home_kreuz_nord_a7_a38_home_kreuz_nord_a7_a38', 'Waze Home Kreuz Nord (A7/A38) Home Kreuz Nord (A7/A38)', 8, 6.4, 'A7', 4.6],
  ['sensor.waze_home_kreuz_mitte_a4_a5_home_kreuz_mitte_a4_a5', 'Waze Home Kreuz Mitte (A4/A5) Home Kreuz Mitte (A4/A5)', 11, 13.2, 'A4', 9.8],
  ['sensor.waze_home_kreuz_sued_a5_a7_home_kreuz_sued_a5_a7', 'Waze Home Kreuz Süd (A5/A7) Home Kreuz Süd (A5/A7)', 21, 25.8, 'A7', 20.0],
  ['sensor.waze_home_kreuz_suedwest_a5_a45_home_kreuz_suedwest_a5_a45', 'Waze Home Kreuz Südwest (A5/A45) Home Kreuz Südwest (A5/A45)', 19, 24.1, 'A5', 19.5],
  ['sensor.waze_home_dreieck_nordwest_a44_a49_home_dreieck_nordwest_a44_a49', 'Waze Home Dreieck Nordwest (A44/A49) Home Dreieck Nordwest (A44/A49)', 16, 19.7, 'A49', 16.0],
  ['sensor.waze_home_klinikum_travel_time', 'Waze Home Klinikum Travel Time', 7, 3.0, 'Lindenallee', 1.6],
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
  ROUTES.forEach(([id, name, free, km, route, air], i) => {
    entities[id] = { entity_id: id, platform: 'waze_travel_time' };
    const jam = id.includes('f_hbf') || id.includes('kreuz_sued_') ? 1.25 : id.includes('innenstadt') ? 1.12 : 1;
    const cur = Math.round(free * load(NOW) * jam * 10) / 10;
    states[id] = down
      ? { entity_id: id, state: 'unavailable', attributes: { friendly_name: name } }
      : { entity_id: id, state: String(cur), attributes: { friendly_name: name, unit_of_measurement: 'min', device_class: 'duration', duration: cur, distance: km, route, origin: `${HOME.latitude},${HOME.longitude}`, destination: dest(air) } };
    hist[id] = [];
    for (let t = NOW.getTime() - 24 * HOUR; t < NOW.getTime(); t += 5 * 60000) {
      const v = free * load(new Date(t)) * (1 + (rnd() - 0.5) * 0.08) * (t > NOW.getTime() - HOUR ? jam : 1);
      hist[id].push(hist[id].length ? { s: v.toFixed(1), lu: t / 1000 } : { s: v.toFixed(1), a: { distance: km, route, destination: dest(air) }, lu: t / 1000 });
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
