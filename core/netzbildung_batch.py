# -*- coding: utf-8 -*-
"""
Netzbildung fuer die Verflechtungsmatrix (Quell-/Ziel-, Binnen- und
Durchgangsverkehre) einer Zentralitaeten- und einer Anbindungspunkte-Ebene.

Leitet aus zwei Punkt-Layern (siehe relations.py fuer die Verbindungsregeln)
alle gewuenschten Relationen der Verflechtungsmatrix ab und wendet auf jede
Relation dieselbe Nullfall-/Planfall-Logik aus graphhopper_routing.py an.
Alle Ergebniszeilen werden in eine gemeinsame Ausgabedatei geschrieben -- per
Default ein GeoPackage (--output_format gpkg, mit Mehrfachlauf-Append ueber
--output_layer), optional GeoJSON (--output_format geojson, immer frisch
geschrieben, ohne Layer-/Append-Konzept).

Aufruf ueber die Kommandozeile, z. B.:

python netzbildung_batch.py ^
    --zentralitaeten zentralitaeten.gpkg --zentralitaeten_layer zentralitaeten ^
    --anbindungspunkte anbindungspunkte.gpkg --anbindungspunkte_layer anbindungspunkte ^
    --gh_url http://localhost:8988 --profile truck_40t ^
    --mode planfall --vorgabe_saq C ^
    --output netz_ergebnis.gpkg
"""

import argparse
import json
import string
import sys
from types import SimpleNamespace

import geopandas as gpd

from graphhopper_routing import (
    NETZANPASSUNG_AKTIONEN,
    luftlinie_km,
    resolve_write_mode_and_next_relation_id,
    run_nullfall,
    run_planfall,
)
from relations import build_verflechtungsmatrix

RELATION_FIELDS = ("verkehrsart", "von_id", "von_name", "bis_id", "bis_name", "vfs")

# Netzanpassung (Kapitel 6.4.3 der Dissertation): kennzeichnet Ergebniszeilen,
# die mit zusaetzlichen OSM-Way-ID-Regeln (Sperren/Aendern) erzeugt wurden, um
# sie von unveraenderten Netzzustaenden zu unterscheiden (siehe
# vorgabe_saq_iterationsschritt-Feld fuer den eigentlichen Netzzustand).
NETZANPASSUNG_LABEL = "angepasst"
NETZANPASSUNG_AKTIONEN_MIT_WERT = ("geschwindigkeit_begrenzen", "prioritaet_aendern")


def load_netzanpassung_regeln(path):
    """
    Liest eine JSON-Datei mit zusaetzlichen Netzanpassungs-Regeln: eine Liste
    von Objekten {"osm_ids": [int, ...], "aktion": str, "wert": float|null}.
    path=None (kein --netzanpassung_regeln angegeben) liefert [] -- "keine
    Netzanpassung" ist ein gueltiger Normalfall, kein Fehler. Wirft ValueError
    mit einer verstaendlichen Meldung bei jeder Art von ungueltigem Inhalt.
    """
    if not path:
        return []
    try:
        with open(path, "r", encoding="utf-8") as f:
            rohdaten = json.load(f)
    except (OSError, json.JSONDecodeError) as e:
        raise ValueError("Netzanpassungs-Regeldatei konnte nicht gelesen werden: {0}".format(e))

    if not isinstance(rohdaten, list):
        raise ValueError("Netzanpassungs-Regeldatei muss eine JSON-Liste von Regeln enthalten.")

    regeln = []
    for i, roh in enumerate(rohdaten, start=1):
        try:
            osm_ids = [int(x) for x in roh["osm_ids"]]
        except (KeyError, TypeError, ValueError):
            raise ValueError("Regel {0}: 'osm_ids' muss eine nicht-leere Liste von Ganzzahlen sein.".format(i))
        if not osm_ids:
            raise ValueError("Regel {0}: 'osm_ids' darf nicht leer sein.".format(i))

        aktion = roh.get("aktion")
        if aktion not in NETZANPASSUNG_AKTIONEN:
            raise ValueError("Regel {0}: unbekannte Aktion '{1}'.".format(i, aktion))

        wert = roh.get("wert")
        if aktion in NETZANPASSUNG_AKTIONEN_MIT_WERT:
            if wert is None:
                raise ValueError("Regel {0}: Aktion '{1}' erfordert einen Wert.".format(i, aktion))
            wert = float(wert)

        regeln.append({"osm_ids": osm_ids, "aktion": aktion, "wert": wert})
    return regeln


