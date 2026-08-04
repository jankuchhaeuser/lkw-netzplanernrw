# -*- coding: utf-8 -*-
"""
Eigenstaendiges Kern-Skript zur Netzbildung (Nullfall/Planfall) fuer eine
einzelne Start-Ziel-Beziehung ueber einen lokalen GraphHopper-Server.

Methodik entspricht routing.py / der Netzbildungslogik aus der Dissertation
(Kapitel 6, Anhang 8/12), reduziert auf eine einzelne Relation ohne Datenbank
und ohne Verkehrsverflechtungsmatrix:

Nullfall:
    Gamma = 1 (keine Einschraenkung sensibler Kanten). Es wird eine Route
    berechnet und deren SAQ (RIN08, laengenbezogene Geschwindigkeit sowie
    Umwegfaktor) bestimmt.

Planfall:
    Der Widerstand (Prioritaet) auf als "sensibel" markierten Kanten wird
    ueber ein Custom Model mit einem Faktor Gamma multipliziert. Gamma wird
    von einem restriktiven Startwert (Kante wird stark gemieden) in
    Schritten der Weite Lambda bis 1.0 erhoeht. Die Schleife bricht ab,
    sobald die laengenbezogene-Geschwindigkeits-SAQ der aktuellen Route die
    Zielvorgabe (--vorgabe_saq) erreicht, das saq_limit (i. d. R. die SAQ
    des Nullfalls, falls die Zielvorgabe grundsaetzlich nicht erreichbar
    ist) erreicht, oder wenn Gamma = 1 erreicht ist.

Die Verkehrsverflechtungen (mehrere Relationen) sowie die uebergreifende
Auswertung sind bewusst nicht Teil dieses Skripts.

Aufruf ueber die Kommandozeile, z. B.:

python graphhopper_routing.py ^
    --start_lon 7.1500 --start_lat 51.2560 ^
    --end_lon 7.1462 --end_lat 51.2887 ^
    --gh_url http://localhost:8988 ^
    --profile truck_40t ^
    --mode planfall --vorgabe_saq C ^
    --output ergebnis.gpkg
"""

import argparse
import json
import os
import string
import sys
from datetime import datetime

import geopandas as gpd
import numpy as np
import polyline
import requests
from pyproj import Geod
from shapely.geometry import LineString

from calcsaq import Calcmetrics, Saq

_GEOD = Geod(ellps="WGS84")
# Wiederverwendete Session statt je Anfrage neuer TCP-Verbindung: ohne Session
# dauert jede einzelne GraphHopper-Anfrage ~2s (Verbindungsaufbau) statt ~10ms.
_SESSION = requests.Session()


def luftlinie_km(start_lon, start_lat, end_lon, end_lat):
    _, _, dist_m = _GEOD.inv(start_lon, start_lat, end_lon, end_lat)
    return dist_m / 1000


def resolve_write_mode_and_next_relation_id(output_path, output_layer, id_field="relation_id"):
    """
    Prueft, ob output_layer in output_path bereits existiert. Ergebnisse
    sollen bei wiederholten Laeufen erhalten bleiben (angehaengt) statt
    ueberschrieben zu werden. Liefert ("a", naechste_freie_id), falls der
    Layer bereits Daten enthaelt, sonst ("w", 1). id_field benennt die
    fortlaufende Kennung im Ausgabeschema (routing_ergebnis: "relation_id",
    netz_ergebnis: "id").
    """
    if not os.path.exists(output_path):
        return "w", 1
    try:
        existing_layers = list(gpd.list_layers(output_path)["name"])
    except Exception:
        return "w", 1
    if output_layer not in existing_layers:
        return "a", 1  # Datei existiert bereits, der Layer darin aber noch nicht
    try:
        existing = gpd.read_file(output_path, layer=output_layer)
    except Exception:
        return "a", 1
    if existing.empty or id_field not in existing.columns:
        return "a", 1
    return "a", int(existing[id_field].max()) + 1


