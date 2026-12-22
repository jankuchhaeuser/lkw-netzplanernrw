# -*- coding: utf-8 -*-
"""
Verbindungsregeln der Verflechtungsmatrix (Kapitel 5.5/5.6 der Dissertation):
Quell-/Zielverkehre, Binnenverkehre und Durchgangsverkehre.

Die Regeln lassen sich ueber den Parameter ``regeln`` anpassen (siehe
standard_regeln()); ohne Angabe gilt das unten Beschriebene.

Arbeitet bewusst auf einfachen Records (list[dict]) statt GeoDataFrames, ohne
jede Abhaengigkeit (auch nicht geopandas), damit dieselbe Matching-Logik sowohl
im externen Subprocess (netzbildung_batch.py, liest GeoPackages via geopandas)
als auch direkt in QGIS' eigenem Python (Kartenvorschau vor der Umlegung,
liest QgsVectorLayer-Features) verwendet werden kann.

Erwartetes Record-Format:
    Zentralitaet:      {"id":..., "name":..., "hierarchiestufe": "A".."D", "lon":..., "lat":...}
    Anbindungspunkt:   {"id":..., "name":..., "strassenklasse": ..., "lon":..., "lat":...}

Quell-/Zielverkehre (5.5.1/5.6):
    Jede Zentralitaet wird mit jedem Anbindungspunkt verbunden, dessen
    Straßenklasse fuer ihre Hierarchiestufe zulaessig ist (Tabelle 16,
    Fallback ohne funktional gegliedertes zwischengemeindliches Netz). VFS
    ergibt sich direkt aus der Hierarchiestufe der Zentralitaet.

Binnenverkehre (5.5.3):
    Alle Zentralitaeten werden paarweise (ungerichtet, je Paar 1 Relation)
    untereinander verbunden. VFS grundsaetzlich IV (Sonderregel fuer
    logistische Knoten/Haefen aus der Dissertation ist NICHT umgesetzt).

Durchgangsverkehre (5.5.2/5.6):
    Alle Anbindungspunkte werden paarweise (ungerichtet) untereinander
    verbunden. Die VFS ergibt sich aus der jeweils niedrigerrangigen
    Straßenklasse der beiden Endpunkte (Bundesstraße > Landesstraße >
    Kreisstraße > Sonstige_HVS ~ VFS I > II > III > IV). Die in der Diss.
    genannte Option, Verbindungen ohne bebautes Gebiet auf der wahrschein-
    lichen Route wegzulassen, ist NICHT umgesetzt (alle Paare werden
    gebildet).
"""

BUNDESSTRASSE = "Bundesstrasse"
LANDESSTRASSE = "Landesstrasse"
KREISSTRASSE = "Kreisstrasse"
SONSTIGE_HVS = "Sonstige_HVS"

STRASSENKLASSEN = [BUNDESSTRASSE, LANDESSTRASSE, KREISSTRASSE, SONSTIGE_HVS]
HIERARCHIESTUFEN = ["A", "B", "C", "D"]

VERKEHRSARTEN = ["quell_ziel", "binnen", "durchgang"]

# Zulaessige Straßenklassen von Anbindungspunkten je Hierarchiestufe der Zentralitaet
# (Quell-/Zielverkehre).
ALLOWED_STRASSENKLASSEN = {
    "A": {BUNDESSTRASSE},
    "B": {BUNDESSTRASSE, LANDESSTRASSE},
    "C": {BUNDESSTRASSE, LANDESSTRASSE, KREISSTRASSE},
    "D": {BUNDESSTRASSE, LANDESSTRASSE, KREISSTRASSE, SONSTIGE_HVS},
}
VFS_BY_HIERARCHIESTUFE = {"A": "I", "B": "II", "C": "III", "D": "IV"}

# Rang der Straßenklasse (1 = hoechstrangig) fuer Durchgangsverkehre; der
# niedrigerrangige (= groessere Zahl) der beiden Endpunkte bestimmt die VFS.
STRASSENKLASSE_RANG = {BUNDESSTRASSE: 1, LANDESSTRASSE: 2, KREISSTRASSE: 3, SONSTIGE_HVS: 4}
VFS_BY_RANG = {1: "I", 2: "II", 3: "III", 4: "IV"}


