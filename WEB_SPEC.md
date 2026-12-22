# WEB_SPEC.md — Technische Referenz der Website-Variante

Website-Variante des QGIS-Plugins "Lkw-NetzplanerNRW", nutzbar im Browser
ohne QGIS-Installation. Diese Datei ist die technische Referenz (Architektur,
API, GUI-Struktur, Design-Entscheidungen) — für die zugrunde liegende
Methodik (RIN08-SAQ-Formeln, Verflechtungsmatrix-Regeln, Custom-Model-Aufbau)
siehe [SPEC.md](SPEC.md), die für das QGIS-Plugin geschrieben wurde, aber
identisch für `core/` gilt. Für den Nutzer-Workflow siehe
[WEB_ANLEITUNG.md](WEB_ANLEITUNG.md).

## Architektur

```
web/frontend/   reines HTML/JS + MapLibre GL JS, kein Build-Tooling,
                 vom Backend mit ausgeliefert (StaticFiles)
web/backend/    FastAPI (web/backend/main.py)
core/           dieselbe Methodik-Basis wie das QGIS-Plugin (relations.py,
                 graphhopper_routing.py, netzbildung_batch.py, calcsaq.py)
```

Zwei unterschiedliche Aufrufwege in `core/`, je nach Bedarf:
- **Subprozess** (`/api/netzbildung`): ruft `core/netzbildung_batch.py` per
  `subprocess.run()` auf, analog zum Plugin-Muster in
  `_start_process()`/`lkw_netzplanung_dialog.py` — inkl. dem dort bekannten
  Gotcha, `PYTHONHOME`/`PYTHONPATH` aus der Subprozess-Umgebung zu entfernen,
  falls das Backend selbst aus einer QGIS/OSGeo4W-Shell heraus gestartet wird.
- **Direkter Import** (`/api/verflechtungsmatrix`): ruft
  `core/relations.py::build_verflechtungsmatrix()` direkt auf, ohne
  Subprozess-Overhead — funktioniert nur, weil `relations.py` bewusst frei
  von geopandas/pandas ist (siehe dortiger Docstring).

## Starten (Entwicklung)

```
uvicorn main:app --reload --app-dir web/backend
```

Frontend wird vom Backend mitgeliefert — `http://localhost:8000` im Browser.

### Umgebungsvariablen

| Variable | Default | Zweck |
|---|---|---|
| `LKW_GH_URL` | `http://localhost:8988` | GraphHopper-Server-URL |
| `LKW_GH_PROFILE` | `truck_40t` | GraphHopper-Profil, das die Wirkungsanalyse im Fenster „Vorrangrouten“ (`/api/vorrangnetz/wirkung`) verwendet |
| `LKW_WAY_ATTRIBUTE_CSV` | `way_attribute.csv` direkt in diesem Repo-Root | Attributtabelle je OSM-Way für die Ableitung der Vorrangrouten (experimentell), erzeugt von `netz_bauen/way_attribute.py` im Projekt `hgv-routing-testing-ground` (Spalten: osm_id, highway, name, ref, len_m, angebaut_sensibel, restriktionsfrei, restriktion, anbaufrei, geom_25832 als WKB-Hex). Ohne die Datei liefern die `/api/vorrangnetz/*`-Endpunkte `503`; alles andere läuft unverändert. Per `.gitignore` ausgeschlossen (≈ 200 MB). |
| `LKW_OSM_NETWORK_CSV` | `osm_network.csv` direkt in diesem Repo-Root | Postgres-Export (osm_id, geom_25832 als EWKB-Hex, Umfeldnutzungs-Attribute); ohne diese Datei laufen Netzbildung, Verflechtungsmatrix-Vorschau und die verbindungsbezogene Auswertung trotzdem — OSM-Netz-Anzeige, Segmentierung und netzbezogene Auswertung liefern dann `503`. Der Default-Pfad ist relativ zu `web/backend/main.py` berechnet (drei Verzeichnisse nach oben) und muss bei jeder Änderung an der Verzeichnistiefe von `main.py` neu geprüft werden. Die Datei selbst ist per `.gitignore` von Commits ausgeschlossen (210MB, personenbezogene Rohdaten) — nach einem frischen Checkout muss sie manuell hierher kopiert werden. |

### Bekannte Eigenheit der lokalen Preview-Umgebung

Ohne die `_keine_asset_caches_waehrend_entwicklung`-Middleware in `main.py`
(setzt `Cache-Control: no-store` auf alles außer `/api/*`) liefern manche
Browser `index.html`/`app.js` beharrlich aus dem Disk-Cache, auch nach
Reload. Beim Testen über die Browser-Automatisierung in einer Claude-Code-
Sitzung reicht selbst das teils nicht zuverlässig — Cache-Busting-Query
(`?cb=...`) auf die Navigation UND ein frisches `fetch('/app.js?v=' +
Date.now(), {cache:'no-store'})` + `eval()` sind nötig, um wirklich den
aktuellen Stand zu testen. Bei mehrfacher Skript-Injektion in denselben Tab
addieren sich Event-Listener (jede Injektion registriert ihre eigenen) —
Symptome wie "Klick tut scheinbar nichts" oder "Wert verdoppelt sich" sind
fast immer dieser Test-Artefakt, kein echter Bug. Für zuverlässige Tests:
neuen Tab öffnen, einmal cache-bustend navigieren, einmal `app.js` frisch
injizieren, dann testen.

## GUI-Struktur

Eine Seite (`index.html`/`app.js`), drei per Nav-Leiste umschaltbare
Ansichten (`#bedienung-ansicht`/`#auswertung-ansicht`/`#export-ansicht`,
gesteuert über `updateAnsicht()` in `app.js`) — kein serverseitiges Routing,
kein Neuladen.