# Netzanpassung (Kapitel 6.4.3 der Dissertation): zusaetzliche, vom Nutzer
# eingegebene Regeln je OSM-Way-ID, die als weitere priority-/speed-Eintraege
# in das Custom Model eingehen -- unabhaengig von der gamma-gesteuerten
# sensitive_condition-Regel oben.
NETZANPASSUNG_AKTIONEN = ("sperren", "geschwindigkeit_begrenzen", "prioritaet_aendern")
# Bewusst nicht 0: eine vollstaendige Sperrung (Faktor 0) kann dazu fuehren,
# dass GraphHopper ueberhaupt keine Route mehr findet. Empfehlung so aus der
# Dissertation (Kapitel 6.4.3).
NETZANPASSUNG_SPERR_FAKTOR = "0.01"


def _osm_id_bedingung(osm_ids):
    return " || ".join("osm_way_id == {0}".format(int(osm_id)) for osm_id in osm_ids)


def _netzanpassung_regel_zu_custom_model_eintrag(regel):
    """regel: dict mit 'osm_ids' (Liste[int]), 'aktion' (siehe NETZANPASSUNG_AKTIONEN),
    'wert' (float oder None, nur bei geschwindigkeit_begrenzen/prioritaet_aendern
    verwendet). Gibt (kategorie, custom_model_eintrag) zurueck, kategorie ist
    'priority' oder 'speed'."""
    bedingung = _osm_id_bedingung(regel["osm_ids"])
    aktion = regel["aktion"]
    if aktion == "sperren":
        return "priority", {"if": bedingung, "multiply_by": NETZANPASSUNG_SPERR_FAKTOR}
    if aktion == "geschwindigkeit_begrenzen":
        return "speed", {"if": bedingung, "limit_to": "{0}".format(regel["wert"])}
    if aktion == "prioritaet_aendern":
        return "priority", {"if": bedingung, "multiply_by": "{0}".format(regel["wert"])}
    raise ValueError("Unbekannte Netzanpassungs-Aktion: {0}".format(aktion))


def build_custom_model(sensitive_condition, gamma, netzanpassung_regeln=None):
    model = {
        "priority": [
            {"if": sensitive_condition, "multiply_by": "{0}".format(gamma)}
        ]
    }
    for regel in (netzanpassung_regeln or []):
        kategorie, eintrag = _netzanpassung_regel_zu_custom_model_eintrag(regel)
        model.setdefault(kategorie, []).append(eintrag)
    return model


def query_graphhopper(gh_url, start_lon, start_lat, end_lon, end_lat, profile, custom_model, timeout):
    url = gh_url.rstrip("/") + "/route"
    payload = {
        "points": [[start_lon, start_lat], [end_lon, end_lat]],
        "profile": profile,
        "instructions": False,
        "points_encoded": True,
        "custom_model": custom_model,
        "ch.disable": True,
        "details": ["osm_way_id"],
        "algorithm": "astarbi",
    }
    response = _SESSION.post(url, json=payload, headers={"Content-Type": "application/json"}, timeout=timeout)
    response.raise_for_status()
    return response.json()


def parse_path(json_response):
    path = json_response["paths"][0]
    coords = polyline.decode(path["points"])
    line = LineString([(lon, lat) for lat, lon in coords])
    osm_way_id_details = path.get("details", {}).get("osm_way_id", [])
    osm_way_ids = [segment[2] for segment in osm_way_id_details]

    return {
        "geometry": line,
        "distance_m": path["distance"],
        "distance_km": path["distance"] / 1000,
        "time_min": path["time"] / 1000 / 60,
        "weight": path["weight"],
        "ascend": path["ascend"],
        "descend": path["descend"],
        "osm_way_ids": json.dumps(osm_way_ids),
    }


def compute_saq(parsed, ll):
    zeit_h = parsed["time_min"] / 60
    ll_geschw = ll / zeit_h
    umwegfk = Calcmetrics.umwegfk(parsed["distance_km"], ll)

    parsed["ll_km"] = ll
    parsed["ll_geschw"] = ll_geschw
    parsed["umwegfk"] = umwegfk
    parsed["saq_ll_geschw"] = Saq.rin08_ll_geschw(ll, ll_geschw)
    parsed["saq_umwegfk"] = Saq.rin08_umwegfactor(ll, umwegfk)
    return parsed


