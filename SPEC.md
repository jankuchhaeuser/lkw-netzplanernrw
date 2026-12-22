# Spezifikation: QGIS-Plugin "Lkw-NetzplanerNRW" (Nullfall/Planfall)

Version 0.8 · Stand: 2026-07-07

## 1. Zweck

Abgespeckte, werkzeuggestützte Umsetzung der Netzbildungslogik aus der Dissertation
(Kapitel 5 „Aufbau des Netzplanungsverfahrens", Kapitel 6 „Entwicklung des
Netzplanungsmodells" und Kapitel 7.1.1 „Verbindungsbezogene Angebotsqualität") als
QGIS-Plugin ("Lkw-NetzplanerNRW"). Berechnet für Start-Ziel-Beziehungen des
Lkw-Verkehrs in Städten Nullfall- und Planfall-Routen über einen lokalen
GraphHopper-Server, bewertet diese nach RIN08-SAQ und erstellt daraus
verbindungsbezogene Auswertungsberichte.

**Nicht Teil dieses Tools:** Datenbank-Anbindung sowie Auswertungen auf
Streckenebene mit dem segmentierten Netz (Netzlänge, Bündelungswirkung,
Verträglichkeitsindikatoren — Kapitel 7.1.2 bis 7.1.5 der Dissertation), da
diese zusätzliche Datengrundlagen voraussetzen, die dieses Tool nicht mitbringt.
Diese Einschränkungen sind bewusste Vereinfachungen gegenüber dem vollständigen
Forschungsmodell (`routing.py`).

## 2. Architektur

```
QGIS-Plugin (GUI, Python 3.9, QGIS-eigene PyQt-Umgebung)
    │  sammelt Eingaben, baut Kommandozeile
    ▼
subprocess / QProcess  (separater Python-Interpreter, z. B. venv Python 3.12)
    │
    ├─ core/graphhopper_routing.py      (Einzelverbindung: 1 Relation)
    └─ core/netzbildung_batch.py        (Netzbildung: N Relationen, importiert
                                          Funktionen aus graphhopper_routing.py
                                          und core/relations.py)
              │
              ▼
   GraphHopper-Server (HTTP, lokal, Standard http://localhost:8988)
```

Die GUI läuft ausschließlich in QGIS' eigenem, gebündeltem Python (3.9, keine
Zusatzpakete). Die eigentliche Berechnung (HTTP-Anfragen, Geometrieverarbeitung,
GeoPackage-I/O) läuft in einem separaten, vom Nutzer konfigurierten Python-
Interpreter, der die in [requirements.txt](requirements.txt) gelisteten Pakete
installiert haben muss. Diese Trennung ist bewusst: QGIS' Python soll nicht mit
Fremdabhängigkeiten belastet werden, und der Kern ist so auch ohne QGIS per
Kommandozeile nutzbar.

**Wichtiger Betriebshinweis:** Beim Start des externen Interpreters aus QGIS
heraus muss die von QGIS/OSGeo4W gesetzte `PYTHONHOME`/`PYTHONPATH`-Umgebung
entfernt werden (siehe `_start_process()` in `lkw_netzplanung_dialog.py`),
da sie sonst mit der Site-Initialisierung eines anderen Python-Interpreters
kollidiert und diesen zum Absturz bringt.

## 3. Verzeichnisstruktur

```
qgis_lkw_tool/
├── SPEC.md                              diese Datei
├── ANLEITUNG.md                          Nutzer-Anleitung
├── requirements.txt                     Pakete für den externen Python-Interpreter
├── core/                                Kern-Skripte (kein QGIS-Import, standalone lauffähig)
│   ├── calcsaq.py                       SAQ-Formeln (RIN08), unveraendert aus dem Forschungsmodell
│   ├── graphhopper_routing.py           Nullfall/Planfall fuer 1 Relation, CLI
│   ├── relations.py                     Verbindungsregeln der Verflechtungsmatrix
│   │                                     (Quell-/Ziel-, Binnen-, Durchgangsverkehre),
│   │                                     arbeitet auf reinen Records (kein geopandas-
│   │                                     Import), daher sowohl vom Subprocess als auch
│   │                                     direkt aus QGIS' Python fuer die Kartenvorschau
│   │                                     nutzbar
│   └── netzbildung_batch.py             Nullfall/Planfall fuer N Relationen, CLI
└── plugin/lkw_netzplanung/              QGIS-Plugin (in QGIS-Profil einzubinden; interner
    │                                     Ordner-/Modulname bleibt "lkw_netzplanung", auch
    │                                     nach der Umbenennung des Anzeigenamens auf
    │                                     "Lkw-NetzplanerNRW")
    ├── __init__.py                      classFactory()
    ├── metadata.txt                     Plugin-Metadaten (name=Lkw-NetzplanerNRW)
    ├── lkw_netzplanung.py               Menü-/Toolbar-Eintrag, oeffnet Dialog
    ├── lkw_netzplanung_dialog.py        Berechnungsdialog (GUI-Logik)
    ├── auswertung_dialog.py             Eigenstaendige Seite: verbindungsbezogene Auswertung,
    │                                     reines PyQGIS (kein Subprocess, keine Zusatzpakete)
    └── netzanpassung_dialog.py          Eigenstaendiges Fenster: Regeltabelle fuer "Netz
                                          anpassen" (Kapitel 6.4.3), startet ueber einen
                                          Callback ins Hauptfenster, keine eigene Prozesslogik
```

Installation des Plugins: Ordner `plugin/lkw_netzplanung/` (per Kopie oder
Verzeichnis-Junction) nach
`%APPDATA%\QGIS\QGIS3\profiles\<profil>\python\plugins\lkw_netzplanung` und über
den Plugin-Manager aktivieren (`lkw_netzplanung=true` in `QGIS3.ini`).

## 4. Voraussetzungen für reproduzierbare Ergebnisse

Damit zwei Personen/Zeitpunkte bei identischen Eingaben identische Ergebnisse
erhalten, müssen folgende externe Faktoren dokumentiert bzw. fixiert werden
(vom Tool selbst nicht kontrollierbar):

| Faktor | Bedeutung für Reproduzierbarkeit |
|---|---|
| **OSM-Datenstand** des GraphHopper-Netzgraphen | Andere OSM-Version → andere Kantengeometrien/Attribute → andere Routen. Datum/Quelle des Extracts dokumentieren. |
| **GraphHopper-Version** | `algorithm=astarbi` und `custom_model`-Syntax sind versionsabhängig (siehe Kapitel 6.2, Fußnote zu `graphhopper/3.0`). |
| **GraphHopper-Serverkonfiguration** (`config_final.yml`) | Legt Fahrzeugprofile (`car`, `truck_12t`, `truck_26t`, `truck_40t`, `truck_40t_real_speed`, `truck_custom`) und deren `custom_model_files` fest. |
| **Custom-EncodedValue `angebaut_sensibel`** | Muss im GraphHopper-Build als zusätzliches EncodedValue vorhanden sein (Kapitel 6.2.3 der Dissertation); ohne dieses EncodedValue schlägt jede Planfall-Anfrage fehl, da die Custom-Model-Bedingung `angebaut_sensibel == YES` sich auf ein nicht existierendes Attribut bezieht. |
| **Paketversionen** im externen Python-Interpreter | `requirements.txt` gibt nur Mindestpakete ohne Versions-Pins vor; für exakte Reproduzierbarkeit sollten Versionen eingefroren werden (`pip freeze`). |

Alle **im Tool selbst** liegenden Berechnungsschritte sind deterministisch
(keine Zufallszahlen, keine Parallelverarbeitung mit nichtdeterministischer
Reihenfolge) — bei gleichem Server-Zustand und gleichen Eingabeparametern ist
das Ergebnis exakt reproduzierbar.

Da Ergebnisse über mehrere Läufe hinweg in derselben Ausgabedatei erhalten
bleiben (angehängt statt überschrieben, siehe 6.3), hängt der **Inhalt einer
Ausgabedatei** zusätzlich von ihrer Lauf-Historie ab, nicht nur vom letzten
Lauf. Für einen sauberen 1:1-Vergleich zweier Berechnungen sollte die
Ausgabedatei vorher über „Ausgabedatei löschen…" zurückgesetzt oder ein neuer
Dateiname gewählt werden.

## 5. Methodik

### 5.1 Nullfall

Referenzzustand ohne Einschränkung sensibler Kanten.

- Gamma = 1.0 (Priorität sensibler Kanten unverändert)
- Genau eine GraphHopper-Anfrage
- SAQ wird berechnet, aber nicht als Abbruchkriterium verwendet

### 5.2 Planfall

Iterative Ermittlung der geringsten notwendigen Entschärfung des Widerstands
auf sensiblen Kanten, um eine Ziel-SAQ zu erreichen (Kapitel 6, Anhang 8/12
der Dissertation, 1:1 in der Abbruchlogik übernommen).

**Gamma-Wertefolge** (`gamma_werte()` in `graphhopper_routing.py`):

```
gammawerte = [gamma_start] + arange(gamma_start, 1.0, gamma_step) + [1.0]
```

