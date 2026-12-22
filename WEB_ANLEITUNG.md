# Anleitung: Lkw-NetzplanerNRW (Web-App)

Diese Anleitung richtet sich an Nutzer:innen der Web-App. Technische Details
zu API/Architektur stehen in [WEB_SPEC.md](WEB_SPEC.md), zur zugrunde
liegenden Methodik in [SPEC.md](SPEC.md).

## 1. Was die Web-App macht

Wie das QGIS-Plugin: berechnet für Lkw-Verkehr in Städten Nullfall-/
Planfall-Routen über einen lokalen GraphHopper-Server, bewertet sie nach
Straßenangebotsqualität (SAQ, RIN08) und liefert Auswertungen — im Browser,
ohne QGIS-Installation. Anders als das Plugin gibt es nur den Netzbildungs-
Modus (keine Einzelverbindung): du gibst Innergemeindliche Zentralitäten und
Anbindungspunkte vor, die Web-App leitet daraus automatisch alle sinnvollen
Verbindungen ab.

## 2. Voraussetzungen

1. **Ein laufender GraphHopper-Server** (Standard `http://localhost:8988`,
   per Umgebungsvariable `LKW_GH_URL` änderbar), mit dem Custom-EncodedValue
   `angebaut_sensibel`. Ohne das schlägt jede Planfall-Berechnung fehl.
2. **Backend gestartet**: `uvicorn main:app --reload --app-dir web/backend`,
   danach `http://localhost:8000` im Browser öffnen.
3. Optional: eine `osm_network.csv` direkt im Projektordner (Pfad per
   `LKW_OSM_NETWORK_CSV` änderbar) für OSM-Way-ID-Anzeige, Segmentierung und
   die netzbezogene Auswertung. Ohne sie funktionieren Netzbildung,
   Verflechtungsmatrix-Vorschau und die verbindungsbezogene Auswertung
   trotzdem.

## 3. Die drei Ansichten

Oben im Panel wechselst du zwischen **Hauptseite**, **Auswertung** und
**Verflechtungsregeln** (Schritt 2): "Verflechtungsregeln global anpassen" öffnet ein Fenster mit je einer Tabelle für
Quell-/Ziel-, Binnen- und Durchgangsverkehre. Jede Zelle legt fest, ob eine Paarung verbunden wird und mit welcher
VFS ("–" = keine Verbindung). Vorbelegt ist der Standard der Dissertation, dort mit Begründung; Abweichungen sind
farbig markiert. Ergebnisse mit eigenen Regeln heißen in der Liste "… – eigene Regeln". Die Regeln werden mit dem
Projekt gespeichert.

**Warum liegt eine Straße im Netz?** Ein Klick auf eine Strecke eines sichtbaren Ergebnisnetzes listet alle
Verbindungen, die darüber laufen (je Netz, mit Verkehrsart, VFS und SAQ, höchste VFS zuerst). Ein Klick auf
eine Verbindung hebt ihre Route hervor. Wer an dieser Stelle doch einen Punkt setzen will, nutzt den Link unten
im Fenster.

**Restriktionen:** Zeigen oder Klicken auf eine rote Strecke nennt das Verkehrszeichen (Piktogramm, Nummer,
Bedeutung, Zusatzzeichen), auf der Hauptseite (Ebene "SEVAS Lkw-Restriktionen") und bei den Vorrangrouten
gleich. Liegt zu einer Strecke kein Zeichen in SEVAS vor, steht dort nur die Art der Beschränkung.

**Import & Export** — alle drei greifen auf denselben Stand zu (Punkte, Ergebnisnetze).

