# Lkw-NetzplanerNRW — Web-App

Web-Variante des QGIS-Plugins "Lkw-NetzplanerNRW": berechnet Nullfall-/
Planfall-Lkw-Routen für eine Verflechtungsmatrix (Zentralitäten ×
Anbindungspunkte) über einen lokalen GraphHopper-Server, bewertet sie nach
RIN08-SAQ und bietet Netzsegmentierung sowie verbindungs-/netzbezogene
Auswertungen — nutzbar im Browser, ohne QGIS-Installation.

`core/` ist dieselbe, unveränderte Methodik-Basis wie im QGIS-Plugin
(separates Repository) — hier bewusst dupliziert statt per Submodule
eingebunden, um beide Repos unabhängig voneinander klonen/deployen zu
können. Dieses Repo ist seit 2026-08-05 die kanonische Quelle für `core/`
und `web/`; Änderungen an der Methodik, die auch das QGIS-Plugin betreffen,
werden manuell dorthin nachgezogen (nicht umgekehrt).

Architektur, vollständige API-Referenz, GUI-Struktur und die Begründung
nicht offensichtlicher Design-Entscheidungen stehen in
[WEB_SPEC.md](WEB_SPEC.md); der Nutzer-Workflow in
[WEB_ANLEITUNG.md](WEB_ANLEITUNG.md). Beide vor größeren Änderungen lesen
und in derselben Änderung aktuell halten.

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
  `LKW_OSM_NETWORK_CSV` konfigurierbar (Default: `osm_network.csv` direkt in
  diesem Repo-Root, per `.gitignore` von Commits ausgeschlossen). Ohne diese
  Datei laufen Netzbildung, Verflechtungsmatrix-Vorschau und die
  verbindungsbezogene Auswertung trotzdem.

## Starten (Entwicklung)

```
uvicorn main:app --reload --app-dir web/backend
```

Frontend wird vom Backend mit ausgeliefert — danach reicht
`http://localhost:8000` im Browser.

## Zugehörige Dokumentation

- [WEB_SPEC.md](WEB_SPEC.md) — Architektur, API-Referenz, GUI-Struktur,
  Design-Entscheidungen.
- [WEB_ANLEITUNG.md](WEB_ANLEITUNG.md) — Nutzer-Workflow.
- `SPEC.md` — Methodik-Spezifikation (Formeln, RIN08-SAQ,
  CLI-Referenz von `core/`); ursprünglich für das QGIS-Plugin geschrieben,
  die Berechnungslogik in `core/` ist aber identisch zu dieser Web-App.