Standardwerte: `gamma_start = 0.001`, `gamma_step = 0.01` (in der GUI unter
„Erweiterte Einstellungen" änderbar). Das erste Element von `arange(...)` ist
identisch mit `gamma_start`, wodurch der erste Gamma-Wert der Sequenz absichtlich
doppelt vorkommt (Verhalten 1:1 aus dem Original übernommen).

**Abbruchbedingung** je Gamma-Schritt (`run_planfall()`):

```
saq_gut   = Buchstaben von 'A' bis einschließlich Ziel-SAQ
saq_limit = saq_nullfall,      falls saq_nullfall NICHT in saq_gut
          = saq_gut[-1],       sonst  (= Ziel-SAQ selbst)

Abbruch, sobald: saq_ll_geschw(aktuelle Route) == saq_limit
              ODER saq_ll_geschw(aktuelle Route) in saq_gut
              ODER Gamma == 1.0 (Fallback: Nullfall-Zustand wird übernommen)
```

Begründung `saq_limit = saq_nullfall`: Der Nullfall (Gamma=1) ist die
bestmögliche erreichbare Route; ist bereits dessen SAQ schlechter als die
Zielvorgabe, ist die Zielvorgabe grundsätzlich unerreichbar, und es wird der
bestmögliche (Nullfall-)Wert als Abbruchkriterium verwendet statt eines
unerreichbaren Ziels.

### 5.3 GraphHopper-Anfrage

Jede Einzelanfrage (`query_graphhopper()`) sendet folgenden Payload an
`POST {gh_url}/route`:

```json
{
  "points": [[start_lon, start_lat], [end_lon, end_lat]],
  "profile": "<Fahrzeugprofil>",
  "instructions": false,
  "points_encoded": true,
  "custom_model": {
    "priority": [
      {"if": "angebaut_sensibel == YES", "multiply_by": "<gamma>"}
    ]
  },
  "ch.disable": true,
  "details": ["osm_way_id"],
  "algorithm": "astarbi"
}
```

- `ch.disable: true` ist zwingend, da Custom Models nur im flexiblen
  (nicht-CH-) Modus ausgewertet werden.
- Die Bedingung `angebaut_sensibel == YES` ist im Tool fest codiert
  (Default-Parameter `--sensitive_condition`, nicht Teil der GUI-Eingabe).
- HTTP-Verbindungen laufen über eine wiederverwendete `requests.Session()`
  (`_SESSION` in `graphhopper_routing.py`). Ohne Session-Wiederverwendung
  dauert jede Anfrage durch TCP-Verbindungsaufbau ca. 2 Sekunden statt ca.
  10–15 ms bei wiederverwendeter Verbindung (empirisch gemessen).

### 5.4 SAQ-Berechnung (RIN08)

Aus `core/calcsaq.py`, unverändert aus dem Forschungsmodell übernommen.

Eingangsgrößen je Route:
- `ll` = Luftlinienentfernung in km, berechnet über WGS84-Ellipsoid-Geodäte
  (`pyproj.Geod(ellps="WGS84").inv(...)`, **nicht** die im ursprünglichen
  Modell verwendete PostGIS-Projektion — für die hier relevanten Entfernungen
  numerisch nahezu identisch, aber nicht bit-identisch)
- `ll_geschw` = `ll / (Fahrzeit in h)`
- `umwegfk` = `Routenlänge in km / ll`

SAQ-Stufe nach Geschwindigkeit (`Saq.rin08_ll_geschw`):

```
saq_a = 1 / (0.028512 * ll^-0.181173 + 0.001961)
saq_b = 1 / (0.045637 * ll^-0.181173 - 0.004775)
saq_c = 1 / (0.079677 * ll^-0.181173 - 0.019932)
saq_d = 1 / (0.157040 * ll^-0.181173 - 0.057512)
saq_e = 1 / (0.294952 * ll^-0.181173 - 0.125151)
```
Stufe A, wenn `ll_geschw >= saq_a`; B, wenn `saq_b <= ll_geschw < saq_a`; usw.;
F, wenn `ll_geschw < saq_e`.

SAQ-Stufe nach Umwegfaktor (`Saq.rin08_umwegfactor`):

```
saq_x = 10^(a_x + b_x * log10(ll)) / ll   für x in {a..e}, mit
  (a_a,b_a)=(0.1085709, 0.9792427)  (a_b,b_b)=(0.2363187, 0.9062102)
  (a_c,b_c)=(0.3380869, 0.8516627)  (a_d,b_d)=(0.4219904, 0.8095594)
  (a_e,b_e)=(0.4930602, 0.7761512)
```
Stufe A, wenn `umwegfk <= saq_a`; usw.; F, wenn `umwegfk > saq_e`.

**Nur `saq_ll_geschw` (Geschwindigkeits-SAQ) wird als Abbruch-/Bewertungskriterium
in der Planfall-Schleife verwendet.** `saq_umwegfk` wird mitberechnet und
ausgegeben, fließt aber nicht in die Gamma-Steuerung ein (identisch zum
Originalverhalten in `routing.py`).

### 5.5 Verbindungsregeln der Verflechtungsmatrix (Netzbildungsmodus)

Aus `core/relations.py`, nach Kapitel 5.5/5.6 (Tabelle 16) der Dissertation,
jeweils **Fallback-Variante ohne vorgegliedertes zwischengemeindliches Netz**.
Jede der drei Verkehrsarten kann in der GUI (Checkboxen) bzw. per CLI-Flag
unabhängig ein-/ausgeschaltet werden; alle sind standardmäßig aktiv.

Die folgenden Regeln sind der Standard (`standard_regeln()`). Sie lassen sich über den Parameter `regeln` von
`build_verflechtungsmatrix()` bzw. `--verflechtungsregeln` (JSON-Datei) je Paarung ändern oder abschalten.
Einzelne Verbindungen lassen sich zusätzlich mit `anpassungen` bzw. `--verflechtungsanpassungen`
umstufen oder löschen (Web-App).

#### 5.5.1 Quell-/Zielverkehre (`verkehrsart = "quell_ziel"`)

Zentralität ↔ Anbindungspunkt. Jede Zentralität wird mit **jedem** kompatiblen
Anbindungspunkt verbunden (kartesisches Produkt, gefiltert nach unten stehender
Tabelle) — nicht nur dem nächstgelegenen. VFS ergibt sich ausschließlich aus
der Hierarchiestufe der Zentralität.

| Hierarchiestufe der Zentralität | zulässige Straßenklasse(n) des Anbindungspunkts | VFS |
|---|---|---|
| A | Bundesstrasse | I |
| B | Bundesstrasse, Landesstrasse | II |
| C | Bundesstrasse, Landesstrasse, Kreisstrasse | III |
| D | Bundesstrasse, Landesstrasse, Kreisstrasse, Sonstige_HVS | IV |

#### 5.5.2 Binnenverkehre (`verkehrsart = "binnen"`)

Zentralität ↔ Zentralität, **paarweise und ungerichtet** (je Paar genau eine
Relation, kein A→B und zusätzlich B→A). VFS grundsätzlich **IV**, unabhängig
von den Hierarchiestufen der beiden Zentralitäten (Kapitel 5.5.3). Das Feld
`hierarchiestufe` der Ausgabe enthält beide Werte als `"X/Y"` zur
Nachvollziehbarkeit, fließt aber nicht in die VFS-Bildung ein.

**Nicht umgesetzt:** die in der Dissertation beschriebene Sonderregel, nach der
Zentralitäten, die "logistische Knoten" sind (Seehäfen = Hierarchiestufe A,
Binnenhäfen/Anlagen des kombinierten Verkehrs = Hierarchiestufe B), untereinander
sowie zu anderen Zentralitäten der Stufen A–C entsprechend ihrer Hierarchiestufe
(statt pauschal VFS IV) verbunden werden. Dafür fehlt im Zentralitäten-Schema
ein Attribut "ist logistischer Knoten".

#### 5.5.3 Durchgangsverkehre (`verkehrsart = "durchgang"`)

Anbindungspunkt ↔ Anbindungspunkt, **paarweise und ungerichtet**. Die VFS
ergibt sich aus der jeweils niedrigerrangigen (unwichtigeren) Straßenklasse
der beiden Endpunkte, mit der Rangfolge Bundesstrasse (1) > Landesstrasse (2)
> Kreisstrasse (3) > Sonstige_HVS (4):

| Straßenklassen-Paarung (unabhängig der Reihenfolge) | VFS |
|---|---|
| Bundesstrasse ↔ Bundesstrasse | I |
| Landesstrasse ↔ {Bundesstrasse, Landesstrasse} | II |
| Kreisstrasse ↔ {Bundesstrasse, Landesstrasse, Kreisstrasse} | III |
| Sonstige_HVS ↔ beliebig | IV |

**Nicht umgesetzt:** die in der Dissertation genannte Option, auf eine
Verbindung zwischen zwei Anbindungspunkten zu verzichten, wenn eine
wahrscheinliche Route zwischen ihnen existiert, die kein bebautes Gebiet
durchquert — dieses Tool bildet immer alle Paare, da die Prüfung dieser
Bedingung im Kern genau der Routenberechnung entspräche, die das Tool ohnehin
durchführt.

#### 5.5.4 Reihenfolge und Nummerierung

`build_verflechtungsmatrix()` vergibt eine durchgehende `relation_id` über alle
aktivierten Verkehrsarten, in der Reihenfolge Quell-/Ziel → Binnen → Durchgang.
Innerhalb jeder Verkehrsart bestimmt die Feature-Reihenfolge der Eingabe-Layer
die Vergabereihenfolge (äußere Schleife über den ersten, innere Schleife über
den zweiten beteiligten Layer/Layerbereich) — für exakte Reproduzierbarkeit der
`relation_id`-Vergabe ist daher auch die Feature-Reihenfolge in den
Eingabe-Layern relevant. Dieses interne Feld heißt in `relations.py` weiterhin
`relation_id`; erst `netzbildung_batch.py` benennt es beim Schreiben der
Ausgabedatei in `id` um (siehe 6.4).

### 5.6 Kartenvorschau der Verflechtungsmatrix vor der Umlegung

Über den Dialog-Button „Verflechtungsmatrix anzeigen" wird
für die aktuell gewählten Eingabe-Layer und aktivierten Verkehrsarten die
Verflechtungsmatrix gebildet (`build_verflechtungsmatrix()`, direkt in QGIS'
eigenem Python, ohne Subprocess) und als temporärer Speicher-Layer
„Verflechtungsmatrix (Luftlinie)" mit einer Linie je Relation (Luftlinie
zwischen den beiden Endpunkten, **keine** Routenberechnung) zum Projekt
hinzugefügt. Farbliche Kategorisierung nach `verkehrsart` (Quell-/Ziel: blau,
Binnen: grün, Durchgang: violett — bewusst **nicht** Rot, da Rot im Tool
ausschließlich für die SEVAS-Restriktionsdarstellung reserviert ist, siehe 7.2).
Ein erneuter Klick ersetzt den zuvor erzeugten
Vorschau-Layer, statt einen weiteren hinzuzufügen. Da dieselbe `relations.py`-
Logik wie im tatsächlichen Berechnungslauf verwendet wird, entspricht die
Vorschau exakt der Relationsmenge, die bei anschließendem Klick auf
„Berechnen" tatsächlich umgelegt wird (sofern die Eingabe-Layer zwischenzeitlich
nicht verändert werden).

