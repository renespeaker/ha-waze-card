// Vorschau-Bilder mit Beispieldaten: node test/preview.mjs  → docs/vorschau*.png
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const card = readFileSync('dist/ha-waze-card.js', 'utf8');
const fixture = readFileSync('test/fixture.mjs', 'utf8').replace(/^export /gm, '');
const shots = [
  ['docs/vorschau.png', { dark: false }, null],
  ['docs/vorschau-dunkel.png', { dark: true }, 'sensor.umgebung_waze_home_koln_hbf'],
  ['/tmp/claude-0/ohne-waze.png', { down: true }, null],
];
const browser = await chromium.launch();
for (const [file, opts, sel] of shots) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1024 }, deviceScaleFactor: Number(process.env.DSF || 1), timezoneId: 'Europe/Berlin', locale: 'de-DE' });
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && console.log('Browser:', m.text()));
  await page.setContent(`<html><body style="margin:0"><div id="w" style="width:1280px;height:1024px"></div>
    <script>${card}</script><script>${fixture}
    const el = document.createElement('ha-waze-card');
    el.setConfig({ theme: 'auto', height: '1024px' ${sel ? `, selected: '${sel}'` : ''} });
    el._now = () => NOW;
    document.getElementById('w').appendChild(el);
    el.hass = makeHass(${JSON.stringify(opts)});
    </script></body></html>`);
  await page.waitForTimeout(800);
  await page.screenshot({ path: file });
  await ctx.close();
  console.log(file);
}
await browser.close();
