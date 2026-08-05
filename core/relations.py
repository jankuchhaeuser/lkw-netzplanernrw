# -*- coding: utf-8 -*-
"""
Verbindungsregeln der Verflechtungsmatrix (Kapitel 5.5/5.6 der Dissertation):
Quell-/Zielverkehre, Binnenverkehre und Durchgangsverkehre.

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


def build_quell_ziel_relationen(zentralitaeten, anbindungspunkte, start_id=1):
    """Zentralitaet x Anbindungspunkt, gefiltert nach Hierarchiestufe/Strassenklasse."""
    validate_zentralitaeten(zentralitaeten)
    validate_anbindungspunkte(anbindungspunkte)

    relations = []
    relation_id = start_id
    for z_idx, z in enumerate(zentralitaeten):
        hierarchiestufe = z["hierarchiestufe"]
        allowed = ALLOWED_STRASSENKLASSEN[hierarchiestufe]
        for p_idx, p in enumerate(anbindungspunkte):
            if p["strassenklasse"] not in allowed:
                continue
            relations.append(_relation(
                relation_id, "quell_ziel",
                "zentralitaet", _id_of(z, z_idx), _name_of(z), z["lon"], z["lat"],
                "anbindungspunkt", _id_of(p, p_idx), _name_of(p), p["lon"], p["lat"],
                hierarchiestufe, p["strassenklasse"], VFS_BY_HIERARCHIESTUFE[hierarchiestufe],
            ))
            relation_id += 1
    return relations


def build_binnenverkehr_relationen(zentralitaeten, start_id=1):
    """Alle Zentralitaeten paarweise (ungerichtet), VFS grundsaetzlich IV."""
    validate_zentralitaeten(zentralitaeten)

    relations = []
    relation_id = start_id
    n = len(zentralitaeten)
    for i in range(n):
        for j in range(i + 1, n):
            z1, z2 = zentralitaeten[i], zentralitaeten[j]
            relations.append(_relation(
                relation_id, "binnen",
                "zentralitaet", _id_of(z1, i), _name_of(z1), z1["lon"], z1["lat"],
                "zentralitaet", _id_of(z2, j), _name_of(z2), z2["lon"], z2["lat"],
                "{0}/{1}".format(z1["hierarchiestufe"], z2["hierarchiestufe"]), "", "IV",
            ))
            relation_id += 1
    return relations


def build_durchgangsverkehr_relationen(anbindungspunkte, start_id=1):
    """Alle Anbindungspunkte paarweise (ungerichtet); VFS nach niedrigerrangiger Strassenklasse."""
    validate_anbindungspunkte(anbindungspunkte)

    relations = []
    relation_id = start_id
    n = len(anbindungspunkte)
    for i in range(n):
        for j in range(i + 1, n):
            p1, p2 = anbindungspunkte[i], anbindungspunkte[j]
            rang = max(STRASSENKLASSE_RANG[p1["strassenklasse"]], STRASSENKLASSE_RANG[p2["strassenklasse"]])
            relations.append(_relation(
                relation_id, "durchgang",
                "anbindungspunkt", _id_of(p1, i), _name_of(p1), p1["lon"], p1["lat"],
                "anbindungspunkt", _id_of(p2, j), _name_of(p2), p2["lon"], p2["lat"],
                "", "{0}/{1}".format(p1["strassenklasse"], p2["strassenklasse"]), VFS_BY_RANG[rang],
            ))
            relation_id += 1
    return relations


def build_verflechtungsmatrix(zentralitaeten, anbindungspunkte,
                               include_quell_ziel=True, include_binnen=True, include_durchgang=True):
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
        part = build_quell_ziel_relationen(zentralitaeten, anbindungspunkte, start_id=next_id)
        relations += part
        next_id += len(part)

    if include_binnen:
        part = build_binnenverkehr_relationen(zentralitaeten, start_id=next_id)
        relations += part
        next_id += len(part)

    if include_durchgang and anbindungspunkte:
        part = build_durchgangsverkehr_relationen(anbindungspunkte, start_id=next_id)
        relations += part
        next_id += len(part)

    return relations