### Hauptseite (`#bedienung-ansicht`)
- Vier Schritte als exklusives Akkordeon (`<details name="schritt">`): 1 Quellen und Ziele erfassen, 2 Berechnen,
  3 Netz anpassen (optional), 4 Auswertung. Die Kopfzeile zeigt Anzahlen; `oeffneSchritt(n)` öffnet
  Schritt 4 nach einem Ergebnis und Schritt 3 nach einem Klick auf eine Kante. `#status` klebt am unteren Rand
- „Beispieldatensatz laden“ holt `beispieldaten/wuppertal.gpkg` (versioniert, Ausnahme in `.gitignore`) und
  importiert es über `/api/import/punkte`; vorhandene Namen werden übersprungen
- Kartenebenen (OSM-Netz, SEVAS, ALKIS, VG250) als Kasten `#ebenen` oben rechts auf der Karte
- Jedes Ergebnisnetz behält eine eigene Farbe (`freieNetzFarbe()`), in Karte, Listen und Diagrammen gleich
- Legende `#netz-legende` unten rechts: Linienstärke = VFS; Farbe nach VFS (ein sichtbares Netz,
  `VFS_FARBEN`) oder je Netz (mehrere), umschaltbar (`farbModus()`)
- Erfassungsmodus (Innergemeindliche Zentralität / Anbindungspunkt) per
  Kartenklick, Popup-Formular für Name + Kategorie
  (Hierarchiestufe A–D bzw. Straßenklasse). Marker lassen sich per
  Drag-and-Drop verschieben; die Listen darunter sind je in einem
  aufklappbaren `<details>` untergebracht (Default: aufgeklappt)
- OSM-Netz-Anzeige (Way-IDs im sichtbaren Ausschnitt, ab Zoom 13, Klick auf
  Kante übernimmt die ID in die Netzanpassung); eigene Legende unten links
  (oberhalb der ALKIS-Legende) mit drei unabhängigen Haken „Gesamtes Netz"
  (grau, per Default aktiv), „Sensibel" und „Unsensibel"
  (`angebaut_sensibel`) — echte Toggle-Logik wie bei der ALKIS-Legende,
  kein angehakter Haken zeigt konsequent nichts an (siehe
  Design-Entscheidungen unten)
- Amtliche Referenzlayer (WFS): SEVAS Lkw-Restriktionen (nur NRW, rot,
  Hover zeigt VZ-Typ/Wert/Bezeichnung), ALKIS tatsächliche Nutzung (nur
  NRW, eingefärbt nach Nutzungsart, mit aufklappbarer Legende unten links)
  und Gemeindegrenzen VG250 (bundesweit, gestrichelte Linie mit
  Gemeindename), je viewport-begrenzt nachgeladen (siehe
  Design-Entscheidungen unten)
- Netzanpassung (optional): OSM-Way-IDs sperren / Geschwindigkeit begrenzen /
  Priorität ändern
- Verflechtungsmatrix-Vorschau: Luftlinien vor der Umlegung, farblich nach
  Verkehrsart (siehe unten)
- Berechnung (Nullfall/Planfall) → Ergebnisnetze-Liste
- Netzsegmentierung: genau EIN ausgewähltes Ergebnisnetz in einzelne
  OSM-Kanten aufgelöst

### Auswertung (`#auswertung-ansicht`)
- Je ausgewähltem Ergebnisnetz eine Spalte: die Website setzt `properties.auswertung_netz` auf den Netznamen.
  Ohne dieses Feld gruppiert `/api/auswertung/*` wie bisher nach Netzzustand
- Momentaufnahme; weicht die Auswahl von der ausgewerteten ab, erscheint ein Hinweis mit den zugrunde
  liegenden Netzen und „Neu auswerten“ (keine automatische Neuberechnung)
- Eigene Netzzustand-Auswahl (`auswertungAuswahl`, ein `Set` von
  Ergebnis-IDs) — unabhängig von den Kartenhäkchen der Ergebnisnetze-Liste
- Verbindungsbezogen (SAQ-Verteilung) und Netzbezogen (Netz-Kennzahlen),
  je mit Tabelle/Diagramm-Umschaltung und Absolut/Relativ-Umschaltung

### Verflechtungen anpassen (`verflechtungen.js`)
- Klick auf eine Vorschaulinie: Hochstufen, Herabstufen, Löschen, Wiederherstellen je Verbindung
- `verflechtungsanpassungen`: `{Schlüssel: VFS}`, `""` = gelöscht; Schlüssel = Verkehrsart und beide
  Endkoordinaten (`relations.verbindungs_schluessel`), unabhängig von Punktnummern
- Geht an `/api/netzbildung`, `/api/relationen_anzahl` und `/api/verflechtungsmatrix`; die Vorschau liefert
  `vfs`, `vfs_regel`, `schluessel` und behält gelöschte Verbindungen (`vfs` = `""`)

### Verflechtungsregeln (`#regeln-dialog`, `regeln.js`)
- Modaler Dialog aus Schritt 2; Standard über `GET /api/config` → `verflechtungsregeln_standard`
- `verflechtungsregeln` (Aufbau siehe `core/relations.py`) ist optionales Feld von `POST /api/netzbildung`,
  `/api/relationen_anzahl` und `/api/verflechtungsmatrix`; `null` = Standard, ungültige Werte → `400`
- Im Projekt gespeichert; Ergebnisnetze mit eigenen Regeln tragen den Namenszusatz „eigene Regeln“

### Relationen je Strecke (`relationen.js`)
- Klick auf eine Ergebnislinie (Fangbereich 7 px; OSM-Netz- und Segmentierungsklicks haben Vorrang): nächstes
  Routensegment suchen, alle sichtbaren Routen innerhalb 2 m um dessen Mitte listen. Rein im Browser
- Gewählte Verbindung: Layer `relation-hervorhebung`; Schließen des Popups entfernt sie

### Restriktions-Popups (`verkehrszeichen.js`, beide Seiten)
- `/api/sevas_wfs` liefert `typ`, `wert`, `name`, `osm_id`, `zusatz` (gesetzte `vz_*`-Flags als „1020-30,…“)
- Vorrangrouten: Zeichen je OSM-Way-ID aus SEVAS (Abfrage ±0,001° um den Zeiger, zwischengespeichert), sonst
  die Kategorie aus der Way-Tabelle ohne Zeichennummer