### 5.7 Verbindungsbezogene Auswertung (`plugin/lkw_netzplanung/auswertung_dialog.py`)

Bildet Kapitel 7.1.1 der Dissertation nach ("Verbindungsbezogene
Angebotsqualität", Abbildung 58/59), reduziert auf die SAQ-Verteilung nach
Luftliniengeschwindigkeit (`saq_ll_geschw`). Anders als die frühere,
inzwischen entfernte Variante (`core/auswertung.py`, per Subprocess mit
geopandas/pandas) läuft diese Auswertung **direkt in QGIS' eigenem Python**:
sie liest die Ergebnis-GeoPackage über `QgsVectorLayer`/OGR und zählt mit
reinem Python — kein externer Interpreter, keine Zusatzpakete, kein SVG-
Rendering.

Liest eine Ergebnis-GeoPackage (`routing_ergebnis` oder `netz_ergebnis`) und
zählt je **Netzzustand** (`Nullfall` bzw. `Planfall (Ziel SAQ <X>)`,
schemaunabhängig ermittelt wie zuvor: bei `routing_ergebnis` aus
`iterationsschritt` + `vorgabe_saq`, bei `netz_ergebnis` aus dem
zusammengefassten Feld `vorgabe_saq_iterationsschritt`, siehe 6.4) Anzahl und
Anteil je SAQ-Stufe (A–F) von `saq_ll_geschw` (`_saq_verteilung()` in
`auswertung_dialog.py`). Das Ergebnis wird als Tabelle (Zeilen = SAQ-Stufe +
Gesamtzeile, Spalten = Netzzustände nebeneinander) im Dialog angezeigt und
kann per Klick als CSV exportiert werden (Python-Standardbibliothek `csv`).

**Nicht umgesetzt** (bewusst, siehe Abschnitt 1): Auswertung nach
Umwegfaktor (`saq_umwegfk`) und Facettierung nach VFS (waren Teil der
entfernten Variante, aber nicht Teil dieser Anforderung). Die Seite ist
bewusst so angelegt, dass sie um weitere Auswertungsarten ergänzt werden
kann, sobald sie gebraucht werden.

#### 5.7.1 Netzbezogene Kennzahlen (OSM-Kantenattribute, Basisvariante)

Ergänzt die Auswertungsseite um eine zweite, netzbezogene Auswertung
(Kapitel 7.1.2 ff. der Dissertation, ursprünglich als "nicht Teil dieses
Tools" abgegrenzt — jetzt in einer bewusst unoptimierten Erstversion
umgesetzt). Grundidee: Ergebniszeilen führen bereits das Feld
`osm_way_ids` (JSON-Liste der befahrenen OSM-Way-IDs, siehe 6.4/6.5). Diese
werden mit einer separat geladenen, extern aus Postgres exportierten
CSV-Datei mit Kantenattributen verschnitten (Spalten in der aktuellen
Testdatei `osm_network.csv`: `osm_id`, `geom_25832`, `nutzart`, `einwohner`,
`einwohner_laermpunkte`, `angebaut_sensibel`, `unfall_lkw`,
`luft_messstelle`, `len_m` — die Spaltenauswahl in der GUI ist aber nicht auf
diese Namen festgelegt).

Ablauf (`_netzzustand_way_ids()`, `_read_netzattribute()`,
`_spalten_modus()`, `_aggregiere_spalte()`, `_laenge_kennzahlen()` in
`auswertung_dialog.py`):

1. Aus dem bereits geladenen Ergebnis-Layer wird je Netzzustand die
   **Vereinigungsmenge** der befahrenen Way-IDs gebildet (nicht die Summe
   über alle Zeilen) — eine mehrfach befahrene Kante zählt netzbezogen nur
   einmal.
2. Die CSV wird vollständig in ein Dict `way_id -> {Spalte: Wert}`
   eingelesen (Way-ID-Spalte frei wählbar in der GUI, nicht auf `osm_id`
   festgelegt).
3. **Länge Gesamtnetz / Länge sensibles Netz** (km): dedizierte Kennzahl,
   nicht Teil der generischen Spaltenauswahl. Längen-Spalte (Meter, z. B.
   `len_m`) und optionale Sensibel-Flag-Spalte (z. B. `angebaut_sensibel`,
   Wahr-Werte: `true`/`t`/`1`/`yes`/`ja`, case-insensitiv) werden über eigene
   Dropdowns gewählt (Default `len_m`/`angebaut_sensibel`, falls vorhanden).
   Je Netzzustand wird über die Way-ID-Menge aus Schritt 1 die Summe der
   Länge aller Kanten ("Gesamtnetz") sowie zusätzlich nur der Kanten mit
   gesetztem Sensibel-Flag ("sensibles Netz") gebildet.
4. Für die übrigen, per Checkliste ausgewählten Spalten wird je Spalte
   einmalig automatisch der Aggregations-Modus bestimmt: **Summe**, falls
   alle nicht-leeren Werte numerisch sind (z. B. `einwohner`), sonst
   **Anzahl** nicht-leerer Werte (z. B. für Flags wie `angebaut_sensibel`
   oder Textfelder wie `nutzart`).
5. Je Netzzustand wird der gewählte Aggregations-Modus auf die Attribute der
   in Schritt 1 ermittelten Way-ID-Menge angewendet.

**Bewusst nicht optimiert** (erste lokal lauffähige Version): kein Index auf
die Way-ID-Spalte, keine Vorfilterung auf tatsächlich benötigte IDs, keine
Nutzung der mitgelieferten Geometrie (`geom_25832` wird zwar mitgelesen,
aber nicht ausgewertet — Längen kommen aus der separaten `len_m`-Spalte,
nicht aus einer Geometrieberechnung). Für die aktuelle NRW-große Testdatei
(`osm_network.csv`, ca. 660.000 Zeilen) liegt das vollständige Einlesen bei
ca. 1,8 Sekunden — für einen einmaligen Schritt je Auswertungslauf
unkritisch. Bei Bedarf (deutlich größere Netze, häufigere Läufe) sind als
nächste Ausbaustufen dokumentiert: Filtern auf `NoGeometry`/nur benötigte
IDs, ein Attributindex auf die Way-ID-Spalte, oder eine direkte
PostgreSQL-Anbindung über QGIS' `postgres`-Provider statt des CSV-Umwegs.

#### 5.7.2 Netzsegmentierung (Kapitel 6.4.1, Abbildung 53 der Dissertation)

Erzeugt einen neuen Layer `netz_segmentiert` in der geladenen
Ergebnis-GeoPackage: je befahrener OSM-Kante und Netzzustand eine Zeile.
Orientiert sich methodisch an Kapitel 6.4.1 der Dissertation, die auf
PostgreSQL-Ebene die Routengeometrien an ihren Stützpunkten segmentiert,
jedes Segment über die `path details` (OSM-Way-ID) dem OSM-Netzgraphen
zuordnet, überlagernde Segmente je OSM-Kante zusammenfasst und dabei die
Anzahl der Verbindungen nach VFS und Verbindungsart als Attribut mitführt
(Abbildung 53).

Dieses Tool verzichtet auf den Segmentierungsschritt der Routengeometrie
selbst: statt die von GraphHopper gelieferte Liniengeometrie an
Stützpunkten zu zerlegen, wird direkt die bereits vorliegende Zuordnung
Route → befahrene OSM-Way-IDs (Feld `osm_way_ids`, siehe 5.7.1) genutzt und
die **Geometrie der jeweiligen OSM-Kante** unverändert aus dem OSM-Netzgraphen
übernommen (`geom_25832` in `osm_network.csv`) — methodisch gleichwertig,
da laut Dissertation die Segmentgeometrie ohnehin über die OSM-ID mit der
Geometrie des OSM-Netzgraphen verschnitten wird (nicht mit der ggf. leicht
abweichenden Routengeometrie, vgl. Abbildung 52).

Ablauf (`_netzzustand_kantendaten()`, `_parse_wkb_geometry()`,
`_schreibe_segmentiertes_netz()` in `auswertung_dialog.py`):

1. Aus dem geladenen `netz_ergebnis`-Layer wird je Netzzustand und OSM-Way-ID
   die Anzahl durchquerender Verbindungen gezählt — insgesamt sowie
   differenziert nach VFS (`anzahl_vfs_i` … `anzahl_vfs_iv`) und
   Verbindungsart (`anzahl_quell_ziel`, `anzahl_binnen`, `anzahl_durchgang`).
   Erfordert die Felder `vfs`, `verkehrsart` und `osm_way_ids` — nur in
   `netz_ergebnis` vorhanden, **nicht** in `routing_ergebnis`
   (Einzelverbindung kennt keine VFS, siehe 7.1 der ANLEITUNG.md).
2. Aus der Netzattribute-CSV (siehe 5.7.1) werden Geometrie- und
   Zusatzspalten gelesen: Way-ID-, Geometrie- (WKB-Hex, EPSG:25832) und die
   in der Checkliste ausgewählten Spalten (freie Auswahl, keine
   Namensvorgabe — deckt je nach Auswahl "OSM-Straßenklasse", "Art und
   Anzahl sensibler Nutzungen", "Luftschadstoffimmissionshotspots",
   "Unfallstellen", "Anzahl der Einwohner", "Anzahl der lärmbetroffenen
   Einwohner" aus Abbildung 53 ab).

   **EWKB-Sonderfall** (`_ewkb_zu_wkb()`/`_parse_wkb_geometry()` in
   `auswertung_dialog.py`): Ist die Geometriespalte per PostgreSQL
   `ST_AsEWKB()` (statt `ST_AsBinary()`) exportiert worden, enthält der
   Typ-Header ein gesetztes SRID-Flag (`0x20000000`) gefolgt von 4
   SRID-Bytes vor den eigentlichen Koordinatendaten (erkennbar am Header
   `0102000020...` statt `0102000000...` bei einem 2D-LineString). Sowohl
   `QgsGeometry.fromWkb()` als auch `ogr.CreateGeometryFromWkb()` lehnen
   dieses PostGIS-EWKB-Format nachweislich ab (verifiziert gegen QGIS 3.34.11s
   eigenes gebündeltes GDAL: `ERROR 6: Unsupported WKB type 536870914` = der
   SRID-geflaggte LineString-Typwert) — genau deshalb liest QGIS' eigene
   PostgreSQL-Anbindung bewusst per `ST_AsBinary()`. `_ewkb_zu_wkb()`
   entfernt das SRID-Flag und die SRID-Bytes daher vor dem Parsen,
   unabhängig davon, ob die Quelldatei EWKB oder bereits reines WKB enthält
   (Erkennung anhand des Flags, keine Annahme über das Quellformat).
   Anschließend wird das bereinigte WKB über `ogr.CreateGeometryFromWkb()` →
   `ExportToWkt()` → `QgsGeometry.fromWkt()` in eine QGIS-Geometrie
   überführt (zuverlässiger als `QgsGeometry.fromWkb()` direkt).

   **Umfeldnutzungs-Attribute** (automatisch, feste Spaltennamen,
   unabhängig von der Checkliste): sofern in der Netzattribute-CSV vorhanden,
   werden zusätzlich `angebaut_sensibel` (aus der gewählten Sensibel-Flag-
   Spalte, `_ist_wahr()` → `"Ja"`/`"Nein"`), `einwohner`,
   `einwohner_laermpunkte`, `unfall_lkw`, `luft_messstelle` (je
   `_umfeldnutzung_zahl()`: leer → `0`, numerisch → gerundeter int-Wert,
   sonst nicht-leerer, nicht-numerischer Wert → `1` als Vorhandensein-
   Zähler) sowie sechs `nutzart_*`-Flagspalten gelesen. Das Feld `nutzart`
   ist ein roher Postgres-Array-Literal-String (z. B.
   `{"Fläche gemischter Nutzung",Wohnbaufläche}` für mehrere, an der Kante
   anliegende ALKIS-Nutzungsarten); statt eines vollständigen
   Array-Parsers wird je der 6 bekannten Nutzungsarten aus
   `ALKIS_NUTZARTEN` (Duplikat der Namen aus `ALKIS_NUTZARTEN_FARBEN`,
   siehe 7.3) ein einfacher Substring-Test durchgeführt (kollisionsfrei, da
   kein Name Substring eines anderen ist) und als 0/1-Flag
   (`nutzart_industrie_gewerbeflaeche`, `nutzart_flaeche_gemischte_nutzung`,
   `nutzart_flaeche_besondere_praegung`, `nutzart_friedhof`,
   `nutzart_sport_freizeit_erholung`, `nutzart_wohnbauflaeche`) geschrieben.
   Fehlt eine der erwarteten CSV-Spalten, wird nur diese eine
   Umfeldnutzungs-Spalte übersprungen (`_umfeld_werte()` in
   `auswertung_dialog.py`).
3. Je Netzzustand und OSM-Way-ID wird eine `QgsFeature` mit der Geometrie der
   OSM-Kante sowie den gezählten und den zusätzlichen Attributen gebildet und
   in den neuen Layer geschrieben (`QgsVectorFileWriter` mit
   `actionOnExistingFile = CreateOrOverwriteLayer`, ersetzt den Layer bei
   erneutem Lauf, lässt andere Layer der GeoPackage unangetastet, Geometrietyp
   `LineString`). Jede Kante wird einzeln geschrieben (nicht als ein Batch),
   damit eine einzelne fehlerhafte Kante nicht den gesamten Schreibvorgang
   stillschweigend verwirft. Kanten ohne
   passende Geometrie in der CSV oder mit Schreibfehler werden übersprungen,
   die Anzahl (und ggf. der letzte Schreibfehler) wird im Erfolgsdialog
   gemeldet.
4. Nach dem Schreiben wird die Schreib-Verbindung geschlossen und der Layer
   **frisch von der Platte neu geöffnet** (`QgsVectorLayer` + `reloadData()`),
   statt die Schreib-Verbindung weiterzuverwenden — vermeidet, dass QGIS eine
   veraltete Featureanzahl aus dem GPKG-internen `gpkg_ogr_contents`-Cache
   anzeigt. Die gemeldete Kantenzahl ist der tatsächliche Schreib-Zähler
   (`geschrieben`, Anzahl erfolgreicher `writer.addFeature()`-Aufrufe), nicht
   `frischer_layer.featureCount()` — Letzteres kann denselben GPKG-Cache
   veraltet/leer melden, obwohl die Daten korrekt geschrieben wurden. Bleibt der Layer trotzdem leer (0 Kanten geschrieben, aber
   Kanten übersprungen), deutet das auf eine Netzattribute-CSV hin, die nicht
   dasselbe Gebiet/Netz abdeckt wie die geladene Ergebnis-GeoPackage — der
   Dialog weist in diesem Fall explizit darauf hin.

**Attributschema des Ergebnislayers `netz_segmentiert`:**

| Feld | Typ | Bedeutung |
|---|---|---|
| `netzzustand` | String | `Nullfall` bzw. `Planfall (Ziel SAQ <X>)` |
| `osm_id` | Integer64 | OSM-Way-ID der Netzkante |
| `vfs` | String | Netzhierarchie der Kante: ranghöchste VFS-Stufe (I vor II vor III vor IV), die auf der Kante liegt (`_dominante_vfs()`, Kapitel 6.4.1/Abbildung 54: "Die Netzhierarchie ergibt sich aus der höchstrangigen Verbindung, die auf einer Netzkante liegt") |
| `anzahl_verbindungen` | Integer | Anzahl Verbindungen, die über diese Kante verlaufen |
| `anzahl_vfs_i` … `anzahl_vfs_iv` | Integer | Anzahl der Verbindungen je VFS |
| `anzahl_quell_ziel`, `anzahl_binnen`, `anzahl_durchgang` | Integer | Anzahl der Verbindungen je Verbindungsart |
| `angebaut_sensibel` *(falls Sensibel-Flag-Spalte gewählt)* | String | `"Ja"`/`"Nein"`, aus der gewählten Sensibel-Flag-Spalte (`_ist_wahr()`) |
| `einwohner`, `einwohner_laermpunkte`, `unfall_lkw`, `luft_messstelle` *(je falls Spalte in CSV vorhanden)* | Integer | Wert aus der gleichnamigen CSV-Spalte (`_umfeldnutzung_zahl()`) |
| `nutzart_industrie_gewerbeflaeche`, `nutzart_flaeche_gemischte_nutzung`, `nutzart_flaeche_besondere_praegung`, `nutzart_friedhof`, `nutzart_sport_freizeit_erholung`, `nutzart_wohnbauflaeche` *(falls `nutzart`-Spalte in CSV vorhanden)* | Integer (0/1) | Ob die jeweilige ALKIS-Nutzungsart im `nutzart`-Feld der Kante vorkommt |
| *(frei gewählte Zusatzspalten)* | String | unverändert aus der Netzattribute-CSV übernommen |
| Geometrie | LineString, EPSG:25832 | aus dem OSM-Netzgraphen (`geom_25832`) |

**Darstellung:** Der Layer erhält automatisch dieselbe Symbolisierung wie die
Netzbildungs-Ergebnislayer im Hauptdialog (`_style_segmentiert_layer()`,
spiegelt `_style_result_layer()`/`VFS_LINE_WIDTH`/`VFS_LINE_FARBEN` in
`lkw_netzplanung_dialog.py`, siehe 7.1): Linienbreite nach `vfs` gestaffelt
(VFS I am dicksten mit 2,4 mm bis IV am dünnsten mit 0,4 mm), VFS I–III
schwarz, VFS IV zusätzlich farblich abgesetzt in Blau (`#1f78b4`).

**Bekannte Einschränkung:** Ist die GeoPackage-Datei bereits mit Layern
(`netz_ergebnis` o. Ä.) im QGIS-Projekt geöffnet, kann das Schreiben des
neuen Layers durch eine bestehende Dateisperre fehlschlagen — betroffene
Layer vorher aus dem Projekt entfernen oder QGIS-Projekt neu laden.

## 6. Datenmodell

### 6.1 Eingabe: Zentralitäten-Layer (Netzbildungsmodus)

Punkt-Layer, EPSG beliebig (wird intern nach EPSG:4326 transformiert).

| Feld | Typ | Pflicht | Wertebereich |
|---|---|---|---|
| `id` | Integer | nein (Fallback: Zeilenindex) | frei |
| `name` | String | nein | frei |
| `hierarchiestufe` | String | **ja** | `A`, `B`, `C`, `D` |

### 6.2 Eingabe: Anbindungspunkte-Layer (Netzbildungsmodus)

Punkt-Layer, EPSG beliebig.

| Feld | Typ | Pflicht | Wertebereich |
|---|---|---|---|
| `id` | Integer | nein (Fallback: Zeilenindex) | frei |
| `name` | String | nein | frei |
| `strassenklasse` | String | **ja** | `Bundesstrasse`, `Landesstrasse`, `Kreisstrasse`, `Sonstige_HVS` |

Beide Layer können über den Dialog-Button „Neue Eingabe-Layer erstellen…" mit
korrektem Schema (inkl. Dropdown-Wertelisten im QGIS-Attributformular) neu
angelegt werden, oder über „Laden…" aus einer früheren Sitzung (beliebiger
Dateiname/-ort) wiederverwendet werden.

**Darstellung:** Beide Layer erhalten automatisch (bei Neuanlage wie beim
Laden) eine kategorisierte Symbolisierung nach `hierarchiestufe` bzw.
`strassenklasse` — Zentralitäten als schwarze Dreiecke, Anbindungspunkte als
schwarze Vierecke, je Kategorie in der Größe gestaffelt (A/Bundesstraße am
größten bis D/Sonstige HVS am kleinsten;
`HIERARCHIESTUFE_MARKER`/`STRASSENKLASSE_MARKER` in
`lkw_netzplanung_dialog.py`). Bei Neuanlage wird dies als QML-Stildatei
neben der GeoPackage-Datei gespeichert.

**Anzeige- vs. Speicherwert bei `strassenklasse`:** Feldname und gespeicherte
Werte (`Bundesstrasse`, `Landesstrasse`, `Kreisstrasse`, `Sonstige_HVS`) sind
bewusst ASCII, damit bereits digitalisierte Daten aus früheren Sitzungen
kompatibel bleiben. Im QGIS-Attributformular (ValueMap-Dropdown) und in der
Layer-Legende zeigt das Tool stattdessen die korrekt geschriebenen Bezeichnungen
mit ß an ("Bundesstraße", "Landesstraße", "Kreisstraße", "Sonstige HVS") —
siehe `STRASSENKLASSE_ANZEIGE` in `lkw_netzplanung_dialog.py`. Wer die Datei
direkt (SQL, Python, Attributtabelle-Werte-Export) verwendet, sieht weiterhin
die ASCII-Schreibweise.

### 6.3 Ausgabe: Einzelverbindung (`routing_ergebnis`)

Eine Zeile je Iterationsschritt (1 Zeile bei Nullfall, 2 Zeilen bei Planfall:
Nullfall + akzeptierter Planfall).

**Ergebnisse bleiben über mehrere Läufe hinweg erhalten:** Existiert die
Ausgabedatei/der Ausgabe-Layer bereits, werden neue Zeilen **angehängt**
(`to_file(..., mode="a")`) statt die Datei zu überschreiben, und `relation_id`
wird automatisch ab dem bisherigen Maximum fortgesetzt (siehe
`resolve_write_mode_and_next_relation_id()` in `graphhopper_routing.py`). So
lassen sich z. B. mehrere Einzelverbindungen nacheinander in dieselbe Datei
rechnen und dort gesammelt vergleichen. Über den Dialog-Button „Ausgabedatei
löschen…" kann die Datei gezielt (mit Bestätigungsabfrage) zurückgesetzt werden.

| Spalte | Beschreibung |
|---|---|
| `relation_id` | Bei neuer Datei 1, sonst automatisch fortlaufend ab dem bisherigen Maximum in der Datei |
| `berechnet_am` | Zeitstempel (ISO 8601, sekundengenau) des Laufs, der diese Zeile erzeugt hat |
| `iterationsschritt` | `nullfall` oder `planfall` |
| `gamma` | Gamma-Wert der ausgegebenen Route |
| `distance_km`, `distance_m` | Routenlänge |
| `time_min` | Fahrzeit in Minuten |
| `weight` | GraphHopper-interner Gewichtungswert |
| `ascend`, `descend` | Höhenmeter |
| `ll_km` | Luftlinienentfernung |
| `ll_geschw` | Streckenbezogene Geschwindigkeit (`ll_km / time_h`) |
| `umwegfk` | Umwegfaktor (`distance_km / ll_km`) |
| `saq_ll_geschw`, `saq_umwegfk` | SAQ-Stufen (A–F) |
| `nullfall_bewertung` | `saq_ll_geschw` des Nullfalls (Referenzwert, auch in der Nullfall-Zeile selbst) |
| `osm_way_ids` | JSON-Liste der durchfahrenen OSM-Way-IDs |
| `geometry` | LineString, EPSG:4326 |

### 6.4 Ausgabe: Netzbildung (`netz_ergebnis`)

**Eigenständiges, bewusst reduziertes Schema** — trotz gemeinsamer
Anhänge-Semantik (Ergebnisse bleiben über mehrere Läufe erhalten, siehe 6.3)
**nicht** identisch mit `routing_ergebnis`. Enthält nur die Felder, die für
die Netzbildung tatsächlich gebraucht werden; `berechnet_am`, `von_typ`/
`bis_typ`, `hierarchiestufe`, `strassenklasse`, `gamma`, `distance_m`,
`time_min`, `weight`, `ascend`/`descend`, `ll_km` und `nullfall_bewertung`
sind hier bewusst **nicht** enthalten (in `routing_ergebnis` weiterhin
vorhanden, siehe 6.3).

| Spalte | Beschreibung |
|---|---|
| `id` | Bei neuer Datei 1, sonst automatisch fortlaufend ab dem bisherigen Maximum in der Datei (Pendant zu `relation_id` in 6.3, hier umbenannt) |
| `vfs` | `I`–`IV`, siehe 5.5 |
| `verkehrsart` | `quell_ziel`, `binnen` oder `durchgang` (siehe 5.5) |
| `von_id` | ID des Startpunkts der Relation (Zentralität oder Anbindungspunkt) |
| `bis_id` | ID des Zielpunkts der Relation |
| `von_name` | Name des Startpunkts (leer, falls im Eingabe-Layer nicht gesetzt) |
| `bis_name` | Name des Zielpunkts |
| `distance_km` | Routenlänge |
| `vorgabe_saq_iterationsschritt` | Zusammengefasster Netzzustand dieser Zeile: `nullfall` oder `planfall_a`…`planfall_f` (Kleinbuchstabe der jeweiligen Ziel-SAQ). Ersetzt die in `routing_ergebnis` getrennten Felder `iterationsschritt`+`vorgabe_saq`. |
| `netzanpassung` | Leer bei normaler Berechnung, sonst eine je Lauf eindeutige Bezeichnung — kennzeichnet Zeilen aus einem "Netz anpassen"-Lauf (Kapitel 6.4.3, siehe 6.4.1a). Standard `angepasst` (CLI ohne `--netzanpassung_label`); die GUI setzt stattdessen `angepasst: <Bezeichnung>` bei manueller Eingabe bzw. `angepasst 1`, `angepasst 2`, … fortlaufend nummeriert, damit mehrere Anpassungsläufe in derselben Ausgabedatei nicht vermischt werden. Immer Teil des Schemas, auch ohne Netzanpassung (siehe Migrationshinweis unten). |
| `ll_geschw` | Streckenbezogene Geschwindigkeit (`ll_km / time_h`) |
| `umwegfk` | Umwegfaktor (`distance_km / ll_km`) |
| `saq_ll_geschw` | SAQ-Stufe (A–F) nach Geschwindigkeit — maßgeblich für den Planfall-Abbruch |
| `saq_umwegfk` | SAQ-Stufe (A–F) nach Umwegfaktor (informativ) |
| `osm_way_ids` | JSON-Liste der durchfahrenen OSM-Way-IDs |
| `geometry` | LineString, EPSG:4326 |

Feld-Reihenfolge bewusst so gewählt, dass zusammengehörige von/bis-Attribute
paarweise aufeinanderfolgen (`von_id`/`bis_id`, dann `von_name`/`bis_name`),
statt nach Seite gruppiert zu sein.

`id` siehe 5.5.4 (durchgehende Nummerierung über alle aktivierten
Verkehrsarten in der Reihenfolge Quell-/Ziel → Binnen → Durchgang;
`resolve_write_mode_and_next_relation_id()` wird für dieses Schema mit
`id_field="id"` aufgerufen).

**Darstellung:** Ergebnis-Layer aus `netz_ergebnis` erhalten automatisch eine
nach `vfs` kategorisierte Liniensymbolisierung mit deutlicher Größen- **und**
Farbabstufung: VFS I am dicksten (2,4 mm) über II (1,5 mm) und III (0,9 mm)
bis IV am dünnsten (0,4 mm) — I bis III in derselben schwarzen Farbe
(`ERGEBNIS_LINIENFARBE`, `#000000`), VFS IV zusätzlich farblich abgehoben in
Blau (`#1f78b4`), damit die niedrigste VFS-Stufe nicht nur über die
(dünne, leicht zu übersehende) Linienbreite erkennbar ist
(`VFS_LINE_WIDTH`/`VFS_LINE_FARBEN` in `lkw_netzplanung_dialog.py`). Diese
Zuweisung passiert jedes Mal frisch beim Laden, eine manuell angepasste
Symbolisierung wird beim nächsten Lauf also überschrieben.

**Netzzustände als separate Layer:** Bei der Netzbildung wird nach jedem Lauf
nicht ein einzelner, alle Zeilen umfassender Layer geladen, sondern je
vorkommender Kombination aus `vorgabe_saq_iterationsschritt` **und**
`netzanpassung` ein eigener QGIS-Layer mit passendem `subsetString`-Filter
(z. B. `"Nullfall"`, `"Planfall (Ziel SAQ C)"`, bei Netzanpassung zusätzlich
`"Nullfall (angepasst)"`), gebündelt in einer gemeinsamen Layer-Gruppe
`<Dateiname> — Netzzustände (<Uhrzeit>)` (`_load_netzbildung_result_layers()`
+ `_distinct_netzzustand_kombinationen()` in `lkw_netzplanung_dialog.py`). So
lassen sich einzelne Netzzustände in QGIS unabhängig ein-/ausblenden statt sie
nur gemeinsam als eine große, gemischte Darstellung zu sehen — und
insbesondere ein angepasster Netzzustand direkt neben dem unveränderten
vergleichen. Eine bei einem erneuten Lauf leer gewordene Gruppe eines
vorherigen Laufs wird automatisch aus dem Layerbaum entfernt.

### 6.4.1a Netz anpassen: Sperren/Verändern einzelner OSM-Kanten (Kapitel 6.4.3)

Bildet Kapitel 6.4.3 der Dissertation nach: einzelne OSM-Netzkanten
(identifiziert über ihre OSM-Way-ID) werden über zusätzliche Regeln in einem
erweiterten GraphHopper Custom Model gesperrt oder in Widerstand/Geschwindigkeit
verändert, und alle Relationen der aktuell konfigurierten Verflechtungsmatrix
werden damit erneut umgelegt — ein zusätzlicher, mit dem ursprünglichen
Netzzustand vergleichbarer Netzzustand entsteht (kein Dauerzustand, wirkt nur
auf diesen einen Lauf). Aktuell nur für den Netzbildungs-Modus umgesetzt.

**Drei verständliche Aktionen** in der GUI (kein GraphHopper-Jargon), pro
Regelzeile auf mehrere kommagetrennte OSM-Way-IDs gleichzeitig anwendbar:

| GUI-Aktion | Intern (Custom Model) | Bemerkung |
|---|---|---|
| Sperren | `priority multiply_by 0.01` (`NETZANPASSUNG_SPERR_FAKTOR`) | bewusst nicht 0, damit dennoch eine Route gefunden wird (Empfehlung so aus der Dissertation) |
| Geschwindigkeit begrenzen auf … km/h | `speed limit_to <Wert>` | Wert > 0 erforderlich |
| Priorität ändern (Faktor 0–1) | `priority multiply_by <Wert>` | Wert zwischen 0 und 1 |

Mehrere OSM-Way-IDs einer Regel werden als `||`-verknüpfte Bedingung
zusammengefasst (`osm_way_id == 123 || osm_way_id == 456`,
`_osm_id_bedingung()` in `core/graphhopper_routing.py`), mehrere Regelzeilen
mit unterschiedlichen Aktionen sind in einem Lauf mischbar.

**Custom-Model-Erweiterung** (`build_custom_model()` in
`core/graphhopper_routing.py`): neuer optionaler Parameter
`netzanpassung_regeln` (Default `None`, kein Verhaltensunterschied ohne
Angabe — bestehende Aufrufe bleiben unverändert kompatibel). Die bestehende
gamma-gesteuerte `sensitive_condition`-Regel bleibt unverändert der erste
`priority`-Eintrag; Netzanpassungs-Regeln werden als weitere, unabhängige
Einträge unter `priority`/`speed` angehängt. `query_and_score()` liest die
Regeln defensiv per `getattr(args, "netzanpassung_regeln", None)`, damit die
(noch unveränderte) Einzelverbindungs-CLI ohne Anpassung weiterläuft.

**Datenfluss** (`core/netzbildung_batch.py`): Die GUI schreibt die validierte
Regeltabelle als temporäre JSON-Datei (Liste von `{"osm_ids": [int, ...],
"aktion": str, "wert": float|null}`) und übergibt den Pfad per neuem
CLI-Argument `--netzanpassung_regeln` (siehe 8.2). `load_netzanpassung_regeln()`
liest und validiert diese Datei (`ValueError` mit verständlicher Meldung bei
jedem Verstoß; `None`/kein Pfad → `[]`, kein Fehler). Jede Ergebniszeile
bekommt `netzanpassung = <Label>` (sonst `""`), wobei `<Label>` aus dem
optionalen CLI-Argument `--netzanpassung_label` kommt (Default `"angepasst"`,
wirkungslos ohne `--netzanpassung_regeln`) — die GUI befüllt dieses Argument
mit `"angepasst: <Bezeichnung>"` bei manueller Eingabe im Netzanpassung-Fenster
bzw. mit `"angepasst <n>"` (fortlaufend, ermittelt über die Anzahl bereits in
der Ausgabedatei vorhandener distinkter `netzanpassung`-Werte,
`_bestehende_netzanpassung_werte()` in `lkw_netzplanung_dialog.py`), damit
mehrere Anpassungsläufe in derselben Datei eindeutig identifizierbar bleiben.

**Schema-Migration (bewusst einfach gehalten):** Da `netzanpassung` ab sofort
immer Teil des Schemas ist, prüft `netzbildung_batch.run()` vor einem
Append-Lauf (`write_mode == "a"`), ob die bestehende Ausgabedatei diese Spalte
bereits hat. Fehlt sie (Ausgabedatei aus einer Version vor Einführung dieses
Features), bricht der Lauf mit einer klaren Fehlermeldung ab (Verweis auf
"Ausgabedatei löschen…" bzw. einen neuen Pfad) — **keine** automatische
Schema-Migration/`ALTER TABLE`.

**GUI:** analog zur Auswertungsseite (7.1) als **eigenes Fenster** umgesetzt
(`NetzanpassungDialog` in `netzanpassung_dialog.py`), statt den
Berechnungsdialog mit der Regeltabelle zu überladen. Im Hauptdialog gibt es
dafür nur einen Button „Netz anpassen…" (`_build_netzanpassung_row()` in
`lkw_netzplanung_dialog.py`, nur im Netzbildungs-Modus sichtbar), der das
Fenster öffnet/wiederverwendet (`_on_open_netzanpassung()`,
`self._netzanpassung_dialog`).