VFS_STUFEN = ["I", "II", "III", "IV"]

# Anpassbare Verbindungsregeln. Je Verkehrsart: welche Paarungen verbunden werden
# und mit welcher VFS; eine fehlende (oder leere) Paarung bildet keine Relation.
#   quell_ziel: {Hierarchiestufe: {Strassenklasse: VFS}}
#   binnen:     {"A/B": VFS}                          (ungerichtet)
#   durchgang:  {"Bundesstrasse/Landesstrasse": VFS}  (ungerichtet)


def _paar(a, b, reihenfolge):
    return "/".join(sorted((a, b), key=reihenfolge.index))


def standard_regeln():
    """Die Regeln der Dissertation (Tabelle 16, Variante ohne gegliedertes Netz)."""
    return {
        "quell_ziel": {
            h: {k: VFS_BY_HIERARCHIESTUFE[h] for k in STRASSENKLASSEN if k in ALLOWED_STRASSENKLASSEN[h]}
            for h in HIERARCHIESTUFEN
        },
        "binnen": {
            _paar(a, b, HIERARCHIESTUFEN): "IV"
            for i, a in enumerate(HIERARCHIESTUFEN) for b in HIERARCHIESTUFEN[i:]
        },
        "durchgang": {
            _paar(a, b, STRASSENKLASSEN): VFS_BY_RANG[max(STRASSENKLASSE_RANG[a], STRASSENKLASSE_RANG[b])]
            for i, a in enumerate(STRASSENKLASSEN) for b in STRASSENKLASSEN[i:]
        },
    }


def pruefe_regeln(regeln):
    """Liefert vollstaendige Regeln; fehlende Verkehrsarten erhalten den Standard."""
    standard = standard_regeln()
    if regeln is None:
        return standard
    if not isinstance(regeln, dict) or set(regeln) - set(standard):
        raise ValueError("Verflechtungsregeln: unbekannter Aufbau.")
    ergebnis = dict(standard)
    for art, werte in regeln.items():
        if not isinstance(werte, dict):
            raise ValueError("Verflechtungsregeln: '{0}' ist keine Zuordnung.".format(art))
        if art == "quell_ziel":
            if set(werte) - set(HIERARCHIESTUFEN) or not all(isinstance(z, dict) for z in werte.values()):
                raise ValueError("Verflechtungsregeln: ungueltige Hierarchiestufe bei Quell-/Zielverkehren.")
            eintraege = [(k in STRASSENKLASSEN, v) for zeile in werte.values() for k, v in zeile.items()]
        else:
            eintraege = [(k in standard[art], v) for k, v in werte.items()]
        if not all(bekannt and (not v or v in VFS_STUFEN) for bekannt, v in eintraege):
            raise ValueError("Verflechtungsregeln: ungueltige Paarung oder VFS bei '{0}'.".format(art))
        ergebnis[art] = werte
    return ergebnis


def _id_of(record, fallback_index):
    value = record.get("id")
    return value if value not in (None, "") else fallback_index


def _name_of(record):
    value = record.get("name")
    return value if value not in (None, "") else ""


def validate_zentralitaeten(records):
    if not records:
        raise ValueError("Zentralitaeten-Layer enthaelt keine Objekte.")
    missing = sum(1 for r in records if r.get("hierarchiestufe") in (None, ""))
    if missing:
        raise ValueError("Zentralitaeten-Layer: {0} Objekt(e) ohne Wert im Feld 'hierarchiestufe'.".format(missing))
    invalid = {r["hierarchiestufe"] for r in records} - set(HIERARCHIESTUFEN)
    if invalid:
        raise ValueError(
            "Zentralitaeten-Layer: ungueltige hierarchiestufe-Werte {0} (erlaubt: {1})".format(
                sorted(invalid), HIERARCHIESTUFEN
            )
        )