### Import & Export (`#export-ansicht`)
- Projekt (`projekt.js`): JSON mit `format: "lkw-netzplaner-projekt"`, `version: 1` (Punkte, Netzanpassungen,
  Einstellungen, Ergebnisnetze, Auswertungsauswahl, Zähler). Zwischenspeicher in IndexedDB `lkw-netzplaner`
  (Vergleich alle 2 s), Wiederherstellung beim Laden der Karte. Laden und „Neues Projekt“ ersetzen den
  Zwischenstand und laden die Seite neu
- Nach dem Punkte-Import zoomt die Karte auf die importierten Punkte (`zoomeAufPunkte`)
- Innergemeindliche Zentralitäten & Anbindungspunkte als GeoPackage
  exportieren/importieren
- Ergebnisnetze als GeoPackage exportieren
- Auswertungen (Verbindungsbezogen/Netzbezogen) als CSV exportieren

## API-Referenz

Alle POST-Endpunkte erwarten/liefern JSON, außer wo vermerkt.

| Endpunkt | Zweck |
|---|---|
| `GET /api/config` | Erlaubte Werte (Hierarchiestufen, Straßenklassen, SAQ-Optionen, Netzanpassungs-Aktionen) |
| `GET /api/osm_netz` | OSM-Kanten im Kartenausschnitt (Bounding Box als Query-Parameter), gedeckelt auf `OSM_NETWORK_MAX_FEATURES=5000`; Feature-Property `angebaut_sensibel` als echtes JSON-Boolean normalisiert (serverseitig via `_ist_wahr()`, statt die Roh-String-Schreibweise durchzureichen) |
| `GET /api/sevas_wfs` | SEVAS-Lkw-Restriktionssegmente im Kartenausschnitt, Proxy gegen den amtlichen WFS (sevas.nrw.de), gedeckelt auf `SEVAS_MAX_FEATURES=3000` |
| `GET /api/alkis_wfs` | ALKIS-Nutzungsflächen (6 sensible Nutzungsarten, siehe `ALKIS_NUTZARTEN`) im Kartenausschnitt, Proxy gegen den amtlichen WFS (wfs.nrw.de), gedeckelt auf `ALKIS_MAX_FEATURES=3000` |
| `GET /api/vg250_gem_wfs` | Gemeindegrenzen (VG250, bundesweit) im Kartenausschnitt, Proxy gegen den WFS des BKG (geodatenzentrum.de), gedeckelt auf `VG250_GEM_MAX_FEATURES=2000` |
| `GET /api/geocode` | Adress-/Straßensuche (Query-Parameter `q`), Proxy gegen den öffentlichen Nominatim-Dienst (OSM Foundation), NRW-Bias über `viewbox`, gedeckelt auf `NOMINATIM_MAX_RESULTS=5`, serverseitig auf max. 1 Anfrage/Sekunde gedrosselt (siehe Design-Entscheidungen) |
| `POST /api/netzbildung` | Nullfall-/Planfall-Berechnung über die volle Verflechtungsmatrix (Subprozess, siehe oben). Antwort ist ein NDJSON-Stream (`application/x-ndjson`, eine Zeile pro Event) statt eines einzelnen JSON-Objekts: `{"type":"progress","current":..,"total":..}` während der Berechnung, zum Schluss genau `{"type":"result","geojson":{...}}` oder bei einem Subprozess-Fehler `{"type":"error","detail":"..."}` (siehe Design-Entscheidungen) |
| `POST /api/relationen_anzahl` | Anzahl der Relationen für die Aufwandsanzeige (gleiches Schema wie die Vorschau, kein GraphHopper nötig) |
| `POST /api/verflechtungsmatrix` | Luftlinien-Vorschau der Relationen vor der Umlegung (Direktimport, kein GraphHopper nötig) |
| `POST /api/vorrangnetz/kandidaten` | Experimentell. Nimmt kompakte Ergebnisnetz-Features (`vfs`, `osm_way_ids`) und liefert je Way Geometrie und Kriterienwerte (`restriktionsfrei`, `unsensibel`, `anbaufrei`, `hvs`, `vfs`) aus `way_attribute.csv` |
| `GET /api/vorrangnetz/restriktionen` | Experimentell. Ways mit Restriktion für den Bemessungs-Lkw im Kartenausschnitt (`min_lon`, `min_lat`, `max_lon`, `max_lat`), gedeckelt auf `VORRANG_RESTRIKTIONEN_MAX_FEATURES=5000`; Anzeige im Fenster „Vorrangrouten“ ab Zoom 11 |
| `GET /api/vorrangnetz/osm_netz` | Experimentell. Alle restriktionsfreien OSM-Ways im Kartenausschnitt (gleiche Parameter wie `restriktionen`), Parameter `nur_hvs` begrenzt auf Hauptverkehrsstraßen; gedeckelt auf `VORRANG_OSM_NETZ_MAX_FEATURES=8000` (`..._HVS_MAX_FEATURES=15000`); im Fenster „Vorrangrouten“ ab Zoom 11, unter Zoom 13 nur Hauptverkehrsstraßen, damit sich auch Ways außerhalb des Ergebnisnetzes aufnehmen lassen. Mit `mit_restriktionen=true` auch Ways mit Restriktion (hellgraues Hintergrundnetz im Schritt „2 Wirkung“) |
| `POST /api/vorrangnetz/wirkung` | Experimentell. Body `{relationen:[{von:[lon,lat], bis:[lon,lat]}], vorrang_way_ids:[…], einfluss:0..1}`. Legt die Relationen über GraphHopper zweimal auf das OSM-Netz um (Nullfall und mit Vorrangnetz) und liefert als NDJSON-Stream `progress`-Zeilen, am Ende `result` mit `kennzahlen` (Fahrleistung, Fahrzeit, Anteil Vorrangnetz, geänderte Routen …), `verlagerung` (Fahrleistung in Vorrangnetz, übrigem und sensiblem Netz je `[Nullfall, mit Vorrang]`, Straßenlänge mit mehr/weniger Relationen; über alle befahrenen Ways, nicht nur das Ergebnisnetz) und `geojson` (je befahrenem Way `n0`, `n1`, `diff`, `vorrang`). Die Nullfall-Umlegung wird je Relationsliste zwischengespeichert (`WIRKUNG_NULLFALL_CACHE_MAX`) |
| `POST /api/vorrangnetz/export_gpkg` | Experimentell. Schreibt alle Kandidaten als GeoPackage (Layer `vorrangnetz` mit Feld `vorrang`/`manuell`, Layer `parameter` mit Quelle, Kriterien, Verknüpfung) |
| `POST /api/segmentierung` | Zerlegt die übergebenen Ergebnisnetz-Features in einzelne OSM-Kanten mit VFS-/Verkehrsart-/Umfeldnutzungs-Attributen |
| `POST /api/auswertung/verbindungsbezogen` | SAQ-Verteilung je Netz (braucht kein `osm_network.csv`) |
| `POST /api/auswertung/netzbezogen` | Netz-Kennzahlen je Netz (Länge, Nutzart je ALKIS-Kategorie ohne Friedhof, Einwohner, Unfälle, Luftmessstellen) |
| `POST /api/export/gpkg` | Ergebnisnetze als GeoPackage (ein Layer `ergebnisnetze`); optionaler freier Dateiname (`dateiname`, serverseitig saniert, siehe Design-Entscheidungen) |
| `POST /api/export/punkte` | Zentralitäten/Anbindungspunkte als GeoPackage (Layer `zentralitaeten`/`anbindungspunkte`); optionaler freier Dateiname (`dateiname`, wie oben) |
| `POST /api/import/punkte` (multipart) | Liest eine solche GeoPackage-Datei zurück |