Das Fenster selbst enthält nur die Regeltabelle (`QTableWidget`, Spalten
OSM-Way-IDs/Aktion/Wert), Zeilen hinzufügen/entfernen, Speichern/Laden als CSV
(`osm_ids,aktion,wert`) sowie den Button "Netz anpassen" darin — es kennt
weder Layer-Auswahl noch Berechnungsart o. Ä. Bei Klick validiert es die
Regeln lokal und ruft einen beim Erzeugen übergebenen Callback
(`on_netz_anpassen`) im Hauptdialog auf. Der Hauptdialog (`_start_netzanpassung()`)
baut daraus denselben Netzbildungs-Aufruf wie "Berechnen" — dieselben
Einstellungen (Layer, Verkehrsarten, Berechnungsart, Ziel-SAQ, Ausgabedatei)
über `_validate_common_inputs()`/`_collect_common_args()` (aus
`_on_run_clicked()` herausgezogen und für beide Buttons gemeinsam genutzt) —
und hängt die Regeln als temporäre JSON-Datei an. Das Fenster wird während
eines laufenden Prozesses über `set_busy()` gesperrt (auch bei einem
parallel gestarteten normalen "Berechnen"-Lauf), damit kein zweiter Lauf
gleichzeitig gestartet werden kann.

## 7. GUI-Referenz (Dialog)