**Projekt** (oben unter "Import & Export"): Der Stand (Punkte, Netzanpassungen, Einstellungen, Ergebnisnetze)
wird in diesem Browser zwischengespeichert und nach dem Neuladen wiederhergestellt. "Projekt speichern" legt
ihn als `.json`-Datei ab, "Projekt laden" ersetzt den aktuellen Stand durch eine solche Datei, "Neues Projekt"
(zweimal klicken) verwirft ihn. Nicht enthalten sind Segmentierung, Auswertungstabellen und Handänderungen im
Fenster „Vorrangrouten“.

Die **Auswertung** zeigt je ausgewähltem Netz eine eigene Spalte und ist eine Momentaufnahme. Ändert sich die Auswahl der Netze, steht dort, auf welchen Netzen
die angezeigten Zahlen beruhen; "Neu auswerten" aktualisiert sie. Nach einem Import zoomt die Karte auf die
Punkte.

Der Reiter **Anleitung** daneben erklärt Tool, Vorgehen, Begriffe, verwendete
Daten (mit Datenstand) und Berechnungsgrundlagen direkt in der App. Ganz unten
stehen unter „Hinweise“ der Haftungshinweis und Angaben zu Dissertation, Forschungsprojekt und Fördergeber.

## 4. Adresse suchen

Über der Karte im Suchfeld ("Adresse oder Straße suchen…") einen Straßen-
oder Ortsnamen eintippen — nach kurzer Pause erscheinen Vorschläge von
OpenStreetMap Nominatim (mit Schwerpunkt auf NRW). Mit den Pfeiltasten
durch die Vorschläge navigieren oder direkt eine Zeile anklicken, Enter
bestätigt die markierte (oder erste) Zeile. Die Karte springt danach
passend gerahmt zur gewählten Adresse, ein kleiner Marker zeigt die genaue
Position. Der Marker ist nur eine Orientierungshilfe — er wird nicht als
Zentralität/Anbindungspunkt erfasst und verschwindet bei der nächsten Suche
oder wenn das Suchfeld geleert wird.

## 5. Punkte erfassen (Hauptseite)

Die Hauptseite ist in vier Schritte gegliedert, von denen immer einer geöffnet ist: **1 Quellen und Ziele erfassen**,
**2 Berechnen**, **3 Netz anpassen** (optional), **4 Auswertung**. Ein Klick auf die Überschrift
öffnet einen Schritt. Nach einer Berechnung öffnet sich Schritt 4.

Zum Ausprobieren lädt der kleine Link **Beispieldatensatz laden (Wuppertal)** unten in Schritt 1 sechs Zentralitäten (A–C) und sechs
Anbindungspunkte (Quellen: `web/frontend/beispieldaten/README.md`).

In Schritt 1 wählst du **Innergemeindliche Zentralität** oder
**Anbindungspunkt** und klickst auf die Karte. Im aufklappenden Popup gibst
du einen Namen und die Kategorie an (Hierarchiestufe A–D für Zentralitäten,
Straßenklasse für Anbindungspunkte) und bestätigst mit "Hinzufügen". Punkte
erscheinen in den Listen darunter und lassen sich dort einzeln über "×"
wieder entfernen. Über das Stift-Symbol (✎) in der Liste oder per Klick auf
den Marker lassen sich Name und Kategorie nachträglich ändern. Ein erfasster Punkt lässt sich auf der Karte per
Drag-and-Drop verschieben — die neue Position wird erst beim nächsten Klick
auf "Berechnen" verwendet, nicht sofort. Die beiden Listen sind
einklappbar (Klick auf die Überschrift), standardmäßig aufgeklappt.

## 6. OSM-Netz anzeigen (optional)

Die Kartenebenen (Abschnitte 6 und 7) liegen im Kasten **Kartenebenen** oben rechts auf der Karte.
Dort den Haken bei "OSM-Netz und Way-IDs" setzen und ausreichend
reinzoomen (ab Zoomstufe 13): die sichtbaren OSM-Kanten werden mit ihrer
Way-ID beschriftet. Ein Klick auf eine Kante übernimmt ihre ID direkt in
das Textfeld der Netzanpassung (Abschnitt 8).