def query_and_score(args, ll, gamma):
    # getattr statt args.netzanpassung_regeln direkt: die Einzelverbindungs-CLI
    # (parse_args() unten) kennt dieses Attribut bislang nicht, soll aber ohne
    # Aenderung weiterhin funktionieren (siehe core/netzbildung_batch.py fuer
    # den einzigen aktuellen Aufrufer, der es setzt).
    custom_model = build_custom_model(
        args.sensitive_condition, gamma,
        netzanpassung_regeln=getattr(args, "netzanpassung_regeln", None),
    )
    response = query_graphhopper(
        args.gh_url, args.start_lon, args.start_lat, args.end_lon, args.end_lat,
        args.profile, custom_model, args.timeout,
    )
    parsed = parse_path(response)
    return compute_saq(parsed, ll)


def run_nullfall(args, ll):
    gamma = 1.0
    parsed = query_and_score(args, ll, gamma)
    parsed["gamma"] = gamma
    parsed["relation_id"] = args.relation_id
    parsed["iterationsschritt"] = "nullfall"
    parsed["nullfall_bewertung"] = parsed["saq_ll_geschw"]
    parsed["vorgabe_saq"] = None
    print(
        "[INFO] Nullfall: {0:.2f} km, {1:.1f} min, SAQ (ll_geschw)={2}, SAQ (umwegfk)={3}".format(
            parsed["distance_km"], parsed["time_min"], parsed["saq_ll_geschw"], parsed["saq_umwegfk"]
        ),
        flush=True,
    )
    return parsed


def gamma_werte(gamma_start, gamma_step):
    gammawerte = np.concatenate([
        np.array([gamma_start]),
        np.arange(gamma_start, 1.0, gamma_step),
    ])
    gammawerte = np.append(gammawerte, 1.0)
    return gammawerte


def run_planfall(args, ll, saq_nullfall):
    saq_gut = list(string.ascii_uppercase[:string.ascii_uppercase.index(args.vorgabe_saq) + 1])
    if saq_nullfall not in saq_gut:
        saq_limit = saq_nullfall
    else:
        saq_limit = saq_gut[-1]

    accepted = None
    for gamma in gamma_werte(args.gamma_start, args.gamma_step):
        gamma = float(gamma)
        try:
            parsed = query_and_score(args, ll, gamma)
        except (requests.RequestException, KeyError, IndexError) as e:
            print("[WARN] Gamma {0:.4f}: Anfrage fehlgeschlagen ({1})".format(gamma, e), flush=True)
            continue

        saq_ll_geschw = parsed["saq_ll_geschw"]
        print(
            "[INFO] Gamma {0:.4f}: {1:.2f} km, {2:.1f} min, SAQ={3} (Ziel: {4}, Limit: {5})".format(
                gamma, parsed["distance_km"], parsed["time_min"], saq_ll_geschw, args.vorgabe_saq, saq_limit
            ),
            flush=True,
        )

        if saq_ll_geschw == saq_limit or saq_ll_geschw in saq_gut:
            print("[INFO] Zielvorgabe erreicht bei Gamma {0:.4f} (SAQ {1})".format(gamma, saq_ll_geschw), flush=True)
            accepted = parsed
            accepted["gamma"] = gamma
            break
        if gamma == 1.0:
            print("[INFO] Gamma = 1 erreicht, keine bessere SAQ moeglich, uebernehme Nullfall-Zustand.", flush=True)
            accepted = parsed
            accepted["gamma"] = gamma
            break

    if accepted is None:
        raise RuntimeError("Planfall-Schleife konnte keine gueltige Route ermitteln.")

    accepted["relation_id"] = args.relation_id
    accepted["iterationsschritt"] = "planfall"
    accepted["nullfall_bewertung"] = saq_nullfall
    accepted["vorgabe_saq"] = args.vorgabe_saq
    return accepted