`/api/segmentierung` und `/api/auswertung/*` teilen sich das Request-Schema
`{"features": [...]}` (rohe GeoJSON-Features aus dem Ergebnisnetz-Response
von `/api/netzbildung`). `/api/export/gpkg` nutzt ein eigenes Schema mit
demselben `features`-Feld plus optionalem `dateiname` (bewusst kein
gemeinsames Modell mit den anderen dreien mehr, um diesen export-eigenen
Parameter nicht in unbeteiligte Endpunkte zu tragen).

## Design-Entscheidungen (nicht aus dem Code allein ersichtlich)

- **Vorrangrouten (experimentell, eigene Seite `vorrangnetz.html`/`vorrangnetz.js`)**:
  Der grüne Knopf „Vorrangrouten ableiten“ unter jedem Ergebnisnetz übergibt ein Ergebnisnetz per
  `localStorage` (Schlüssel `lkw_vorrang_uebergabe`, je Way nur die höchste
  VFS, keine Geometrien) und öffnet die Seite in einem eigenen Fenster. Die
  Grundbedingung ist immer **restriktionsfrei**: Ways mit Restriktion gehören nie
  zu den Vorrangrouten und lassen sich auch von Hand nicht aufnehmen. Die
  wählbaren Kriterien (Unsensibel, Anbaufrei, Hauptverkehrsstraße, je ein Haken für VFS I, II, III; mehrere VFS-Haken gelten untereinander als ODER, da ein Way genau eine VFS hat)
  werden im Frontend mit **UND** verknüpft (mehr Haken = kleineres Netz; ohne
  Haken sind alle restriktionsfreien Ways des Ergebnisnetzes markiert).
  Manuelle Korrekturen je Way (Klick) werden nur gespeichert, wenn sie vom
  Kriterienergebnis abweichen. Die Linienstärke folgt der VFS
  (`VFS_BREITE` in `vorrangnetz.js`, identisch zu `VFS_LINE_WIDTH_PX` in
  `app.js`). Die Restriktionen (rot, wie `SEVAS_FARBE` in `app.js`; „manuell entfernt“ ist daher orange) kommen aus einem beim
  Start gebauten GeoDataFrame nur der Ways mit Restriktion.
  **Aufbau des Fensters** wie auf der Hauptseite: drei Schritte als Akkordeon (1 Vorrangrouten, 2 Wirkung,
3 Export), Kartenebenen und Legende als Kästen auf der Karte; der offene Schritt bestimmt die Kartendarstellung.