def load_layer(path, layer):
    gdf = gpd.read_file(path, layer=layer)
    if gdf.crs is None:
        raise ValueError("Layer '{0}' hat kein CRS gesetzt.".format(layer))
    return gdf.to_crs(epsg=4326)


def gdf_to_records(gdf, attribute_field):
    records = []
    for idx, row in gdf.iterrows():
        record = {
            "id": row["id"] if "id" in row and row["id"] not in (None, "") else idx,
            "name": row["name"] if "name" in row and row["name"] not in (None, "") else "",
            "lon": row.geometry.x,
            "lat": row.geometry.y,
        }
        record[attribute_field] = row[attribute_field] if attribute_field in row else None
        records.append(record)
    return records


def make_route_args(rel, args, netzanpassung_regeln):
    return SimpleNamespace(
        start_lon=rel["start_lon"], start_lat=rel["start_lat"],
        end_lon=rel["end_lon"], end_lat=rel["end_lat"],
        gh_url=args.gh_url, profile=args.profile,
        sensitive_condition=args.sensitive_condition,
        relation_id=rel["relation_id"], timeout=args.timeout,
        vorgabe_saq=args.vorgabe_saq,
        gamma_start=args.gamma_start, gamma_step=args.gamma_step,
        netzanpassung_regeln=netzanpassung_regeln,
    )


