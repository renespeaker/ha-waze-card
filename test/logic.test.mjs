import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortRows, shortName, splitName, findRoutes, buildProfile, typicalAt, level, nextHours, fmtMin, deltaText, historyPoints, summary } from '../src/logic.js';
import { makeHass, NOW } from './fixture.mjs';

test('Namen kürzen', () => {
  assert.equal(shortName('Waze Home BN Hbf Home BN Hbf'), 'Bonn Hbf');
  assert.equal(shortName('Waze Home Bh Beuel Home Bh Beuel'), 'Bahnhof Beuel');
  assert.equal(shortName('Waze Home Schule Travel Time'), 'Schule');
  assert.equal(shortName('Waze Home BNLW'), 'BNLW');
  assert.equal(shortName('Waze Home H Hbf Home H Hbf'), 'Hannover Hbf');
  assert.equal(shortName('Home Flughafen Köln/Bonn,'), 'Flughafen Köln/Bonn');
  assert.equal(shortName('Waze Home Kreuz Bonn-Nord (A555/A565) Home Kreuz Bonn-Nord (A555/A565)'), 'Kreuz Bonn-Nord (A555/A565)');
  assert.equal(shortName('', 'sensor.umgebung_waze_home_kita'), 'kita');
});

test('Kreuze erkennen', () => {
  assert.deepEqual(splitName('Dreieck Köln-Heumar (A3/A4/A59)'), { title: 'Dreieck Köln-Heumar', roads: 'A3/A4/A59', node: true });
  assert.equal(splitName('Köln Hbf').node, false);
});

test('Strecken finden: Ziele zuerst, dann Kreuze', () => {
  const r = findRoutes(makeHass());
  assert.equal(r.length, 18);
  assert.equal(r.filter((x) => x.node).length, 8);
  assert.ok(r.findIndex((x) => x.node) === 10);
  const only = findRoutes(makeHass(), { entities: ['sensor.umgebung_waze_home_bnlw', { entity: 'sensor.umgebung_waze_home_kita_home_kita', name: 'Kita Sonnenschein' }] });
  assert.deepEqual(only.map((x) => x.name), ['BNLW', 'Kita Sonnenschein']);
});

test('Wochenprofil und übliche Zeit', () => {
  const p = buildProfile([
    { start: new Date('2026-12-10T07:00:00+01:00').getTime(), mean: 12 },
    { start: new Date('2026-12-03T07:00:00+01:00').getTime() / 1000, mean: 14 },
    { start: '2026-12-12T07:00:00+01:00', mean: 9 },
  ]);
  assert.equal(p.samples, 3);
  assert.equal(typicalAt(p, NOW), 13); // Donnerstag 7 Uhr
  assert.equal(typicalAt(p, new Date('2026-12-14T07:30:00+01:00')), (12 + 14 + 9) / 3); // Montag: Mittel der Stunde
  assert.equal(typicalAt(p, new Date('2026-12-14T09:30:00+01:00')), null);
});

test('Stufen und Texte', () => {
  assert.equal(level(10, 10), 'good');
  assert.equal(level(13, 10), 'warn');
  assert.equal(level(20, 10), 'bad');
  assert.equal(level(5, 3), 'warn');
  assert.equal(level(null, 10), 'none');
  assert.equal(fmtMin(85), '1 Std. 25 Min.');
  assert.equal(fmtMin(9.6), '10 Min.');
  assert.equal(deltaText(13, 10), '+3 Min.');
  assert.equal(deltaText(8, 10), '−2 Min.');
  assert.equal(deltaText(10.2, 10), 'wie üblich');
});

test('Verlauf lesen', () => {
  const p = historyPoints([{ s: '10.5', lu: 1765951200 }, { state: 'unavailable', last_updated: '2026-12-17T06:00:00Z' }, { s: '9', lu: 1765950000 }]);
  assert.equal(p.length, 2);
  assert.equal(p[0].v, 9);
});