| Bedienelement | Pflicht | Default | Wirkung |
|---|---|---|---|
| Modus | ja | Einzelverbindung | Einzelverbindung / Netzbildung |
| „SEVAS Lkw-Restriktionen (WFS) einblenden" | – | aus | Checkbox, siehe 7.2 |
| „ALKIS tatsächliche Nutzung (WFS) einblenden" | – | aus | Checkbox, siehe 7.3 |
| Startpunkt / Zielpunkt | ja (nur Einzelverbindung) | 7.213109/51.271295 → 7.150453/51.228585 | Direkteingabe oder Kartenklick; beide Punkte werden live als Kartenlayer „Start-/Zielpunkt (Einzelverbindung)" angezeigt (grünes X = Start, rotes X = Ziel) und bei jeder Änderung (Texteingabe oder Kartenklick) ersetzt, siehe `_update_punkte_layer()` |
| Zentralitäten-/Anbindungspunkte-Layer | ja (nur Netzbildung) | – | Auswahl geladener Punkt-Layer, „Laden…" oder „Neue Eingabe-Layer erstellen…" |
| Verkehrsarten (Quell-/Ziel, Binnen, Durchgang) | mind. 1 aktiv (nur Netzbildung) | alle 3 aktiv | Checkboxen, steuern welche Teile der Verflechtungsmatrix gebildet werden (siehe 5.5) |
| „Verflechtungsmatrix anzeigen" | – (nur Netzbildung) | – | Zeigt Luftlinien der aktuellen Relationsauswahl als Kartenlayer, ohne zu routen (siehe 5.6) |
| „Netz anpassen…" | – (nur Netzbildung) | – | Öffnet das separate Netzanpassung-Fenster (`NetzanpassungDialog`, siehe 6.4.1a/7.1a). Vorbelegt mit keinen Regeln, kann aber per „Regeln laden…" eine zuvor gespeicherte Regeltabelle laden. |
| Berechnungsart | ja | Planfall | Nullfall / Planfall |
| Ziel-SAQ | ja (nur Planfall, sonst ausgegraut) | C | A–F |
| Fahrzeugprofil | ja | `truck_40t` | `car`, `truck_12t`, `truck_26t`, `truck_40t`, `truck_40t_real_speed`, `truck_custom` (aus `config_final.yml` des GraphHopper-Servers) |
| GraphHopper-Server-URL | ja | `http://localhost:8988` | – |
| Start-Gamma, Gamma-Schrittweite | nein (erweitert) | 0.001 / 0.01 | siehe 5.2 |
| Pfad zu `graphhopper_routing.py` | ja (erweitert) | automatisch ermittelt relativ zum Plugin-Ort | `netzbildung_batch.py` wird im selben Ordner erwartet |
| Python-Interpreter | ja (erweitert) | – (muss gesetzt werden), wird gemerkt | venv/conda mit `requirements.txt`-Paketen |
| Ausgabe-GeoPackage | ja | – | Zielpfad `.gpkg`; bestehende Ergebnisse werden bei erneutem Lauf ergänzt statt überschrieben (siehe 6.3). Bei Netzbildung wird je Netzzustand ein eigener Layer geladen (siehe 6.4), bei Einzelverbindung ein einzelner Layer (siehe 7.1). |
| „Ausgabedatei löschen…" | – | – | Löscht die gewählte Ausgabedatei nach Bestätigung unwiderruflich (z. B. um gesammelte Ergebnisse zurückzusetzen) und entfernt einen daraus zuvor geladenen Layer aus dem Projekt |
| „Auswertung öffnen…" | – | – | Öffnet die Auswertungsseite (`auswertung_dialog.py`, siehe unten). Vorbelegt mit dem aktuellen Ausgabepfad, kann aber auf jede beliebige Ergebnis-GeoPackage zeigen. |