**Wirkung auf die Navigation (Schritt „2 Wirkung“, `vorrangnetz_wirkung.js`)**:
  Die Eingangsmatrix kommt aus dem Ergebnisnetz (Start und Ziel je Route,
  `relationen` in der `localStorage`-Übergabe). Der Regler „Einfluss“ (0 bis 1)
  setzt die GraphHopper-**Priority der Kanten außerhalb der Vorrangrouten** auf
  `max(0,05; 1 − Einfluss)`; Vorrang-Ways behalten Priority 1. GraphHopper
  teilt die Fahrzeit der Kante durch die Priority (`weight = Distanz /
  (Geschwindigkeit · Priority) + Distanz · distance_influence`), 0,25 heißt also
  vierfachen Widerstand. Die Mindest-Priority 0,05 verhindert, dass Start und
  Ziel abseits der Vorrangrouten unerreichbar werden (Priority 0 sperrt die
  Kante). Einfluss 0 entspricht dem Nullfall. Das Custom Model enthält die
  Vorrang-Ways als `osm_way_id`-Bedingungen (`if`/`else_if`-Blöcke zu je 150
  Termen, dann `else` mit der Priority). Grenzen von GraphHopper: ein Custom
  Model darf höchstens 100 000 Zeichen lang sein, lange `||`-Ketten führen in
  Janino zu `StackOverflowError`. Deshalb werden aufeinanderfolgende Way-IDs
  (Rang im Gesamtnetz) ab drei Stück zu Bereichen zusammengefasst; passt die
  Liste trotzdem nicht in `WIRKUNG_MODELL_MAX_ZEICHEN`, berücksichtigt jede
  Relation nur die Vorrang-Ways nahe ihrer Luftlinie (`relationen_gekuerzte_liste`
  in den Kennzahlen, Hinweis im Fenster). Kantenfarbe: Differenz der Relationen
  je Way in vier Klassen je Seite (Zunahme rot, Abnahme blau, unverändert grau,
  Klassenbreite `ceil(max|Differenz| / 4)`), die Vorrangrouten sind grün
  unterlegt. **Standardwert 0,25**
  (Priority 0,75, Widerstand +33 %), vom Nutzer festgelegt, keine Ableitung aus
  Anbieterangaben. Zum Vergleich: PTV xServer hinterlegt für „Preferred Routes“
  −75 % Segmentkosten (entspricht etwa Einfluss 0,75); HERE nennt keine
  Gewichte. Im Fenster kommt das Wort „Priority“ nicht vor; dort steht, um
  wie viel Prozent der Widerstand steigt. Weil die
  tatsächliche Berücksichtigung vom Navigationsanbieter abhängt (Dissertation,
  Kap. zu Positivnetzen), steht im Fenster ein Hinweis; Verlagerungswirkungen
  sollen begleitend evaluiert werden. Das Backend nutzt `127.0.0.1` statt
  `localhost` und eine gemeinsame Session (unter Windows kostet jeder neue
  Verbindungsaufbau zu `localhost` ca. 2 s).
  Segment = einzelner OSM-Way. Auch Ways außerhalb des Ergebnisnetzes lassen
  sich aufnehmen (Quelle `osm_netz`, Frontend-Map `extras`); der Export
  kennzeichnet sie mit `im_ergebnisnetz = 0` und `manuell = hinzugefuegt`.
  Alle Ways liegen als GeoDataFrame (`_way_gdf`, EPSG:4326, Raumindex) im
  Speicher; Startzeit des Backends mit `way_attribute.csv` rund 10 s. Hauptverkehrsstraße = OSM-`highway`
  motorway bis tertiary (inkl. `_link`). Restriktionsfrei und Anbaufrei
  stammen aus `way_attribute.csv`: Restriktionen für den Bemessungs-Lkw
  (hgv/motor_vehicle/vehicle/access = no/private → verbot, destination/
  delivery/customers → anlieger, Richtungssperre, Grenzwerte unter 40 t /
  2,55 m / 4,0 m / 18,75 m → begrenzung); anbaufrei = kein ALKIS-Gebäude
  (Nutzung „Gebäude“, nicht unterirdisch) im Umkreis von 15 m. Die Tabelle
  gilt für den Netzstand, aus dem sie erzeugt wurde.

- **Momentaufnahme-Pattern**: Segmentierung und Auswertung berechnen sich
  ausschließlich per Knopfdruck aus dem *zu diesem Zeitpunkt* ausgewählten
  Stand — spätere Änderungen an Häkchen/Auswahl lösen KEINE automatische
  Neuberechnung aus. Bewusst so entschieden, nachdem eine frühere reaktive
  Kopplung zu verwirrendem Verhalten führte (Segmentierung verschwand beim
  Abwählen des letzten Ergebnisnetzes, obwohl der Nutzer die Segmentierung
  unabhängig ein-/ausblenden wollte).
- **Netzzustand-Aufteilung bei Planfall**: `netzbildung_batch.py` liefert bei
  `mode=planfall` je Relation ZWEI Zeilen (Nullfall + Planfall) in einer
  Antwort. Das Frontend teilt diese beim Empfang nach
  `vorgabe_saq_iterationsschritt` auf und legt zwei getrennte Ergebnisnetz-
  Einträge an (`addErgebnis()` je Gruppe) — sonst würde die mitgelieferte
  Nullfall-Route unsichtbar in der Planfall-Farbe mitlaufen.
- **Gemeinsame Lauf-Nummer statt getrennter `#N`-Zählung**: jeder
  Berechnen-Klick erhöht `ergebnisLaufCounter` genau einmal
  (`app.js`); alle daraus entstehenden Ergebnisnetz-Einträge (bei Planfall
  also Nullfall UND Planfall) bekommen dieselbe `(Lauf N)`-Kennzeichnung
  im Label, damit ihre Zusammengehörigkeit sichtbar bleibt. Ersetzt eine
  frühere, pro Netzzustand unabhängige `#2`/`#3`-Zählung
  (`existingCount` in `addErgebnis()`), die bei gemischten Nullfall-/
  Planfall-Läufen auseinanderlaufen konnte — z. B. konnte "Nullfall #3"
  neben "Planfall (Ziel SAQ C) #2" aus demselben Klick stehen, wenn
  dazwischen ein separater Nullfall-Lauf ohne zugehörigen Planfall
  gemacht wurde.
- **Segmentierung: genau ein Ergebnisnetz**: bewusst kein Mehrfach-Select
  mehr (frühere Version summierte alle angehakten Ergebnisnetze) — der Name
  des Ergebnisses ("`<Ergebnisnetz>`\_segmentiert") wäre bei mehreren
  Quellen nicht mehr eindeutig herleitbar.
- **CSV-Export ist von der Auswertungs-Auswahl entkoppelt**: exportiert
  immer ALLE bislang gebildeten Netzzustände (frischer Request mit
  `state.ergebnisse.flatMap(...)`), unabhängig davon, was gerade in der
  Tabelle angezeigt wird.
- **GeoPackage-Export-Schemas sind bewusst kompatibel zu `core/`**:
  `/api/export/punkte` schreibt exakt das Eingabeformat, das
  `netzbildung_batch.py --zentralitaeten/--anbindungspunkte` erwartet;
  `/api/export/gpkg` nutzt dieselbe Spaltenreihenfolge wie der
  GPKG-Default-Output von `netzbildung_batch.py`. Beide Dateien lassen sich
  dadurch auch außerhalb der Web-App weiterverwenden (CLI, QGIS-Plugin).