def validate_anbindungspunkte(records):
    if not records:
        raise ValueError("Anbindungspunkte-Layer enthaelt keine Objekte.")
    missing = sum(1 for r in records if r.get("strassenklasse") in (None, ""))
    if missing:
        raise ValueError("Anbindungspunkte-Layer: {0} Objekt(e) ohne Wert im Feld 'strassenklasse'.".format(missing))
    invalid = {r["strassenklasse"] for r in records} - set(STRASSENKLASSEN)
    if invalid:
        raise ValueError(
            "Anbindungspunkte-Layer: ungueltige strassenklasse-Werte {0} (erlaubt: {1})".format(
                sorted(invalid), STRASSENKLASSEN
            )
        )


def _relation(relation_id, verkehrsart, von_typ, von_id, von_name, von_lon, von_lat,
              bis_typ, bis_id, bis_name, bis_lon, bis_lat, hierarchiestufe, strassenklasse, vfs):
    return {
        "relation_id": relation_id,
        "verkehrsart": verkehrsart,
        "von_typ": von_typ, "von_id": von_id, "von_name": von_name,
        "bis_typ": bis_typ, "bis_id": bis_id, "bis_name": bis_name,
        "hierarchiestufe": hierarchiestufe,
        "strassenklasse": strassenklasse,
        "vfs": vfs,
        "start_lon": von_lon, "start_lat": von_lat,
        "end_lon": bis_lon, "end_lat": bis_lat,
    }


def build_quell_ziel_relationen(zentralitaeten, anbindungspunkte, start_id=1, regeln=None):
    """Zentralitaet x Anbindungspunkt, gefiltert nach Hierarchiestufe/Strassenklasse."""
    validate_zentralitaeten(zentralitaeten)
    validate_anbindungspunkte(anbindungspunkte)
    je_stufe = pruefe_regeln(regeln)["quell_ziel"]

    relations = []
    relation_id = start_id
    for z_idx, z in enumerate(zentralitaeten):
        hierarchiestufe = z["hierarchiestufe"]
        zeile = je_stufe.get(hierarchiestufe, {})
        for p_idx, p in enumerate(anbindungspunkte):
            vfs = zeile.get(p["strassenklasse"])
            if not vfs:
                continue
            relations.append(_relation(
                relation_id, "quell_ziel",
                "zentralitaet", _id_of(z, z_idx), _name_of(z), z["lon"], z["lat"],
                "anbindungspunkt", _id_of(p, p_idx), _name_of(p), p["lon"], p["lat"],
                hierarchiestufe, p["strassenklasse"], vfs,
            ))
            relation_id += 1
    return relations


def build_binnenverkehr_relationen(zentralitaeten, start_id=1, regeln=None):
    """Zentralitaeten paarweise (ungerichtet), im Standard alle mit VFS IV."""
    validate_zentralitaeten(zentralitaeten)
    je_paar = pruefe_regeln(regeln)["binnen"]

    relations = []
    relation_id = start_id
    n = len(zentralitaeten)
    for i in range(n):
        for j in range(i + 1, n):
            z1, z2 = zentralitaeten[i], zentralitaeten[j]
            vfs = je_paar.get(_paar(z1["hierarchiestufe"], z2["hierarchiestufe"], HIERARCHIESTUFEN))
            if not vfs:
                continue
            relations.append(_relation(
                relation_id, "binnen",
                "zentralitaet", _id_of(z1, i), _name_of(z1), z1["lon"], z1["lat"],
                "zentralitaet", _id_of(z2, j), _name_of(z2), z2["lon"], z2["lat"],
                "{0}/{1}".format(z1["hierarchiestufe"], z2["hierarchiestufe"]), "", vfs,
            ))
            relation_id += 1
    return relations