def run(args):
    ll = luftlinie_km(args.start_lon, args.start_lat, args.end_lon, args.end_lat)
    print("[INFO] Luftlinienentfernung: {0:.2f} km".format(ll), flush=True)

    write_mode, next_relation_id = resolve_write_mode_and_next_relation_id(args.output, args.output_layer)
    if args.relation_id is None:
        args.relation_id = next_relation_id
    if write_mode == "a":
        print(
            "[INFO] Bestehende Ergebnisse in {0} (Layer: {1}) bleiben erhalten, "
            "neue Zeile(n) werden angehaengt (relation_id={2}).".format(
                args.output, args.output_layer, args.relation_id
            ), flush=True,
        )

    rows = []
    try:
        nullfall_row = run_nullfall(args, ll)
    except (requests.RequestException, KeyError, IndexError) as e:
        print("[ERROR] Nullfall-Anfrage fehlgeschlagen: {0}".format(e), file=sys.stderr)
        return 1

    if args.mode == "nullfall":
        rows.append(nullfall_row)
    else:
        rows.append(nullfall_row)
        try:
            planfall_row = run_planfall(args, ll, nullfall_row["saq_ll_geschw"])
        except RuntimeError as e:
            print("[ERROR] {0}".format(e), file=sys.stderr)
            return 1
        rows.append(planfall_row)

    berechnet_am = datetime.now().isoformat(timespec="seconds")
    for row in rows:
        row["berechnet_am"] = berechnet_am

    columns = [
        "relation_id", "berechnet_am", "iterationsschritt", "vorgabe_saq", "gamma", "distance_km", "distance_m",
        "time_min", "weight", "ascend", "descend", "ll_km", "ll_geschw", "umwegfk",
        "saq_ll_geschw", "saq_umwegfk", "nullfall_bewertung", "osm_way_ids", "geometry",
    ]
    gdf = gpd.GeoDataFrame(rows, geometry="geometry", crs="EPSG:4326")[columns]
    gdf.to_file(args.output, layer=args.output_layer, driver="GPKG", mode=write_mode)

    print("[INFO] {0} Zeile(n) geschrieben nach {1} (Layer: {2})".format(
        len(rows), args.output, args.output_layer
    ), flush=True)
    return 0


def parse_args():
    parser = argparse.ArgumentParser(description="Netzbildung (Nullfall/Planfall) fuer eine Lkw-Relation ueber GraphHopper.")
    parser.add_argument("--start_lon", type=float, required=True)
    parser.add_argument("--start_lat", type=float, required=True)
    parser.add_argument("--end_lon", type=float, required=True)
    parser.add_argument("--end_lat", type=float, required=True)
    parser.add_argument("--gh_url", type=str, default="http://localhost:8988")
    parser.add_argument("--profile", type=str, default="truck_40t")
    parser.add_argument("--sensitive_condition", type=str, default="angebaut_sensibel == YES")
    parser.add_argument("--mode", type=str, choices=["nullfall", "planfall"], required=True)
    parser.add_argument("--vorgabe_saq", type=str, choices=list(string.ascii_uppercase[:6]), default=None,
                         help="Ziel-SAQ (A-F), erforderlich bei --mode planfall")
    parser.add_argument("--gamma_start", type=float, default=0.001)
    parser.add_argument("--gamma_step", type=float, default=0.01)
    parser.add_argument("--relation_id", type=int, default=None,
                         help="Standardmaessig automatisch fortlaufend ab bestehenden Ergebnissen in --output vergeben")
    parser.add_argument("--timeout", type=float, default=30.0)
    parser.add_argument("--output", type=str, required=True, help="Pfad zum Ausgabe-GeoPackage")
    parser.add_argument("--output_layer", type=str, default="routing_ergebnis")

    args = parser.parse_args()
    if args.mode == "planfall" and args.vorgabe_saq is None:
        parser.error("--vorgabe_saq ist bei --mode planfall erforderlich")
    return args


if __name__ == "__main__":
    sys.exit(run(parse_args()))