- **Freier Exportdateiname wird serverseitig saniert (`_sichere_dateiname()`
  in `main.py`)**: der Nutzer-String landet sowohl als echter
  Pfadbestandteil (`Path(tmpdir) / dateiname`) als auch im
  `Content-Disposition`-Header, daher werden Verzeichnisanteile entfernt,
  auf Dateisystemen verbotene/steuernde Zeichen ersetzt und die Endung
  immer auf genau ein `.gpkg` normalisiert (nicht verdoppelt, falls schon
  vorhanden — ein anderer vorhandener Suffix wie `.txt` wird NICHT
  entfernt, `.gpkg` wird nur angehängt, um Nutzereingaben nicht ungefragt
  zu beschneiden). Leere/ungültige Eingabe (nur Punkte/Leerzeichen,
  `.`/`..`) fällt auf den bisherigen automatischen Namen zurück.
- **Marker sind verschiebbar (`draggable: true` in `addPoint()`)**: folgt
  demselben Momentaufnahme-Prinzip wie oben — `dragend` aktualisiert nur
  `point.lon`/`point.lat` in-place, eine Neuberechnung erfolgt weiterhin
  ausschließlich durch einen expliziten Klick auf "Berechnen" (liest den
  Zustand ohnehin erst zu diesem Zeitpunkt frisch aus).
- **Farbcodes**: Netzzustände (Nullfall/Planfall A–F) nutzen
  `NETZZUSTAND_FARBEN` in `app.js`; die Verflechtungsmatrix-Vorschau nutzt
  stattdessen `VERKEHRSART_FARBEN` (1:1 aus `lkw_netzplanung_dialog.py`
  übernommen: `quell_ziel` blau `#1f78b4`, `binnen` grün `#33a02c`,
  `durchgang` violett `#6a3d9a`) — zwei unabhängige Farbschemata für zwei
  unterschiedliche Kategorisierungen derselben Karte.
- **Segmentierungs-Kanten-Hervorhebung**: eigener Layer
  `segmentierung-hervorhebung`, per Filter auf genau die geklickte
  `osm_id`+`netzzustand`-Kombination beschränkt (nicht nur `osm_id`, da
  dieselbe Kante in mehreren Netzzuständen auftauchen kann). Farbe: Schwarz
  (`#000000`).
- **SEVAS/ALKIS-WFS: viewport-begrenzt statt Komplettabruf**: Anders als im
  QGIS-Plugin (lädt den kompletten Layer einmalig per QGIS-eigenem
  WFS-Provider, danach nur Sichtbarkeits-Umschaltung, siehe SPEC.md 7.2/7.3)
  holt `/api/sevas_wfs`/`/api/alkis_wfs` bei jeder Kartenbewegung nur den
  sichtbaren Ausschnitt nach (analog zu `/api/osm_netz`) — ein Komplettabruf
  für ganz NRW (33.755 SEVAS-Segmente laut SPEC.md, ALKIS-Flächen noch
  deutlich mehr) wäre im Browser nicht praktikabel. Der Browser selbst kann
  die Dienste mangels CORS-Freigabe nicht direkt anfragen, daher zwei
  serverseitige Proxy-Endpunkte.
- **WFS-Achsreihenfolge-Falle**: SEVAS und ALKIS (beide NRW) verlangen für
  `EPSG:4326` im `BBOX`-Parameter zwingend `lat,lon`-Reihenfolge, nicht das
  GIS-übliche `lon,lat` — empirisch ermittelt (nicht aus einer Doku), da
  eine falsche Reihenfolge kommentarlos mit `numberReturned="0"` statt
  einem Fehler beantwortet wird (`_wfs_getfeature()` in `main.py`,
  Parameter `achsreihenfolge`). Leicht zu verwechseln mit "Dienst hat für
  dieses Gebiet keine Daten". Der VG250-Dienst (BKG, GeoServer) verhält
  sich anders und akzeptiert `lon,lat` — vor dem Wiederverwenden dieses
  Musters für einen weiteren Dienst also immer zuerst empirisch pruefen,
  nicht annehmen.
- **VG250: direktes GeoJSON statt GML-Parsing**: anders als SEVAS/ALKIS
  (`_wfs_getfeature()`, GML-Antwort per `geopandas`/GDAL geparst, siehe
  oben) unterstützt der GeoServer-basierte VG250-Dienst `outputFormat=
  application/json` direkt (`_wfs_getfeature_geojson()` in `main.py`) —
  einfacher und ohne GDAL-Umweg, aber kein pauschales Muster für alle
  WFS-Dienste, siehe Achsreihenfolge-Punkt oben.
- **VG250-Namensnennung über MapLibre-Attribution statt eigener UI**: die
  Lizenz "Datenlizenz Deutschland Namensnennung 2.0" (dl-de/by-2-0)
  verlangt eine verlinkte Namensnennung von BKG und Lizenztext. Statt einer
  eigenen Legende (wie bei ALKIS) trägt die `vg250-gem`-Source in `app.js`
  ein `attribution`-Feld (`VG250_ATTRIBUTION`), das MapLibre automatisch in
  seiner eingebauten Attribution-Kontrolle (unten rechts) anzeigt, sobald
  die Source einmal angelegt wurde — bleibt dort auch nach Abwählen des
  Häkchens stehen (Source wird nicht entfernt, nur die Layer-Sichtbarkeit),
  was fürs Lizenzieren unschädlich ist (mehr Namensnennung als nötig ist
  kein Verstoß).
- **ALKIS-Flächenbezeichnung (`bez`)**: analog zum Plugin (dort
  skalenabhängig ab 1:300, `ALKIS_BEZEICHNUNG_MAX_MASSSTAB` in
  `lkw_netzplanung_dialog.py`) als eigener Symbol-Layer
  (`alkis-beschriftung`) mit Fallback auf `nutzart`, falls `bez` leer ist
  (bei manchen Nutzungsarten, z. B. Wohnbaufläche, ist `bez` in ALKIS
  regelmäßig leer). Der Zoomlevel (`ALKIS_BEZ_MIN_ZOOM = 18` in `app.js`)
  ist aber nur eine Näherung an die Plugin-Schwelle 1:300, kein exakt
  umgerechneter Wert — eine Print-Maßstabszahl lässt sich nicht verlustfrei
  auf einen Web-Mercator-Zoomlevel übertragen (abhängig von
  Breitengrad/DPI-Annahme).