def run(args):
    try:
        netzanpassung_regeln = load_netzanpassung_regeln(args.netzanpassung_regeln)
    except ValueError as e:
        print("[ERROR] {0}".format(e), file=sys.stderr)
        return 1
    netzanpassung_label = ""
    if netzanpassung_regeln:
        netzanpassung_label = args.netzanpassung_label or NETZANPASSUNG_LABEL
    if netzanpassung_regeln:
        print("[INFO] Netzanpassung aktiv: {0} Regel(n).".format(len(netzanpassung_regeln)), flush=True)

    try:
        verflechtungsregeln = None
        if args.verflechtungsregeln:
            with open(args.verflechtungsregeln, encoding="utf-8") as f:
                verflechtungsregeln = json.load(f)
        verflechtungsanpassungen = None
        if args.verflechtungsanpassungen:
            with open(args.verflechtungsanpassungen, encoding="utf-8") as f:
                verflechtungsanpassungen = json.load(f)
        zentralitaeten_gdf = load_layer(args.zentralitaeten, args.zentralitaeten_layer)
        anbindungspunkte_gdf = load_layer(args.anbindungspunkte, args.anbindungspunkte_layer)
        zentralitaeten = gdf_to_records(zentralitaeten_gdf, "hierarchiestufe")
        anbindungspunkte = gdf_to_records(anbindungspunkte_gdf, "strassenklasse")
        relations = build_verflechtungsmatrix(
            zentralitaeten, anbindungspunkte,
            include_quell_ziel=args.include_quell_ziel,
            include_binnen=args.include_binnen,
            include_durchgang=args.include_durchgang,
            regeln=verflechtungsregeln,
            anpassungen=verflechtungsanpassungen,
        )
    except ValueError as e:
        print("[ERROR] {0}".format(e), file=sys.stderr)
        return 1

    if not relations:
        print("[ERROR] Keine Relationen aus den Eingabe-Layern und gewaehlten Verkehrsarten ableitbar.", file=sys.stderr)
        return 1
    print("[INFO] {0} Relation(en) abgeleitet.".format(len(relations)), flush=True)

    if args.output_format == "gpkg":
        write_mode, next_relation_id = resolve_write_mode_and_next_relation_id(args.output, args.output_layer, id_field="id")
    else:
        # GeoJSON hat kein Mehr-Layer-/Append-Konzept wie GPKG -- jeder Lauf schreibt frisch.
        write_mode, next_relation_id = "w", 1
    if write_mode == "a":
        try:
            bestehende_spalten = set(gpd.read_file(args.output, layer=args.output_layer, rows=0).columns)
        except Exception:
            bestehende_spalten = None
        if bestehende_spalten is not None and "netzanpassung" not in bestehende_spalten:
            print(
                "[ERROR] Die bestehende Ausgabedatei {0} (Layer {1}) stammt aus einer "
                "aelteren Version ohne die Spalte 'netzanpassung'. Bitte die Ausgabedatei "
                "ueber 'Ausgabedatei loeschen...' zuruecksetzen oder einen neuen Pfad waehlen.".format(
                    args.output, args.output_layer
                ),
                file=sys.stderr,
            )
            return 1

    if next_relation_id > 1:
        shift = next_relation_id - 1
        for rel in relations:
            rel["relation_id"] += shift
        print(
            "[INFO] Bestehende Ergebnisse in {0} (Layer: {1}) bleiben erhalten, "
            "id wird ab {2} fortgesetzt.".format(args.output, args.output_layer, next_relation_id),
            flush=True,
        )

    all_rows = []
    for rel in relations:
        label = "[{0}] {1} -> {2} (VFS {3})".format(rel["verkehrsart"], rel["von_name"] or rel["von_id"],
                                                      rel["bis_name"] or rel["bis_id"], rel["vfs"])
        print("[INFO] Relation {0}: {1}".format(rel["relation_id"], label), flush=True)

        ll = luftlinie_km(rel["start_lon"], rel["start_lat"], rel["end_lon"], rel["end_lat"])
        route_args = make_route_args(rel, args, netzanpassung_regeln)

        try:
            nullfall_row = run_nullfall(route_args, ll)
        except Exception as e:
            print("[WARN] Relation {0}: Nullfall fehlgeschlagen ({1})".format(rel["relation_id"], e), flush=True)
            continue

        rows = [nullfall_row]
        if args.mode == "planfall":
            try:
                planfall_row = run_planfall(route_args, ll, nullfall_row["saq_ll_geschw"])
                rows.append(planfall_row)
            except RuntimeError as e:
                print("[WARN] Relation {0}: Planfall fehlgeschlagen ({1})".format(rel["relation_id"], e), flush=True)

        for row in rows:
            row["id"] = rel["relation_id"]
            for field in RELATION_FIELDS:
                row[field] = rel[field]
            if row["iterationsschritt"] == "nullfall":
                row["vorgabe_saq_iterationsschritt"] = "nullfall"
            else:
                row["vorgabe_saq_iterationsschritt"] = "planfall_{0}".format(row["vorgabe_saq"].lower())
            row["netzanpassung"] = netzanpassung_label
        all_rows.extend(rows)

    if not all_rows:
        print("[ERROR] Fuer keine Relation konnte eine Route berechnet werden.", file=sys.stderr)
        return 1

    columns = [
        "id", "vfs", "verkehrsart", "von_id", "bis_id", "von_name", "bis_name",
        "distance_km", "vorgabe_saq_iterationsschritt", "netzanpassung", "ll_geschw", "umwegfk",
        "saq_ll_geschw", "saq_umwegfk", "osm_way_ids", "geometry",
    ]
    gdf = gpd.GeoDataFrame(all_rows, geometry="geometry", crs="EPSG:4326")[columns]
    if args.output_format == "gpkg":
        gdf.to_file(args.output, layer=args.output_layer, driver="GPKG", mode=write_mode)
    else:
        gdf.to_file(args.output, driver="GeoJSON", mode=write_mode)

    print("[INFO] {0} Zeile(n) aus {1} Relation(en) geschrieben nach {2} (Layer: {3})".format(
        len(all_rows), len(relations), args.output, args.output_layer
    ), flush=True)
    return 0