Unten links (oberhalb der ALKIS-Legende) erscheint dabei die
OSM-Netz-Legende mit drei Haken: "Gesamtes Netz" (grau, standardmäßig
gesetzt), "Sensibel" und "Unsensibel" — "Gesamtes Netz" einerseits und
"Sensibel"/"Unsensibel" andererseits schließen sich gegenseitig aus: wird
eine der beiden Kategorien gesetzt, verschwindet der Haken bei "Gesamtes
Netz" automatisch, und umgekehrt schaltet erneutes Anklicken von "Gesamtes
Netz" beide Kategorien wieder ab. "Sensibel"/"Unsensibel" zeigen jeweils
nur ihre gewählte(n) Kategorie(n) an (beide zusammen zeigen das komplette
Netz vollständig eingefärbt). Sind alle drei Haken abgewählt, wird nichts
angezeigt. Per Netzanpassung gesperrte Kanten (Abschnitt 8) bleiben in
jedem Modus rot hervorgehoben.

## 7. Amtliche Referenzlayer anzeigen (optional)

Drei Haken im Kasten "Kartenebenen":

- **SEVAS Lkw-Restriktionen** (nur NRW, analog zur gleichnamigen Checkbox im
  QGIS-Plugin): amtliche Lkw-Restriktionssegmente, rot dargestellt.
  Mauszeiger über eine Restriktion zeigt VZ-Typ, Wert (falls vorhanden) und
  Bezeichnung (Straße) in einem Tooltip.
- **ALKIS tatsächliche Nutzung** (nur NRW, analog zum Plugin): die sechs
  Nutzungsarten, die auch in die Berechnung von `angebaut_sensibel`
  eingehen (siehe Netzsegmentierung, Abschnitt 10), als eingefärbte Flächen.
  Eine aufklappbare Legende dazu erscheint unten links auf der Karte,
  sobald der Haken aktiv ist — jede Nutzungsart lässt sich dort einzeln
  über ihre Checkbox ein-/ausblenden. Quellenverweis
  ("Geobasis-DE/BKG 2026") am unteren Rand der Legende. Beim sehr nahen
  Heranzoomen wird zusätzlich die Flächenbezeichnung (Feld `bez`, z. B.
  "Handel und Dienstleistung"; ohne Bezeichnung ersatzweise die
  Nutzungsart) je Fläche eingeblendet.
- **Gemeindegrenzen (VG250)** (bundesweit, kein Plugin-Äquivalent):
  Gemeindegrenzen aus dem VG250-Datensatz (BKG) als gestrichelte Linie mit
  Gemeindename. Quellenangabe ("© BKG \<Jahr\> dl-de/by-2-0", verlinkt zu
  BKG und Lizenztext, Datenlizenz Deutschland Namensnennung 2.0) erscheint
  automatisch in der Karten-Attribution unten rechts, sobald der Haken
  aktiv war.

Alle drei laden ausschließlich den sichtbaren Kartenausschnitt nach —
anders als im Plugin (das SEVAS/ALKIS komplett einmalig lädt und danach nur
die Sichtbarkeit umschaltet) wäre ein Komplettabruf im Browser nicht
praktikabel. Beim Herumschwenken/Zoomen wird bei aktiviertem Haken
automatisch nachgeladen; ist der Ausschnitt zu groß, wird die Anzahl
gedeckelt und ein entsprechender Hinweis eingeblendet.

## 8. Netzanpassung (optional)

Einzelne OSM-Kanten für den nächsten Berechnen-Lauf sperren, in der
Geschwindigkeit begrenzen oder in der Priorität ändern: Way-IDs
(kommagetrennt oder per Klick aus dem OSM-Netz, siehe oben), Aktion und bei
Bedarf einen Wert eintragen, "Regel hinzufügen". Optional eine Bezeichnung
vergeben, die in den Ergebnisnetz-Namen einfließt. Per "Sperren" gesperrte
Kanten werden im OSM-Netz (sofern eingeblendet) rot markiert, solange die
Regel besteht — verschwindet wieder, sobald die Regel über "×" entfernt
wird.