- **Netzbildung ohne Anbindungspunkte erlaubt**: `/api/netzbildung` und
  `/api/verflechtungsmatrix` verlangen nur noch mindestens eine
  Innergemeindliche Zentralität, keinen Anbindungspunkt mehr.
  `build_verflechtungsmatrix()` (`core/relations.py`) überspringt
  Quell-/Ziel- und Durchgangsverkehre still (0 Relationen statt
  `ValueError`), wenn keine Anbindungspunkte vorliegen — eine reine
  Netzbildung zwischen Zentralitäten (nur Binnenverkehr) ist ein gültiger
  Anwendungsfall. Bleiben am Ende gar keine Relationen übrig (z. B. nur 1
  Zentralität und 0 Anbindungspunkte), meldet `netzbildung_batch.py` das
  weiterhin als klaren Fehler statt eines leeren Ergebnisses.
- **Gesperrte Netzanpassung-Kanten im OSM-Netz rot markiert**: die
  `line-color` von `osm-netz-linien` ist ein Ausdruck statt einer festen
  Farbe (`osmNetzLinienFarbeAusdruck()` in `app.js`), der alle OSM-Way-IDs
  aus Netzanpassung-Regeln mit Aktion `sperren` rot einfärbt
  (`OSM_NETZ_GESPERRT_FARBE = "#b71c1c"`); reagiert live beim
  Hinzufügen/Entfernen einer Regel, ohne die Kanten neu vom Server zu laden.
  Bewusst ein anderes Rot als `SEVAS_FARBE` (`#ff0000`, exklusiv für
  amtliche SEVAS-Restriktionen reserviert), damit beide Bedeutungen von
  "gesperrt/rot" im Kartenbild unterscheidbar bleiben.
- **`/api/netzbildung` ist der erste Streaming-Endpunkt der App**:
  `netzbildung_batch.py` loggt schon lange pro Relation eine sofort
  geflushte Zeile (`"[INFO] Relation {id}: ..."`, plus vorab die
  Gesamtzahl) — diese Information war bisher nur im Server-Log sichtbar,
  weil `subprocess.run(capture_output=True)` alles bis zum Prozessende
  puffert. Jetzt liest ein Generator per `subprocess.Popen` zeilenweise mit
  und reicht die schon vorhandenen Log-Zeilen als NDJSON-`progress`-Events
  durch, bevor am Ende ein `result`- (oder `error`-)Event folgt
  (`StreamingResponse`, `media_type="application/x-ndjson"`). Kein
  Job-/Polling-Unterbau nötig, da eine einzelne HTTP-Verbindung reicht und
  `netzbildung_batch.py`/`core/` selbst unverändert bleiben. Wichtige
  Falle dabei: `StreamingResponse` iteriert den Generator lazily, erst
  *nachdem* die Route-Funktion zurückgekehrt ist — das
  `with tempfile.TemporaryDirectory(...)` muss deshalb komplett innerhalb
  des Generators liegen, sonst wäre das Verzeichnis schon gelöscht, wenn
  der Generator später die Ergebnisdatei liest. Bewusster Tradeoff: ein
  Subprozess-Fehler kann ab Streamingbeginn nicht mehr als HTTP 502
  gemeldet werden (Statuscode 200 ist schon committet) und wird stattdessen
  zu einem `error`-Event im Stream; das Frontend prüft explizit auf
  `type === "error"` statt sich auf einen Non-200-Status zu verlassen.
