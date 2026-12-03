#!/usr/bin/env python3
"""Independent checks on the SYNTHETIC 10:00-12:00 Tatkal-window trace, reading only the CSV files."""
import collections
import csv
import datetime as dt
import os
import sys

d = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__))
trace = list(csv.DictReader(open(f"{d}/synthetic_irctc_trace_1000_1200.csv", encoding="utf-8")))
cat = {}
for r in csv.DictReader(open(f"{d}/synthetic_train_catalog.csv", encoding="utf-8")):
    cat[(r["train"], r["class"])] = r
BASE = dt.datetime(2026, 11, 23, 10, 0, 0)
TATKAL_AC = {"3A", "2A", "3E", "CC", "EC"}
TATKAL_NONAC = {"SL", "2S"}
errs = collections.Counter(); n = len(trace)


def ts(x): return dt.datetime.strptime(x[:23], "%Y-%m-%dT%H:%M:%S.%f")


prev = None; ids = set(); sess = {}
inv = collections.defaultdict(collections.Counter)
for r in trace:
    t = ts(r["request_timestamp"]); sec = (t - BASE).total_seconds()
    q, c, ut = r["quota"], r["class"], r["user_type"]
    n_ = int(r["num_passengers"])
    k = (dt.date.fromisoformat(r["journey_date"]) - BASE.date()).days
    if r["data_label"] != "SYNTHETIC": errs["label"] += 1
    if not (0 <= sec < 7200): errs["outside_window"] += 1
    if prev and t < prev: errs["unsorted"] += 1
    prev = t
    if r["request_id"] in ids: errs["dup_id"] += 1
    ids.add(r["request_id"])
    if ut not in ("INDIVIDUAL", "AGENT"): errs["user_type_value"] += 1
    if q not in ("GN", "LD", "SS", "DF", "TQ", "PT"): errs["quota"] += 1
    if (r["train"], c) not in cat: errs["class_not_on_train"] += 1
    if not (1 <= k <= 60): errs["journey_range"] += 1
    if q in ("TQ", "PT"):
        # Tatkal rules: next-day journey, no 1A, max 4 passengers, AC opens 10:00, non-AC 11:00,
        # agents barred for the first 30 minutes after each opening.
        if k != 1: errs["tatkal_not_next_day"] += 1
        if c not in TATKAL_AC and c not in TATKAL_NONAC: errs["tatkal_class"] += 1
        if n_ > 4: errs["tatkal_party_gt4"] += 1
        opening = 0 if c in TATKAL_AC else 3600
        if sec < opening: errs["tatkal_before_opening"] += 1
        if ut == "AGENT" and sec < opening + 1800: errs["agent_in_first_30min"] += 1
        if q == "PT" and r["final_status"] not in ("CNF", "regret"): errs["premium_tatkal_waitlisted"] += 1
    elif not (1 <= n_ <= 6): errs["pax"] += 1
    po, fs, rr = r["payment_outcome"], r["final_status"], r["regret_reason"]
    if po == "failure" and not (fs == "regret" and rr == "PAYMENT_FAILURE"): errs["fail_consistency"] += 1
    if po == "timeout" and not (fs == "regret" and rr == "PAYMENT_TIMEOUT"): errs["timeout_consistency"] += 1
    if po == "success":
        if fs in ("CNF", "RAC", "WL") and rr: errs["success_reason"] += 1
        if fs == "regret" and rr != "NO_AVAILABILITY_REFUNDED": errs["success_regret_reason"] += 1
    if fs not in ("CNF", "RAC", "WL", "regret"): errs["status_value"] += 1
    if float(r["queue_wait_s"]) < 0: errs["neg_wait"] += 1
    a = int(r["attempt_no"]); s = r["session_id"]
    if a != sess.get(s, 0) + 1: errs["attempt_seq"] += 1
    sess[s] = a
    if fs in ("CNF", "RAC", "WL"):
        pool = ("TQ" if q == "TQ" else "PT" if q == "PT" else "GEN") + "_" + fs
        inv[(r["train"], c, r["journey_date"])][pool] += n_