## 9. Verflechtungen anzeigen und anpassen (optional)

Vor der Berechnung zeigt "Verflechtungen anzeigen und anpassen" alle Verbindungen
als gestrichelte Luftlinien: Quell-/Zielverkehr blau, Binnenverkehr grün,
Durchgangsverkehr violett. Braucht keinen GraphHopper-Server.

Ein Klick auf eine Linie öffnet die Verbindungen an dieser Stelle. Jede lässt sich
**hochstufen**, **herabstufen** oder **löschen**. Umgestufte Verbindungen sind
gelb unterlegt, gelöschte grau (ein Klick darauf stellt sie wieder her). Die
Änderungen gelten für Aufwandsanzeige und Berechnung und werden im Projekt
gespeichert; "Alle Anpassungen zurücksetzen" verwirft sie. Sie hängen an den beiden
Endpunkten: Ändert man die Regeln, bleiben sie bestehen.

## 10. Berechnen

In Schritt 2 **Nullfall** oder **Planfall** (mit Ziel-SAQ) wählen,
gewünschte Verkehrsarten ankreuzen, "Berechnen" klicken. Anbindungspunkte
sind dabei optional — ohne sie liefert Quell-/Zielverkehr und
Durchgangsverkehr keine Relationen, Binnenverkehr zwischen mindestens zwei
Innergemeindlichen Zentralitäten funktioniert aber auch ganz ohne
Anbindungspunkte. Ein Planfall-Lauf
legt automatisch ZWEI Einträge in "Ergebnisnetze" an (Nullfall und
Planfall), da die Methodik beide zum Vergleich mitliefert — beide tragen
dieselbe "(Lauf N)"-Kennzeichnung im Namen, damit erkennbar bleibt, dass
sie zusammengehören, auch wenn zwischendurch weitere Läufe hinzukommen.
Jeder Berechnen-Lauf bleibt erhalten; über die Häkchen in der Liste steuerst du,
welche Ergebnisnetze gerade auf der Karte sichtbar sind. Während der
Berechnung zeigt ein schmaler Fortschrittsbalken unter dem
"Berechnen"-Button sowie der Statustext ("Berechne... (3/12)"), wie viele
der abgeleiteten Relationen bereits geroutet wurden. Per ▲/▼ neben jedem
Eintrag lässt sich die Reihenfolge der Liste ändern — bei sich
überlappenden Strecken wird das unterste Netz in der Liste zuoberst auf
der Karte gezeichnet, nützlich um ein verdecktes Ergebnisnetz sichtbar zu
machen.

Die Legende **Ergebnisnetz** unten rechts auf der Karte erklärt die Linien: Die Stärke zeigt die
Verbindungsfunktionsstufe. Die Farbe zeigt bei einem sichtbaren Netz ebenfalls die Stufe (Blau, dunkel =
höher), bei mehreren Netzen das jeweilige Netz (jedes Netz hat eine eigene Farbe, dieselbe wie in den Diagrammen); "Farbe: Stufe" und "Farbe: Netz" schalten um.

Über dem "Berechnen"-Button steht vorab der Aufwand (Anzahl der Relationen).
Ab dem zweiten Lauf je Modus kommt eine geschätzte Dauer aus dem letzten Lauf
dazu, während der Berechnung die Restzeit. Mit "Abbrechen" lässt sich ein Lauf
stoppen; Teilergebnisse werden dabei verworfen.

### Netz in Kanten segmentieren

