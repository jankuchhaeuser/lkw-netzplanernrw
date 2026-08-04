# Lkw-NetzplanerNRW — Web-App

Web-Variante des QGIS-Plugins "Lkw-NetzplanerNRW": berechnet Nullfall-/
Planfall-Lkw-Routen für eine Verflechtungsmatrix (Zentralitäten ×
Anbindungspunkte) über einen lokalen GraphHopper-Server, bewertet sie nach
RIN08-SAQ und bietet Netzsegmentierung sowie verbindungs-/netzbezogene
Auswertungen — nutzbar im Browser, ohne QGIS-Installation.

`core/` ist dieselbe, unveränderte Methodik-Basis wie im QGIS-Plugin
(separates Repository) — hier bewusst dupliziert statt per Submodule
eingebunden, um beide Repos unabhängig voneinander klonen/deployen zu
können. Änderungen an der Methodik müssen manuell in beiden Repos
nachgezogen werden.

## Architektur

```
web/frontend/   reines HTML/JS + MapLibre GL JS, kein Build-Tooling
web/backend/    FastAPI, ruft core/netzbildung_batch.py per Subprozess auf
                 (GeoJSON statt GeoPackage) bzw. core/relations.py und
                 core/graphhopper_routing.py direkt (kein Subprozess-
                 Overhead, da beide ohne geopandas auskommen)
core/           Methodik: Verflechtungsmatrix, GraphHopper-Custom-Model,
                 RIN08-SAQ-Bewertung, Netzbildung ueber mehrere Relationen
```

## Voraussetzungen

- Python 3.10+ mit den Paketen aus `web/backend/requirements.txt`
  (`pip install -r web/backend/requirements.txt`)
- Ein erreichbarer **lokaler GraphHopper-Server** (Standard:
  `http://localhost:8988`, per Umgebungsvariable `LKW_GH_URL`
  konfigurierbar) mit dem custom EncodedValue `angebaut_sensibel` im
  Graphen — siehe `SPEC.md` Abschnitt 4 für den Hintergrund.
- Optional: eine `osm_network.csv` (Postgres-Export mit `osm_id`,
  `geom_25832`, Umfeldnutzungs-Attributen) für die OSM-Way-ID-Anzeige, die
  Netzsegmentierung und die netzbezogene Auswertung. Pfad per
  `LKW_OSM_NETWORK_CSV` konfigurierbar (Default: `osm_network.csv` neben
  diesem Repo-Root). Ohne diese Datei laufen Netzbildung, Verflechtungs-
  matrix-Vorschau und die verbindungsbezogene Auswertung trotzdem.

## Starten (Entwicklung)

```
uvicorn main:app --reload --app-dir web/backend
```

Frontend wird vom Backend mit ausgeliefert — danach reicht
`http://localhost:8000` im Browser.

## Funktionsumfang

- **Netzbildung**: Zentralitäten/Anbindungspunkte per Kartenklick erfassen,
  Nullfall- oder Planfall-Berechnung (Ziel-SAQ) über die volle
  Verflechtungsmatrix.
- **Netzanpassung**: einzelne OSM-Kanten sperren, in der Geschwindigkeit
  begrenzen oder in der Priorität ändern (optionaler Zusatz zum
  Berechnen-Lauf).
- **Verflechtungsmatrix-Vorschau**: Luftlinien der abgeleiteten Relationen
  vor der Umlegung, farblich nach Verkehrsart (analog zum QGIS-Plugin).
- **OSM-Netz-Anzeige**: Way-IDs im sichtbaren Kartenausschnitt, Klick auf
  eine Kante übernimmt die ID in die Netzanpassung.
- **Netzsegmentierung**: ein ausgewähltes Ergebnisnetz in einzelne
  OSM-Kanten aufgelöst (dominante VFS-Stufe, Verbindungszählung,
  Umfeldnutzungs-Attribute), mit Hervorhebung der angeklickten Kante.
- **Auswertung**: verbindungsbezogen (SAQ-Verteilung) und netzbezogen
  (Netz-Kennzahlen inkl. Nutzart je ALKIS-Kategorie), frei wählbare
  Netzzustände (auch paarweiser Vergleich), Tabelle oder Diagramm,
  absolut oder relativ.
- **Export**: Ergebnisnetze als GeoPackage, Auswertungen als CSV (immer
  alle bislang gebildeten Netzzustände, unabhängig von der aktuellen
  Auswertungs-Auswahl).

## Zugehörige Dokumentation

- `SPEC.md` — Methodik-Spezifikation (Formeln, RIN08-SAQ,
  CLI-Referenz von `core/`); ursprünglich für das QGIS-Plugin geschrieben,
  die Berechnungslogik in `core/` ist aber identisch zu dieser Web-App.