# no overselling of any pool (only bookings inside this window are counted: a necessary condition)
for (tr, c, jd), cnt in inv.items():
    row = cat[(tr, c)]
    gen_seats = sum(int(row[x]) for x in ("gn_seats", "ld_seats", "ss_seats", "df_seats"))
    if cnt["GEN_CNF"] > gen_seats: errs["oversold_general"] += 1
    if cnt["TQ_CNF"] > int(row["tq_seats"]): errs["oversold_tatkal"] += 1
    if cnt["PT_CNF"] > int(row["pt_seats"]): errs["oversold_premium_tatkal"] += 1
    if cnt["GEN_RAC"] > int(row["rac_cap"]): errs["oversold_rac"] += 1
    if cnt["GEN_WL"] > int(row["wl_cap"]): errs["oversold_wl"] += 1
    if cnt["TQ_WL"] > int(row["tqwl_cap"]): errs["oversold_tqwl"] += 1

# stricter: bookings issued in the window never exceed what was still free at 10:00
inv_path = f"{d}/synthetic_inventory_at_1000.csv"
if os.path.exists(inv_path):
    opened = {(r["train"], r["class"], r["journey_date"]): r for r in csv.DictReader(open(inv_path, encoding="utf-8"))}
    for key, cnt in inv.items():
        o = opened.get(key)
        if o is None:
            errs["missing_inventory_row"] += 1; continue
        gen_free = sum(int(o[x]) for x in ("gn_avail", "ld_avail", "ss_avail", "df_avail"))
        if cnt["GEN_CNF"] > gen_free: errs["exceeds_free_general"] += 1
        if cnt["TQ_CNF"] > int(o["tq_avail"]): errs["exceeds_free_tatkal"] += 1
        if cnt["PT_CNF"] > int(o["pt_avail"]): errs["exceeds_free_premium_tatkal"] += 1
        if cnt["GEN_RAC"] > int(o["rac_avail"]): errs["exceeds_free_rac"] += 1
        if cnt["GEN_WL"] > int(o["wl_avail"]): errs["exceeds_free_wl"] += 1
        if cnt["TQ_WL"] > int(o["tqwl_avail"]): errs["exceeds_free_tqwl"] += 1

# realism-layer checks
ref = {}
ref_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "reference", "ir_trains_datameet.csv")
if os.path.exists(ref_path):
    for r in csv.DictReader(open(ref_path, encoding="utf-8")):
        ref[r["number"]] = {h.split(":")[0]: int(h.split(":")[1]) for h in r["halts"].split("|")}
pnrs = set(); berths = set()
for r in trace:
    n_ = int(r["num_passengers"]); fs = r["final_status"]; q = r["quota"]
    ages = [int(x) for x in r["passenger_ages"].split("|")]; gens = r["passenger_genders"].split("|")
    if len(ages) != n_ or len(gens) != n_: errs["party_size"] += 1
    if q == "LD" and any(g != "F" for g in gens): errs["ld_not_female"] += 1
    if q == "SS" and any(x < (60 if g == "M" else 58) for x, g in zip(ages, gens)): errs["ss_not_senior"] += 1
    if q in ("SS", "DF") and n_ > 2: errs["ss_df_party_gt2"] += 1
    expect = float(r["queue_wait_s"]) + float(r["think_time_s"]) + float(r["payment_duration_s"])
    if abs((ts(r["commit_timestamp"]) - ts(r["request_timestamp"])).total_seconds() - expect) > 0.02:
        errs["commit_time_arith"] += 1     # three values each rounded to 0.01 s
    status = r["booking_status"].split(";") if r["booking_status"] else []
    if fs == "regret":
        if status or r["pnr"]: errs["regret_has_ticket"] += 1
    else:
        if len(status) != n_: errs["status_per_passenger"] += 1
        prefix = {"CNF": "CNF/", "RAC": "RAC ", "WL": "TQWL " if q == "TQ" else "GNWL "}[fs]
        if not status or not all(x.startswith(prefix) for x in status): errs["status_prefix"] += 1
        if len(r["pnr"]) != 10 or not r["pnr"].isdigit() or r["pnr"] in pnrs: errs["pnr"] += 1
        pnrs.add(r["pnr"])
        if fs == "CNF":
            for x in status:
                key = (r["train"], r["class"], r["journey_date"], x.split("/")[1], x.split("/")[2])
                if key in berths: errs["berth_double_allotted"] += 1
                berths.add(key)
    halts = ref.get(r["train"])
    if ref and halts is not None:
        a_, b_ = halts.get(r["boarding_station"]), halts.get(r["destination_station"])
        if a_ is None or b_ is None or b_ <= a_ or b_ - a_ != int(r["distance_km"]): errs["segment"] += 1
    elif ref:
        errs["train_not_in_reference"] += 1

print("rows", n, "sessions", len(sess))
print("violations:", dict(errs) if errs else "none")