In Schritt 4 unter der Liste: ein **einzelnes** Ergebnisnetz aus dem
Dropdown wählen (nicht mehrere gleichzeitig), "Netz in Kanten
segmentieren" klicken. Das Ergebnis erscheint als eigener Eintrag
"`<Ergebnisnetz>`\_segmentiert" in der Liste — eine abgeleitete Ansicht, die
das Netz in einzelne OSM-Kanten mit höchster VFS-Stufe und
Anzahl der Verbindungen je Straße auflöst. Ein Klick auf eine segmentierte Kante hebt sie
schwarz hervor und öffnet ein Popup mit allen Attributen (Nutzart,
Einwohner, Lärmpunkte, Lkw-Unfälle, Luftmessstellen). Braucht
`osm_network.csv`.

## 11. Auswertung

In der Ansicht "Auswertung" wählst du zunächst unter "Netzzustände für die
Auswertung", welche Ergebnisnetze in die Auswertung einfließen sollen —
unabhängig von den Kartenhäkchen auf der Hauptseite. Für einen paarweisen
Vergleich genau zwei auswählen, es sind aber auch mehr möglich.

- **Verbindungsbezogen**: SAQ-Verteilung je Netz.
- **Netzbezogen**: Netz-Kennzahlen je Netz (Länge, sensibles Netz,
  Nutzart je ALKIS-Kategorie, Einwohner, Lärmpunkte, Lkw-Unfälle,
  Luftmessstellen). Braucht `osm_network.csv`.

Jeweils per "Auswertung anzeigen" als Momentaufnahme berechnet — eine
spätere Änderung der Netzauswahl aktualisiert die Anzeige NICHT
automatisch, dafür erneut klicken. Tabelle/Diagramm und Absolut/Relativ %
sind unabhängig voneinander umschaltbar.

## 12. Import & Export

- **Innergemeindliche Zentralitäten & Anbindungspunkte**: als GeoPackage
  exportieren (Layer `zentralitaeten`/`anbindungspunkte`, dasselbe Format
  wie die CLI-Eingabe von `core/netzbildung_batch.py`) oder eine solche
  Datei importieren — der Import **ergänzt** die aktuell erfassten Punkte,
  ersetzt sie nicht. Vor dem Export lässt sich optional ein eigener
  Dateiname eintragen; bleibt das Feld leer, wird wie bisher automatisch
  benannt (`eingabedaten_<Tag>_<Std-Min>.gpkg`). Unzulässige Zeichen werden
  automatisch bereinigt, die Endung `.gpkg` bei Bedarf ergänzt.
- **Ergebnisnetze**: die aktuell auf der Hauptseite angehakten Ergebnisnetze
  als eine GeoPackage-Datei exportieren — auch hier optional mit eigenem
  Dateinamen (leer = `lkw_ergebnisnetze.gpkg`).
- **Auswertung**: Verbindungsbezogen/Netzbezogen je als CSV — enthält immer
  ALLE bislang gebildeten Netzzustände (nicht nur die für die Anzeige
  ausgewählten), im zuletzt in der Auswertung gewählten Modus
  (Absolut/Relativ %).

## Vorrangrouten ableiten (experimentell)

Unter jedem Ergebnisnetz in der Liste steht der grüne Knopf „Vorrangrouten ableiten“. Ein Klick darauf öffnet
ein eigenes Fenster, in dem aus diesem Netz Vorrangrouten abgeleitet werden:

1. Vorrangrouten sind immer *restriktionsfrei*: Strecken mit
   Lkw-Durchfahrtsbeschränkungen sowie allgemeinen Durchfahrtsbeschränkungen
   gehören nie dazu. Diese Restriktionen (SEVAS/OSM) werden
   rot eingeblendet, ab Zoomstufe 11 (abschaltbar).
2. Kriterien ankreuzen: *Unsensibel*, *Anbaufrei*, *Hauptverkehrsstraße* und
   *Verbindungsfunktionsstufe* (I, II, III: Strecken mit hoher angestrebter
   Bedeutung für den Lkw-Verkehr). Alle angekreuzten Kriterien müssen
   zutreffen, mehrere Stufen gelten zusammen (I, II oder III): je mehr
   Haken, desto kleiner der Vorschlag.
   Die Linienstärke entspricht der Verbindungsfunktionsstufe.