def build_durchgangsverkehr_relationen(anbindungspunkte, start_id=1, regeln=None):
    """Anbindungspunkte paarweise (ungerichtet); im Standard VFS nach niedrigerrangiger Strassenklasse."""
    validate_anbindungspunkte(anbindungspunkte)
    je_paar = pruefe_regeln(regeln)["durchgang"]

    relations = []
    relation_id = start_id
    n = len(anbindungspunkte)
    for i in range(n):
        for j in range(i + 1, n):
            p1, p2 = anbindungspunkte[i], anbindungspunkte[j]
            vfs = je_paar.get(_paar(p1["strassenklasse"], p2["strassenklasse"], STRASSENKLASSEN))
            if not vfs:
                continue
            relations.append(_relation(
                relation_id, "durchgang",
                "anbindungspunkt", _id_of(p1, i), _name_of(p1), p1["lon"], p1["lat"],
                "anbindungspunkt", _id_of(p2, j), _name_of(p2), p2["lon"], p2["lat"],
                "", "{0}/{1}".format(p1["strassenklasse"], p2["strassenklasse"]), vfs,
            ))
            relation_id += 1
    return relations


# Anpassungen einzelner Verbindungen: {Schluessel: VFS}; "" streicht die Verbindung.
# Der Schluessel nennt Verkehrsart und beide Endpunkte (Koordinaten), haengt also
# weder von Punktnummern noch von der Reihenfolge der Punkte ab.


def verbindungs_schluessel(rel):
    enden = sorted((
        "{0:.6f},{1:.6f}".format(rel["start_lon"], rel["start_lat"]),
        "{0:.6f},{1:.6f}".format(rel["end_lon"], rel["end_lat"]),
    ))
    return "|".join([rel["verkehrsart"]] + enden)


def pruefe_anpassungen(anpassungen):
    if anpassungen is None:
        return {}
    if not isinstance(anpassungen, dict) or any(v not in VFS_STUFEN + [""] for v in anpassungen.values()):
        raise ValueError("Angepasste Verbindungen: ungueltiger Aufbau oder ungueltige VFS.")
    return anpassungen


def wende_anpassungen_an(relations, anpassungen):
    """Setzt die angepasste VFS, entfernt gestrichene Verbindungen und nummeriert neu."""
    anpassungen = pruefe_anpassungen(anpassungen)
    if not anpassungen or not relations:
        return relations
    ergebnis = []
    erste_id = relations[0]["relation_id"]
    for rel in relations:
        vfs = anpassungen.get(verbindungs_schluessel(rel), rel["vfs"])
        if not vfs:
            continue
        ergebnis.append(dict(rel, vfs=vfs, relation_id=erste_id + len(ergebnis)))
    return ergebnis


def build_verflechtungsmatrix(zentralitaeten, anbindungspunkte,
                               include_quell_ziel=True, include_binnen=True, include_durchgang=True,
                               regeln=None, anpassungen=None):
    """
    Baut die vollstaendige Verflechtungsmatrix aus den gewuenschten Verkehrsarten
    mit einer durchgehenden relation_id-Nummerierung (Reihenfolge: Quell-/Ziel,
    dann Binnen, dann Durchgang).

    Ohne Anbindungspunkte werden Quell-/Ziel- und Durchgangsverkehre bewusst
    still uebersprungen (0 Relationen) statt einen ValueError auszuloesen --
    eine reine Netzbildung zwischen Zentralitaeten (nur Binnenverkehr) ist ein
    gueltiger Anwendungsfall, kein Datenfehler. validate_anbindungspunkte()
    bleibt trotzdem streng fuer den Fall, dass Anbindungspunkte vorhanden,
    aber fehlerhaft sind (z. B. ungueltige strassenklasse).
    """
    relations = []
    next_id = 1

    if include_quell_ziel and anbindungspunkte:
        part = build_quell_ziel_relationen(zentralitaeten, anbindungspunkte, start_id=next_id, regeln=regeln)
        relations += part
        next_id += len(part)

    if include_binnen:
        part = build_binnenverkehr_relationen(zentralitaeten, start_id=next_id, regeln=regeln)
        relations += part
        next_id += len(part)

    if include_durchgang and anbindungspunkte:
        part = build_durchgangsverkehr_relationen(anbindungspunkte, start_id=next_id, regeln=regeln)
        relations += part
        next_id += len(part)

    return wende_anpassungen_an(relations, anpassungen)
