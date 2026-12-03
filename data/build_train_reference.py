#!/usr/bin/env python3
"""
Build the REAL train reference files used by the synthetic trace generator.

Source: datameet "Indian Railways Data" (https://github.com/datameet/railways), released
under CC0 (public domain). It is a public timetable snapshot (~2016): train numbers,
names, types, classes, origin/destination, distance and every scheduled stop.

Nothing in these files is booking data. They only describe which trains exist and where
they stop; all booking requests in the trace remain SYNTHETIC.

Usage:
    python build_train_reference.py <folder containing trains.json schedules.json stations.json>
Outputs (next to this script, in reference/):
    ir_trains_datameet.csv    one row per reserved long-distance train with its halts
    ir_stations_datameet.csv  station code -> name, state, zone
"""
import csv
import json
import math
import os
import sys
from collections import defaultdict

RESERVED_TYPES = {"Exp", "SF", "Raj", "Drnt", "Shtb", "JShtb", "GR", "Mail", "SKr"}
TYPE_NAMES = {"Exp": "EXP", "SF": "SF", "Raj": "RAJ", "Drnt": "DRNT", "Shtb": "SHTB",
              "JShtb": "JSHTB", "GR": "GR", "Mail": "MAIL", "SKr": "SKR"}


def haversine_km(a, b):
    lon1, lat1, lon2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(h))


def class_list(p):
    """Map datameet class flags to IRCTC class codes."""
    t = p["type"]
    out = []
    if p.get("first_ac"):
        out.append("EC" if t in ("Shtb", "JShtb") else "1A")
    if p.get("second_ac"): out.append("2A")
    if p.get("third_ac"): out.append("3A")
    if p.get("sleeper"): out.append("SL")
    if p.get("chair_car"): out.append("CC")
    if t == "JShtb" or (p.get("chair_car") and not p.get("sleeper") and t in ("Exp", "SF")):
        out.append("2S")          # second sitting is sold as a reserved class on day-time trains
    return out


def main(src):
    trains = [f["properties"] for f in json.load(open(os.path.join(src, "trains.json"), encoding="utf-8"))["features"]]
    stations = {}
    for f in json.load(open(os.path.join(src, "stations.json"), encoding="utf-8"))["features"]:
        p = f["properties"]
        stations[p["code"]] = dict(name=p.get("name") or p["code"], state=p.get("state") or "", zone=p.get("zone") or "",
                                   xy=tuple(f["geometry"]["coordinates"]) if f.get("geometry") else None)
    sched = defaultdict(list)
    for s in json.load(open(os.path.join(src, "schedules.json"), encoding="utf-8")):
        sched[s["train_number"]].append(s)

    out_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "reference")
    os.makedirs(out_dir, exist_ok=True)
    used_codes = set()
    rows = []
    for p in trains:
        num = p.get("number") or ""
        if p.get("type") not in RESERVED_TYPES or not (num.isdigit() and len(num) == 5) or num[0] == "0":
            continue                                   # 0xxxx = temporary specials; "-Slip" = slip coaches
        dist = p.get("distance") or 0
        classes = class_list(p)
        if dist < 100 or not classes:
            continue
        stops = sched.get(num, [])
        if len(stops) < 2:
            continue
        stops.sort(key=lambda s: (s["day"] or 0, s["departure"] if s["departure"] not in (None, "None") else "99", s["id"]))
        # cumulative great-circle distance along every scheduled point, scaled to the published route length
        cum = [0.0]
        for a, b in zip(stops, stops[1:]):
            xa = stations.get(a["station_code"], {}).get("xy"); xb = stations.get(b["station_code"], {}).get("xy")
            cum.append(cum[-1] + (haversine_km(xa, xb) if xa and xb else 0.0))
        scale = dist / cum[-1] if cum[-1] > 0 else 0.0
        halts = []
        for i, s in enumerate(stops):
            first, last = i == 0, i == len(stops) - 1
            dwell = s["arrival"] not in (None, "None") and s["departure"] not in (None, "None") and s["arrival"] != s["departure"]
            if first or last or dwell:
                km = int(round(cum[i] * scale)) if scale else 0
                if halts and (halts[-1][0] == s["station_code"] or (km <= halts[-1][1] and not last)):
                    continue                   # duplicate stop, or a station without coordinates (no km gain)
                if last and halts and km <= halts[-1][1]:
                    halts.pop()                # keep the real terminus rather than the km-less halt before it
                halts.append((s["station_code"], km))
                used_codes.add(s["station_code"])
        if len(halts) < 2 or halts[-1][1] <= 0:
            continue
        rows.append(dict(number=num, name=p["name"], type=TYPE_NAMES[p["type"]], zone=p.get("zone") or "",
                         from_code=p["from_station_code"], to_code=p["to_station_code"], distance_km=dist,
                         departure=p.get("departure") or "", classes="|".join(classes),
                         halts="|".join(f"{c}:{k}" for c, k in halts)))
    rows.sort(key=lambda r: r["number"])
    with open(os.path.join(out_dir, "ir_trains_datameet.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()), lineterminator="\n")
        w.writeheader(); w.writerows(rows)
    with open(os.path.join(out_dir, "ir_stations_datameet.csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["code", "name", "state", "zone"])
        for code in sorted(used_codes):
            s = stations.get(code, dict(name=code, state="", zone=""))
            w.writerow([code, s["name"], s["state"], s["zone"]])
    print(f"wrote {len(rows)} trains, {len(used_codes)} stations to {out_dir}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else ".")