3. Segmente (einzelne OSM-Ways) auf der Karte anklicken, um sie von Hand
   aufzunehmen (violett) oder zu entfernen (orange). „Manuelle Änderungen
   zurücksetzen“ stellt das Kriterienergebnis wieder her. Segmente mit
   Restriktion lassen sich nicht aufnehmen. Auch Segmente außerhalb des
   Ergebnisnetzes lassen sich aufnehmen: Ab Zoomstufe 11 erscheint das
   übrige OSM-Netz (hellgrau, ab Zoomstufe 13 alle Straßen, darunter nur
   Hauptverkehrsstraßen) und ist anklickbar; ein weiterer Klick nimmt
   das Segment wieder heraus.
4. Unter „Export“ als GeoPackage speichern. Das Feld `vorrang` trennt das
   Vorrangrouten vom Rest des Ergebnisnetzes, `manuell` zeigt Handänderungen.

### Wirkung auf die Navigation

Das Fenster ist wie die Hauptseite in Schritte gegliedert (**1 Vorrangrouten**, **2 Wirkung**, **3 Export**);
Kartenebenen und Legende liegen auf der Karte. In Schritt **2 Wirkung** lässt sich untersuchen, wie sich die Vorrangrouten auf die Routenwahl in einer
Navigationssoftware auswirken kann:

1. Die Relationen des Ergebnisnetzes (Eingangsmatrix) werden auf das OSM-Straßennetz umgelegt, einmal ohne
   Vorrangrouten (Nullfall) und einmal mit Vorrangrouten.
2. Der Regler „Einfluss der Vorrangrouten auf das Routing“ (0 bis 1) legt fest, wie stark das übrige Netz
   gemieden wird. Standardwert ist 0,25: Der Widerstand auf Straßen außerhalb der Vorrangroute wird um 33 %
   erhöht. „übernehmen“ setzt den Standardwert. Unter „Verlagerung im gesamten OSM-Straßennetz“ steht, wie sich
   die Fahrleistung zwischen Vorrangrouten, übrigen und sensiblen Straßen verschiebt. Die Eingangsmatrix enthält
   keine Fahrtenanzahl je Relation; jede Relation wird einmal umgelegt. Straßen ohne Fahrten sind in der
   Karte hellgrau (ab Zoomstufe 11, unter 13 nur Hauptverkehrsstraßen).
3. „Wirkung berechnen“ startet die Umlegung (abbrechbar). Die Kantenfarbe zeigt, ob eine Kante gegenüber dem
   Nullfall mehr (rot) oder weniger Relationen (blau) aufnimmt; ein Klick auf eine Kante nennt die Zahlen. Das
   Vorrangrouten sind grün unterlegt. Die Tabelle zeigt Fahrleistung, Fahrzeit und den Anteil der Vorrangrouten an
   der Fahrleistung. Ändern sich die Vorrangrouten oder der Regler, erscheint der Hinweis, neu zu berechnen.

Hinweis: Wie stark Vorrangrouten tatsächlich berücksichtigt werden, hängt von der Implementierung des
jeweiligen Navigationsanbieters ab. Die Berechnung ist keine Prognose für ein bestimmtes Produkt. Je nach
Nutzerdichte können die Vorrangrouten zusätzlichen Verkehr aufnehmen müssen; eine begleitende Evaluation der
Verlagerungswirkung wird empfohlen.

Voraussetzung ist die Datei `way_attribute.csv` im Projektordner.

## 13. Quellenangabe

Unten rechts im Fenster: ein kleiner "ⓘ"-Button, der Autor, Fördergeber und
Zitierweise der methodischen Grundlage anzeigt.