- **OSM-Netz-Legende: drei Kategorie-Haken statt reiner
  Grau-Darstellung**: analog zur ALKIS-Legende (per-Kategorie-Checkbox,
  `<details>`, echte Toggle-Logik — kein Haken aktiv zeigt konsequent
  nichts, genau wie bei 0 angehakten ALKIS-Nutzungsarten), aber mit einer
  dritten, eigens für dieses Netz eingeführten Kategorie „Gesamtes Netz"
  (grau, `OSM_NETZ_GRAU`), die per Default aktiv ist, damit der
  ursprüngliche Ausgangszustand (einheitlich graues Netz) erhalten bleibt.
  „Gesamtes Netz" beeinflusst nur den *Filter* (`osmNetzSensibelFilterAusdruck()`
  in `app.js`), nicht direkt die Farbe -- die Farbformel selbst wuerde eine
  sensible/unsensible Kante schon einfaerben, sobald der jeweilige Haken
  aktiv ist, auch neben „Gesamtes Netz". Der Change-Handler der Legende
  macht „Gesamtes Netz" einerseits und „Sensibel"/„Unsensibel" andererseits
  aber gegenseitig exklusiv (beide Richtungen: Anhaken von „Sensibel" oder
  „Unsensibel" schaltet „Gesamtes Netz" aus, Anhaken von „Gesamtes Netz"
  schaltet beide andere aus — jeweils Checkbox UND Set), auf Nutzerwunsch,
  damit auf einen Blick klar bleibt, ob gerade gefiltert oder das komplette
  Netz gezeigt wird. „Sensibel" + „Unsensibel" gemeinsam (beide ohne
  „Gesamtes Netz", da das ja ausschliesst) deckt ebenfalls das komplette
  Netz ab (kein
  Filter), nur vollständig kategorisiert eingefärbt statt grau.
  Die per Netzanpassung gesperrten Kanten (`OSM_NETZ_GESPERRT_FARBE`) haben
  in jedem Modus Vorrang vor der Sensibel-Einfärbung (verschachtelter
  `case`-Ausdruck). Farben aus ColorBrewer Dark2 (`#d95f02`/`#1b9e77`),
  bewusst verschieden von allen anderen im Tool verwendeten Farben (Grau,
  Rot-Varianten, ALKIS-Viridis, Verkehrsart-Blau/Grün/Violett). Legende
  bewusst unten links positioniert (oberhalb der ALKIS-Legende, mit festem
  Abstand statt dynamischer Kollisionsvermeidung — reicht für den
  Normalfall, da die ALKIS-Legende standardmäßig eingeklappt ist).
- **Adresssuche über einen Backend-Proxy statt direkt vom Browser
  (`/api/geocode`)**: Nominatims Nutzungsrichtlinie verlangt einen
  aussagekräftigen `User-Agent` je Anfrage; Browser ignorieren/überschreiben
  einen von JS gesetzten `User-Agent`-Header aus Sicherheitsgründen, ein
  Client-seitiger `fetch()` kann die Vorgabe technisch also gar nicht
  erfüllen. Bewusst **kein** `email`-Parameter mit der Adresse des
  Nutzers (von Nominatim als Alternative zur Identifikation akzeptiert) —
  stattdessen identifiziert ein beschreibender `User-Agent` mit Verweis auf
  das öffentliche Repo (`NOMINATIM_USER_AGENT` in `main.py`), ohne eine
  private Adresse an einen Drittanbieter zu übertragen.
- **Serverseitige 1/s-Drosselung zusätzlich zum Frontend-Debounce**:
  Nominatims Richtlinie verlangt max. 1 Anfrage/Sekunde. Das
  300ms-Debounce im Frontend allein garantiert das nicht (schnelles
  Tippen, mehrere Tabs gegen dieselbe Backend-Instanz), daher zusätzlich
  ein modul-globaler Zeitstempel (`_nominatim_throttle()` in `main.py`),
  der den anfragenden Thread notfalls per `time.sleep()` anhält — unbedenklich
  blockierend, da FastAPI sync `def`-Routen ohnehin in einem Threadpool
  ausführt. Ein leerer `q`-Parameter bricht vor der Drosselung ab (billiger
  Schutz gegen Debounce-Randfälle, liefert sofort `[]`).
- **`fitBounds` statt festem `flyTo`-Zoom bei der Adresssuche**: die Karte
  wird auf die von Nominatim mitgelieferte `boundingbox` gerahmt
  (`map.fitBounds(..., { padding: 40, maxZoom: 17 })`), damit ein
  Stadt-Treffer sinnvoll weiter herauszoomt als ein Hausnummer-Treffer,
  statt bei jedem Treffer auf denselben festen Zoomlevel zu springen. Der
  temporäre Auswahl-Marker nutzt eine eigene, sonst ungenutzte Farbe
  (`SUCHE_MARKER_FARBE = "#e7298a"` in `app.js`) — Schwarz war bereits an
  die Segmentierungs-Kanten-Hervorhebung vergeben, alle anderen
  Akzentfarben an konkrete Datenkategorien.
- **Punkte nachträglich bearbeiten (`openPointEditPopup()` in `app.js`)**:
  Stift-Button in der Liste und Klick auf den Marker öffnen ein Popup mit
  Name/Kategorie und mutieren das `point`-Objekt in-place (wie beim
  Verschieben: Wirkung erst beim nächsten "Berechnen"). Der Marker-Klick
  ruft `stopPropagation()`, damit nicht zusätzlich das "Hinzufügen"-Popup
  der Karte aufgeht.
- **Abbrechen beendet den Subprozess (`_AbbrechbarerStream` in `main.py`)**:
  Bei Client-Abbruch schließt Starlette den Sync-Generator nicht selbst, der
  Rechen-Subprozess lief im Test weiter. Die Response-Klasse ruft deshalb in
  `finally` `close()` auf. Die Restzeit/Dauer wird nur im Frontend geschätzt
  (Sekunden je Relation je Modus in `localStorage`).
- **Reiter „Anleitung“ (statisches HTML in `index.html`)**: nennt
  Fahrzeugmaße, Restriktionen und Sensibilitätsregel des Routinggraphen. Ändern
  sich `truck_40t.json` oder der Netzbau (`netz_bauen.py`), muss der Text mit.
  Auch der Abschnitt „Datengrundlage“ nennt
  die Datenstände (OSM, SEVAS, ALKIS, CLC5) und ist bei jedem neuen Netzstand
  (`manifest.json` des Netzbaus) zu aktualisieren. Der Text enthält die
  Quellenangaben zur Methodik (Kuchhäuser 2026) und zur Einstufung der
  Zentralitäten (Thiemermann 2024); ein Word-Export des Textes ist nicht Teil
  des Repos. Am unteren
  Panelrand stehen, immer sichtbar, unter der Überschrift „Hinweise“ die Projektangaben
  (`#anleitung-projekt`: Haftungshinweis, Dissertation, Projekt DiVerSity, Fördergeber).
  Sie ersetzen den früheren ⓘ-Knopf mit Popup. Noch offen: Link zur
  Dissertation (Universitätsbibliothek).
- **Ergebnisnetze-Reihenfolge per ▲/▼ (`moveErgebnis()` in `app.js`)**:
  ändert nur die Position in `state.ergebnisse`, keine anderen
  Eigenschaften. Wirkt sich direkt auf die Zeichenreihenfolge auf der Karte
  aus, da `updateErgebnisLayer()` alle sichtbaren Ergebnisnetze in genau
  dieser Array-Reihenfolge zu einer einzigen `FeatureCollection` mergt
  (ein gemeinsamer `ergebnis-linien`-Layer für alle Ergebnisnetze, siehe
  `ensureResultLayer()`) — MapLibre zeichnet Features innerhalb eines
  GeoJSON-Layers in Datenreihenfolge, das zuletzt gemergte (= unterste in
  der Liste) liegt bei Überlappung also optisch oben. Empirisch verifiziert
  (zwei sich exakt überdeckende Test-Linien, Verschieben per Klick ändert
  sichtbar, welche Farbe oben liegt), nicht nur aus der MapLibre-Doku
  angenommen.
