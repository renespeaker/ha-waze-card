# Fahrzeitkarte fürs Wall Panel

Eine Seite für Home Assistant, gebaut für ein Wall Panel (1280 × 1024, quer): alle Strecken der Integration **Waze-Fahrzeit**, jeweils ab Home. Man sieht auf einen Blick, wie lange jede Fahrt gerade dauert, ob das mehr ist als üblich, und für die ausgewählte Strecke, **zu welcher Uhrzeit man wie lange braucht**.

![Vorschau mit Beispieldaten, hell](docs/vorschau.png)

![Vorschau mit Beispieldaten, dunkel](docs/vorschau-dunkel.png)

*Vorschau mit ausgedachten Beispieldaten (Orte und Strecken erfunden).*

Gleiches Aussehen wie die anderen Wall-Panel-Karten, hell und dunkel, siehe [docs/design-system.md](docs/design-system.md).

## Was die Karte zeigt

- **Kopf:** welche Strecken gerade langsamer sind als üblich, dazu Uhrzeit und Datum.
- **Liste links:** jede Strecke mit Fahrzeit jetzt, Verlauf der letzten 24 Stunden und dem Unterschied zur üblichen Zeit (grün wie üblich, gelb etwas länger, rot deutlich länger). Oben die Ziele, darunter die Autobahnkreuze und -dreiecke, jeweils das nächste oben, gemessen in **Luftlinie ab Home** (aus den GPS-Koordinaten von Home und Ziel; die Zeile zeigt diese km). Kennt die Karte die Koordinaten eines Ziels nicht, schätzt sie aus den Straßenkilometern. Oben rechts lässt sich auf A–Z umschalten, die Wahl bleibt auf dem Gerät gespeichert. Antippen wählt die Strecke.
- **Wenn Waze gerade nichts liefert** (Sensoren „nicht verfügbar“): Die Karte zeigt den letzten gemessenen Wert grau, oben steht „letzter Stand 13:45“.
- **Rechts, für die gewählte Strecke:**
  - Fahrzeit jetzt, übliche Zeit zu dieser Stunde, Ankunftszeit, Entfernung und Route. Antippen der großen Zahl öffnet den Verlauf von Home Assistant.
  - **Verlauf:** die letzten 18 Stunden gemessen, gestrichelt die übliche Zeit an diesem Wochentag, auch für die nächsten 6 Stunden.
  - **Wann wie lange:** Wochenraster Montag bis Sonntag × 0 bis 23 Uhr mit der mittleren Fahrzeit in Minuten. Grün = so schnell wie es geht, gelb = länger, rot = Stau-Zeit. Der Rahmen zeigt die aktuelle Stunde.
  - **Abfahrt in den nächsten Stunden:** übliche Fahrzeit für die nächsten 12 Stunden, die schnellste Stunde grün, die langsamste rot.

Die übliche Zeit kommt aus der Langzeit-Statistik von Home Assistant (Stundenmittel, Standard: letzte 28 Tage). Neue Sensoren haben noch keine: Nach einem Tag erscheint das erste Bild, nach einer Woche ist jeder Wochentag gefüllt. Bis dahin vergleicht die Karte mit dem Mittel der letzten 24 Stunden.

## Einbau über HACS

1. HACS → Menü oben rechts → **Benutzerdefinierte Repositories**.
2. `https://github.com/renespeaker/ha-waze-card` eintragen, Typ **Dashboard**.
3. „ha-waze-card“ herunterladen und den Browser neu laden.

Ohne HACS: `dist/ha-waze-card.js` nach `/config/www/` kopieren und unter Einstellungen → Dashboards → Ressourcen als `/local/ha-waze-card.js` (JavaScript-Modul) eintragen.

## Ansicht anlegen

Die Karte braucht eine Ansicht vom Typ **Panel (eine Karte)**:

```yaml
type: panel
title: Fahrzeit
path: fahrzeit
cards:
  - type: custom:ha-waze-card
    theme: auto
```

Das reicht: Die Karte findet alle Sensoren der Waze-Integration selbst und kürzt ihre Namen („Waze Home Bh Mitte Home Bh Mitte“ → „Bahnhof Mitte“, „H Hbf“ → „Hannover Hbf“; Kürzel großer Städte wie H, F, K oder M werden ausgeschrieben). Weitere Optionen ([Beispiel](examples/wandpanel.yaml)):

| Option | Bedeutung |
|---|---|
| `theme` | `light` (Standard), `dark` oder `auto` (folgt Home Assistant) |
| `title` | Überschrift, Standard „Fahrzeit“ |
| `entities` | Liste der Strecken in fester Reihenfolge, statt alle automatisch. Auch `{ entity: sensor.x, name: Büro, group: nodes }` |
| `names` | Namen ändern: `sensor.x: Hannover Hbf` |
| `exclude` | Strecken ausblenden (Liste von Entitäts-IDs) |
| `selected` | Strecke, die beim Öffnen ausgewählt ist, sonst die erste |
| `sort` | `distance` (Standard: nächstes Ziel oben), `name` (A–Z) oder `config` (Reihenfolge aus `entities`) |
| `coords` | Koordinaten, falls Waze-Ziele als Adresse eingetragen sind: `sensor.x: "51.02,10.01"`; `home:` überschreibt den Standort von Home |
| `days` | Wie viele Tage ins Wochenprofil eingehen, Standard 28 |

## Entwickeln

```sh
npm test            # Logik-Tests
npm run build       # dist/ha-waze-card.js aus src/ bauen
node test/preview.mjs   # Vorschaubilder in docs/ (braucht Playwright)
```