### 7.1 Auswertungsseite (`AuswertungDialog` in `auswertung_dialog.py`)

Bewusst als **eigenes Fenster** umgesetzt statt als weiterer Reiter im
Berechnungsdialog, aber über einen **Button im Hauptfenster** erreichbar
(kein eigener Menü-/Toolbar-Eintrag): Berechnung und Auswertung sind zwei
getrennte Arbeitsschritte (Auswertung braucht nicht zwingend die gerade
berechnete Datei, sondern oft eine bereits vorher berechnete oder eine aus
einer früheren Sitzung), ein eigenes Fenster hält den Berechnungsdialog
dadurch kompakt und erlaubt, beide Fenster parallel offen zu halten. Die
einzige Instanz wird bei erneutem Öffnen wiederverwendet
(`self._auswertung_dialog` in `lkw_netzplanung_dialog.py`), nicht neu
erzeugt.

Läuft komplett in QGIS' eigenem Python (siehe 5.7) — kein Python-Interpreter-
Feld, kein `QProcess`, keine Protokoll-Ausgabe nötig.

| Bedienelement | Pflicht | Default | Wirkung |
|---|---|---|---|
| Ergebnis-GeoPackage | ja | – | Beliebige Ergebnisdatei (`routing_ergebnis`/`netz_ergebnis`) |
| „Verbindungsauswertung laden" | – | – | Liest die Datei, fragt bei mehreren Layern nach (Vorauswahl `netz_ergebnis`/`routing_ergebnis`), prüft auf die noetigen Felder, fuellt die SAQ-Tabelle und ermittelt zusaetzlich die je Netzzustand befahrenen `osm_way_ids` (Voraussetzung fuer die Netzattribute unten) |
| SAQ-Tabelle | – | – | Zeilen = SAQ-Stufe A–F + Gesamtzeile, Spalten = je Netzzustand ein Anzahl-/Anteil-Paar (siehe 5.7) |
| „Als CSV exportieren…" (SAQ-Tabelle) | – | – | Aktiv nach erfolgreichem Laden; schreibt exakt die angezeigte Tabelle als `.csv` (Modul `csv` aus der Python-Standardbibliothek) |
| Netzattribute: CSV-Datei | nein | – | Pfad zu einer OSM-Kantenattribut-CSV (siehe 5.7.1); Spaltenliste wird beim Setzen des Pfads automatisch eingelesen |
| Netzattribute: Way-ID-Spalte | ja (fuer Netzattribute) | `osm_id`, falls vorhanden | Dropdown mit allen Spalten der CSV |
| Netzattribute: Längen-Spalte | nein | `len_m`, falls vorhanden, sonst „(keine)" | Dropdown; aktiviert die dedizierten Zeilen „Länge Gesamtnetz"/„Länge sensibles Netz" (km, siehe 5.7.1) |
| Netzattribute: Sensibel-Flag-Spalte | nein | `angebaut_sensibel`, falls vorhanden, sonst „(keine)" | Dropdown; ohne Auswahl wird nur „Länge Gesamtnetz" berechnet, nicht „Länge sensibles Netz" |
| Netzattribute: Geometrie-Spalte | ja (für Netzsegmentierung) | `geom_25832`, falls vorhanden, sonst „(keine)" | Dropdown; WKB-Hex-Spalte (EPSG:25832), Voraussetzung für die Netzsegmentierung unten |
| Netzattribute: auszuwertende Spalten | mind. 1 Spalte **oder** Längen-Spalte gesetzt | keine vorausgewählt | Checkliste mit allen Spalten der CSV (generische Summe-/Anzahl-Auswertung, siehe 5.7.1; für die Netzsegmentierung zusätzlich als Attribute je Kante übernommen, siehe 5.7.2) |
| „Netzattribute berechnen" | – | – | Verschneidet wie in 5.7.1 beschrieben; erfordert eine zuvor geladene Verbindungsauswertung |
| Netz-Tabelle | – | – | Zeilen = „Anzahl Kanten (eindeutig)", ggf. „Länge Gesamtnetz (km)"/„Länge sensibles Netz (km)", + je ausgewählter Spalte eine Zeile (mit Modus `Summe`/`Anzahl` im Zeilentitel); Spalten = Netzzustände |
| „Als CSV exportieren…" (Netz-Tabelle) | – | – | Aktiv nach erfolgreicher Berechnung; schreibt die Netz-Tabelle als `.csv` |
| „Netz segmentieren und speichern…" | – | – | Erzeugt/ersetzt den Layer `netz_segmentiert` in der oben geladenen Ergebnis-GeoPackage (siehe 5.7.2). Nur aktiv sinnvoll für `netz_ergebnis`-Ergebnisse (Felder `vfs`/`verkehrsart` erforderlich); erfordert Way-ID- und Geometrie-Spalte |