test('nächste Stunden', () => {
  const hass = makeHass();
  return hass.callWS({ type: 'recorder/statistics_during_period' }).then((s) => {
    const p = buildProfile(s['sensor.umgebung_waze_home_bnlw']);
    const n = nextHours(p, NOW, 12);
    assert.equal(n.hours.length, 12);
    assert.equal(n.hours[0].hour, 7);
    assert.ok(n.worst.hour === 7 || n.worst.hour === 8);
  });
});

test('Zusammenfassung', () => {
  assert.equal(summary([{ name: 'A', cur: 10, typ: 10, level: 'good' }]).text, 'Alle Strecken frei');
  const s = summary([{ name: 'Köln Hbf', cur: 40, typ: 28, level: 'bad' }, { name: 'A', cur: 10, typ: 10, level: 'good' }]);
  assert.equal(s.tone, 'bad');
  assert.match(s.text, /Eine Strecke langsamer als üblich: Köln Hbf \+12 Min\./);
});

test('Sortieren: nächstes Ziel oben', async () => {
  const { sortRows } = await import('../src/logic.js');
  const rows = [
    { name: 'Köln Hbf', dist: 29.4 },
    { name: 'KiTa', dist: 1.3 },
    { name: 'Neu', dist: NaN, free: 3 },
    { name: 'Unbekannt', dist: NaN },
  ];
  assert.deepEqual(sortRows(rows).map((r) => r.name), ['KiTa', 'Neu', 'Köln Hbf', 'Unbekannt']);
  // Ohne Waze-km: Luftlinie, sonst geschätzt aus schnellster Fahrzeit mit dem Verhältnis der anderen
  const mixed = [
    { name: 'Köln Hbf', dist: 30, free: 25 },
    { name: 'Bonn Hbf', dist: 6, free: 12 },
    { name: 'Flughafen', dist: NaN, free: 16 },
    { name: 'KiTa', dist: NaN, air: 1 },
  ];
  assert.deepEqual(sortRows(mixed).map((r) => r.name), ['KiTa', 'Bonn Hbf', 'Flughafen', 'Köln Hbf']);
  assert.deepEqual(sortRows(rows, 'name').map((r) => r.name), ['KiTa', 'Köln Hbf', 'Neu', 'Unbekannt']);
});

test('Waze liefert nichts', () => {
  const s = summary([{ name: 'A', cur: 9, typ: 9, level: 'good', staleAt: new Date('2026-12-17T13:45:00+01:00') }]);
  assert.equal(s.text, 'Waze liefert gerade keine Fahrzeiten · letzter Stand 13:45');
});

test('Luftlinie und Attribute aus dem Verlauf', async () => {
  const { airKm, lastAttrs } = await import('../src/logic.js');
  const home = { latitude: 50.75, longitude: 7.12 };
  const km = airKm(home, '50.9430,6.9589'); // Köln Hbf
  assert.ok(km > 23 && km < 26, String(km));
  assert.equal(airKm(home, 'Köln Hbf'), null);
  assert.deepEqual(lastAttrs([{ s: '9', a: { distance: 5.6, destination: '50.7,7.1' }, lu: 1 }, { s: '10', lu: 2 }]), { distance: 5.6, destination: '50.7,7.1' });
});

test('Sortieren nach Luftlinie ab Home, wie René es erwartet', () => {
  const rows = [
    { name: 'KiTa', dist: 1.3, air: 2.4 },
    { name: 'HQ', dist: 8.7, air: 3.0 },
    { name: 'BNLW', dist: 5.6, air: 2.1 },
    { name: 'Schule', dist: 3.0, air: 1.6 },
    { name: 'Bahnhof Beuel', dist: 2.4, air: 1.2 },
  ];
  assert.deepEqual(sortRows(rows).map((r) => r.name), ['Bahnhof Beuel', 'Schule', 'BNLW', 'KiTa', 'HQ']);
});