def parse_args():
    parser = argparse.ArgumentParser(description="Netzbildung fuer die Verflechtungsmatrix ueber GraphHopper.")
    parser.add_argument("--zentralitaeten", type=str, required=True)
    parser.add_argument("--zentralitaeten_layer", type=str, default="zentralitaeten")
    parser.add_argument("--anbindungspunkte", type=str, required=True)
    parser.add_argument("--anbindungspunkte_layer", type=str, default="anbindungspunkte")
    parser.add_argument("--include_quell_ziel", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--include_binnen", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--include_durchgang", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--verflechtungsregeln", type=str, default=None,
                         help="JSON-Datei mit eigenen Verbindungsregeln (siehe relations.py); ohne Angabe Standard.")
    parser.add_argument("--verflechtungsanpassungen", type=str, default=None,
                        help="JSON-Datei mit angepassten/gestrichenen Verbindungen.")
    parser.add_argument("--gh_url", type=str, default="http://localhost:8988")
    parser.add_argument("--profile", type=str, default="truck_40t")
    parser.add_argument("--sensitive_condition", type=str, default="angebaut_sensibel == YES")
    parser.add_argument("--mode", type=str, choices=["nullfall", "planfall"], required=True)
    parser.add_argument("--vorgabe_saq", type=str, choices=list(string.ascii_uppercase[:6]), default=None,
                         help="Ziel-SAQ (A-F), erforderlich bei --mode planfall")
    parser.add_argument("--gamma_start", type=float, default=0.001)
    parser.add_argument("--gamma_step", type=float, default=0.01)
    parser.add_argument("--timeout", type=float, default=30.0)
    parser.add_argument("--output", type=str, required=True)
    parser.add_argument("--output_layer", type=str, default="netz_ergebnis")
    parser.add_argument(
        "--output_format", type=str, choices=["gpkg", "geojson"], default="gpkg",
        help="Ausgabeformat. 'gpkg' (Default, bisheriges Verhalten inkl. Mehrfachlauf-"
             "Append ueber --output_layer) oder 'geojson' (immer frischer Schreibvorgang, "
             "kein Layer-/Append-Konzept -- fuer die zustandslose Website-Variante).",
    )
    parser.add_argument(
        "--netzanpassung_regeln", type=str, default=None,
        help="Pfad zu einer JSON-Datei mit zusaetzlichen Netzanpassungs-Regeln "
             "(Liste von Objekten mit osm_ids/aktion/wert); ohne diese Option "
             "unveraendertes Verhalten wie bisher.",
    )
    parser.add_argument(
        "--netzanpassung_label", type=str, default=None,
        help="Wert fuer die Spalte 'netzanpassung', wenn --netzanpassung_regeln "
             "gesetzt ist (macht mehrere Netzanpassungs-Laeufe in derselben "
             "Ausgabedatei unterscheidbar). Ohne Angabe wird '{0}' verwendet; "
             "ohne --netzanpassung_regeln wirkungslos.".format(NETZANPASSUNG_LABEL),
    )

    args = parser.parse_args()
    if args.mode == "planfall" and args.vorgabe_saq is None:
        parser.error("--vorgabe_saq ist bei --mode planfall erforderlich")
    if not (args.include_quell_ziel or args.include_binnen or args.include_durchgang):
        parser.error("mindestens eine Verkehrsart muss aktiv sein")
    return args


if __name__ == "__main__":
    sys.exit(run(parse_args()))