**Ergebnis-Layer-Benennung (Einzelverbindung):** Nach erfolgreichem Lauf wird
der Ergebnis-Layer mit einem Namen aus Ausgabedateiname, Berechnungsart
(`Nullfall` bzw. `Planfall Ziel-<SAQ>`) und Uhrzeit benannt, z. B.
`meine_ausgabe — Planfall Ziel-C (14:32:07)`, statt eines fixen Namens — so
bleiben mehrere Läufe im QGIS-Projekt unterscheidbar.

**Ergebnis-Layer-Benennung (Netzbildung):** Hier wird stattdessen je in
`netz_ergebnis` vorkommendem Netzzustand (`vorgabe_saq_iterationsschritt`,
siehe 6.4) ein eigener Layer geladen — benannt nach dem Netzzustand selbst
(`Nullfall`, `Planfall (Ziel SAQ C)`, …) — und in einer gemeinsamen Layer-Gruppe
`<Dateiname> — Netzzustände (<Uhrzeit>)` gebündelt, statt einen einzelnen,
alle Zeilen mischenden Layer zu erzeugen (siehe 6.4).

In beiden Modi gilt: Wird erneut auf **dieselbe** Ausgabedatei gerechnet, gibt
der Dialog zuvor daraus geladene Layer-Referenzen bereits **vor** dem Start
des Kern-Skripts frei (sonst schlägt das Überschreiben der Datei durch eine
bestehende QGIS-Dateisperre fehl) und ersetzt die alten Layer (bzw. bei
Netzbildung: die gesamte Netzzustände-Gruppe inkl. einer dadurch leer
gewordenen Vorgänger-Gruppe) im Projekt durch die neuen, statt sie zusätzlich
anzulegen.

**Start-/Zielpunkt-Layer (Einzelverbindung):** Sobald gültige Koordinaten in
den Feldern Startpunkt/Zielpunkt stehen, werden beide als Kartenlayer
„Start-/Zielpunkt (Einzelverbindung)" angezeigt (grünes X = Start, rotes
X = Ziel, kategorisierter Renderer nach Feld `rolle`). Der Layer wird bei
jeder Änderung — Kartenklick **oder** manuelle Texteingabe (`editingFinished`)
— per `_update_punkte_layer()` komplett neu aufgebaut und ersetzt den vorherigen,
sodass immer nur die aktuell gewählten Punkte sichtbar sind.

### 7.1a Netzanpassung-Fenster (`NetzanpassungDialog` in `netzanpassung_dialog.py`)

Wie die Auswertungsseite (7.1) bewusst als **eigenes Fenster** umgesetzt, über
einen **Button „Netz anpassen…" im Hauptfenster** erreichbar (kein eigener
Menü-/Toolbar-Eintrag, nur im Netzbildungs-Modus sichtbar). Die einzige
Instanz wird bei erneutem Öffnen wiederverwendet (`self._netzanpassung_dialog`
in `lkw_netzplanung_dialog.py`).

Das Fenster kennt nur die Regeltabelle, nicht die Layer-/Berechnungs-
Einstellungen des Hauptfensters — bei Klick auf seinen eigenen „Netz
anpassen"-Button validiert es lokal und ruft einen bei der Erzeugung
übergebenen Callback im Hauptfenster auf, der die eigentliche Berechnung mit
den dort aktuell gültigen Einstellungen startet (siehe 6.4.1a).

| Bedienelement | Pflicht | Default | Wirkung |
|---|---|---|---|
| Regeltabelle (OSM-Way-IDs/Aktion/Wert) | mind. 1 gültige Regel | leer (1 Startzeile) | Zeilen mit kommagetrennten OSM-Way-IDs, Aktions-Dropdown (Sperren/Geschwindigkeit begrenzen/Priorität ändern), Wert-Feld (nur bei den beiden letzteren aktiv) |
| „+ Regel hinzufügen" / „– Regel entfernen" | – | – | Zeile hinzufügen/entfernen |
| „Regeln speichern…" / „Regeln laden…" | – | – | Regeltabelle als CSV (`osm_ids,aktion,wert`) sichern/wiederverwenden |
| „Bezeichnung (optional)" | – | leer | Macht den Lauf im `netzanpassung`-Feld eindeutig identifizierbar: bei Eingabe `angepasst: <Bezeichnung>`, sonst automatisch fortlaufend nummeriert `angepasst <n>` (siehe 6.4.1a) |
| „Netz anpassen" (im Fenster) | – | – | Validiert die Tabelle und ruft den Callback im Hauptfenster auf; während eines laufenden Prozesses über `set_busy(True)` gesperrt |

### 7.2 SEVAS-Referenzlayer (Lkw-Restriktionen, WFS)

Checkbox „SEVAS Lkw-Restriktionen (WFS) einblenden" lädt die amtlichen
Lkw-Restriktionssegmente des SEVAS-Dienstes (Land NRW) als Vergleichslayer:

```
Dienst:    https://sevas.nrw.de/osm/sevas (WFS 2.0.0)
FeatureType: ms:restriktionen_segmente ("Segmente der Restriktionen")
```

URI (`_on_toggle_sevas_layer()` in `lkw_netzplanung_dialog.py`):

```
pagingEnabled='true' preferCoordinatesForWfsT11='false'
restrictToRequestBBOX='1' srsname='EPSG:4326'
typename='ms:restriktionen_segmente'
url='https://sevas.nrw.de/osm/sevas' version='2.0.0'
```

Verhalten: Erstes Aktivieren lädt den Layer per WFS (echter Netzwerkabruf,
zum Testzeitpunkt 33.755 Segmente); die Checkbox schaltet danach nur noch die
**Sichtbarkeit** des bereits geladenen Layers um (`QgsLayerTreeLayer.
setItemVisibilityChecked()`), kein erneuter WFS-Request bei jedem Umschalten.
Entfernt der Nutzer den Layer manuell aus dem Projekt (z. B. über die
Legende), wird die Checkbox über das Signal `QgsProject.layersWillBeRemoved`
automatisch zurückgesetzt.

Darstellung: einheitliche, kräftige Signalfarbe Rot (`SEVAS_FARBE = "#ff0000"`),
bewusst ausschließlich für SEVAS-Restriktionen reserviert — keine andere
Darstellung im Tool (Verflechtungsmatrix-Vorschau, VFS-Symbolisierung) verwendet
dieselbe Farbe, damit Rot im Kartenbild eindeutig "amtliche Lkw-Restriktion"
bedeutet.

Der Dienst deckt nur Nordrhein-Westfalen ab; außerhalb NRW liefert die Abfrage
keine oder keine sinnvollen Ergebnisse. Andere Feature-Types desselben WFS
(Vorrangrouten, Umwelt-/Tempozonen, Schilder/Aufstellvorrichtungen) sind
bewusst nicht eingebunden, da nur die Restriktionen explizit angefragt wurden.

### 7.3 ALKIS-Referenzlayer (tatsächliche Nutzung, WFS)

Checkbox „ALKIS tatsächliche Nutzung (WFS) einblenden" lädt die tatsächliche
Bodennutzung aus dem ALKIS-Vereinfacht-WFS des Landes NRW als Vergleichslayer,
gefiltert auf die 1. Gliederungsebene (keine weitere Untergliederung):

```
Dienst:      https://www.wfs.nrw.de/geobasis/wfs_nw_alkis_vereinfacht (WFS 2.0.0)
FeatureType: ave:Nutzung
Attribut:    nutzart
```

Filter (`nutzart` = einer von sechs Werten, per `setSubsetString()`,
`ALKIS_NUTZARTEN_FARBEN` in `lkw_netzplanung_dialog.py`). Die vier
"rein sensiblen" Nutzungsarten entsprechen den tatsächlich im Attribut
`nutzart` des OSM-Netzgraphen (`osm_network.csv`, siehe 5.7.1) vorkommenden
Werten — dort gehen sie in die Berechnung von `angebaut_sensibel` ein. Zwei
weitere Nutzungsarten dienen zugleich als Verkehrserzeuger (Zentralitäten der
Hierarchiestufen bei der Netzbildung, siehe `core/relations.py`). Alle sechs
sind nach der Viridis-Farbskala eingefärbt (6 gleichmäßig verteilte
Stützstellen, kräftiger Kontrast statt der ursprünglich zu blassen
Violetttöne einer früheren Version); die beiden Verkehrserzeuger-Nutzungsarten
liegen am dunklen Ende der Skala, die rein sensiblen am hellen Ende:

| `nutzart`-Wert | Farbe (Viridis) | Rolle |
|---|---|---|
| `Industrie- und Gewerbefläche` | `#440154` (dunkelviolett) | Verkehrserzeuger + sensibel |
| `Fläche gemischter Nutzung` | `#414487` (blauviolett) | Verkehrserzeuger + sensibel (Mischbaufläche) |
| `Fläche besonderer funktionaler Prägung` | `#2a788e` (blaugrün) | rein sensibel |
| `Friedhof` | `#22a884` (grün) | rein sensibel |
| `Sport-, Freizeit- und Erholungsfläche` | `#7ad151` (hellgrün) | rein sensibel |
| `Wohnbaufläche` | `#fde725` (gelb) | rein sensibel |

Verhalten identisch zum SEVAS-Layer (7.2): erstes Aktivieren lädt per WFS,
danach nur noch Sichtbarkeits-Umschaltung, automatisches Zurücksetzen der
Checkbox bei manuellem Entfernen des Layers. Darstellung: kategorisierte
Flächensymbolisierung nach `nutzart`, halbtransparent, damit darunterliegende
Ergebnis-Routen sichtbar bleiben. Deckt ebenfalls nur Nordrhein-Westfalen ab.

**Flächenbezeichnung ab 1:300:** Enthält der Layer ein Feld `bez`
(`ALKIS_BEZEICHNUNG_FELD`), wird zusätzlich eine maßstabsabhängige
Beschriftung aktiviert (`QgsPalLayerSettings.scaleVisibility`,
`minimumScale = 300`, `ALKIS_BEZEICHNUNG_MAX_MASSSTAB`): sichtbar ab einem
Maßstab von 1:300 oder näher herangezoomt, ausgeblendet bei kleineren
Maßstäben (weiter herausgezoomt), um die Karte dort nicht zu überladen.
Label-Ausdruck (nicht nur das reine Feld): `bez`, falls gesetzt, sonst
Fallback auf `nutzart` — bei manchen Nutzungsarten (z. B. Wohnbaufläche) ist
`bez` in ALKIS regelmäßig leer, da es dort keine individuelle
Flächenbezeichnung gibt; ohne Fallback bliebe die Fläche unbeschriftet.

## 8. CLI-Referenz

### 8.1 `core/graphhopper_routing.py` (Einzelverbindung)

```
python graphhopper_routing.py
    --start_lon FLOAT --start_lat FLOAT --end_lon FLOAT --end_lat FLOAT
    --mode {nullfall,planfall}
    [--vorgabe_saq {A,B,C,D,E,F}]         # erforderlich bei --mode planfall
    [--gh_url http://localhost:8988]
    [--profile truck_40t]
    [--sensitive_condition "angebaut_sensibel == YES"]
    [--gamma_start 0.001] [--gamma_step 0.01]
    [--relation_id 1] [--timeout 30.0]
    --output PFAD.gpkg [--output_layer routing_ergebnis]
```

### 8.2 `core/netzbildung_batch.py` (Netzbildung)

```
python netzbildung_batch.py
    --zentralitaeten PFAD.gpkg [--zentralitaeten_layer zentralitaeten]
    --anbindungspunkte PFAD.gpkg [--anbindungspunkte_layer anbindungspunkte]
    [--include_quell_ziel | --no-include_quell_ziel]     # Default: aktiv
    [--include_binnen | --no-include_binnen]             # Default: aktiv
    [--include_durchgang | --no-include_durchgang]       # Default: aktiv
    --mode {nullfall,planfall}
    [--vorgabe_saq {A,B,C,D,E,F}]
    [--gh_url http://localhost:8988] [--profile truck_40t]
    [--sensitive_condition "angebaut_sensibel == YES"]
    [--gamma_start 0.001] [--gamma_step 0.01] [--timeout 30.0]
    --output PFAD [--output_layer netz_ergebnis] [--output_format {gpkg,geojson}]
    [--netzanpassung_regeln PFAD.json] [--netzanpassung_label TEXT]
```

Mindestens eine der drei `--include_*`-Optionen muss aktiv bleiben, sonst
bricht das Skript mit einem Argument-Fehler ab.

`--output_format` (optional, Default `gpkg`): `gpkg` schreibt wie bisher ein
GeoPackage und behält bei wiederholten Läufen in dieselbe Datei/denselben
`--output_layer` bestehende Zeilen (Append, fortlaufende `id`). `geojson`
schreibt stattdessen eine GeoJSON-Datei, immer frisch (kein Append-/
Mehr-Layer-Konzept) — gedacht für die zustandslose Website-Variante (siehe
[WEB_SPEC.md](WEB_SPEC.md)), nicht für das QGIS-Plugin.

`--netzanpassung_regeln` (optional, siehe 6.4.1a): Pfad zu einer JSON-Datei
mit zusätzlichen OSM-Way-ID-Regeln (Liste von `{"osm_ids": [int, ...],
"aktion": "sperren"|"geschwindigkeit_begrenzen"|"prioritaet_aendern", "wert":
float|null}`). Ohne diese Option unverändertes Verhalten wie bisher
(`netzanpassung`-Spalte bleibt leer).

`--netzanpassung_label` (optional): Wert für die `netzanpassung`-Spalte, wenn
`--netzanpassung_regeln` gesetzt ist — macht mehrere Netzanpassungs-Läufe in
derselben Ausgabedatei unterscheidbar. Ohne Angabe wird `"angepasst"`
verwendet; ohne `--netzanpassung_regeln` wirkungslos.

Beide Routing-Skripte sind ohne QGIS lauffähig, benötigen aber die Pakete aus
`requirements.txt` sowie einen erreichbaren GraphHopper-Server mit dem
Custom-EncodedValue `angebaut_sensibel` (siehe Abschnitt 4) und den in
`--profile` referenzierten Fahrzeugprofilen.

Die verbindungsbezogene Auswertung (siehe 5.7/7.1) hat **kein CLI-Pendant**
mehr: sie ist reine Plugin-Logik in `auswertung_dialog.py`, ausschließlich
über die QGIS-GUI nutzbar.

## 9. Abgrenzung zum Forschungsmodell (`routing.py`)

| Aspekt | Forschungsmodell (`routing.py`) | Dieses Tool |
|---|---|---|
| Datenhaltung | PostgreSQL/PostGIS | GeoPackage |
| Luftlinienberechnung | PostGIS `ST_Distance` (projiziert, EPSG:25832) | `pyproj`-Geodäte (WGS84-Ellipsoid) |
| Nullfall-Quelle für Planfall | separat vorberechnete DB-Tabelle (JOIN) | wird bei jedem Planfall-Lauf intern neu berechnet |
| Parallelisierung | `multiprocessing.Pool(22)` über alle Relationen | sequentiell (keine Parallelisierung) |
| Custom-Regeln (`rules.csv`) | unterstützt (beliebige zusätzliche Bedingungen) | nicht übernommen |
| Verkehrsverflechtungen | vollständige Matrix inkl. Sonderregel für logistische Knoten bei Binnenverkehren und Reduktionsregel bei Durchgangsverkehren | Quell-/Ziel-, Binnen- und Durchgangsverkehre nach Fallback-Regeln (5.5), ohne Sonderregel für logistische Knoten und ohne Durchgangsverkehr-Reduktion |
| Auswertung: verbindungsbezogen (Anhang 10/Kapitel 7.1.1) | PostgreSQL-Funktion `METRICS_VERB`, inkl. Verknüpfung zum segmentierten Netz (Nutzungsarten, Einwohner, Lärm, Luft, Unfälle) | `auswertung_dialog.py`: nur SAQ-Verteilung nach Luftliniengeschwindigkeit je Netzzustand, als Tabelle in der GUI + CSV-Export |
| Auswertung: netzbezogen (Anhang 11/Kapitel 7.1.2–7.1.5) | PostgreSQL-Funktion `METRICS_NETZ` (Netzlänge, Bündelung, Verträglichkeitsindikatoren) | nicht Teil dieses Tools |

Diese Abweichungen sind bei einem Vergleich von Ergebnissen zwischen beiden
Werkzeugen zu berücksichtigen (insb. Luftlinienberechnung: numerisch sehr
nah, aber nicht bitgenau identisch mit der PostGIS-Variante).
