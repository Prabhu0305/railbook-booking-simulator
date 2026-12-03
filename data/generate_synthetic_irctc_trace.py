#!/usr/bin/env python3
"""
SYNTHETIC IRCTC-style Tatkal-window booking trace generator.

*** EVERY BOOKING THIS SCRIPT PRODUCES IS SYNTHETIC. It is NOT IRCTC data. ***
Train numbers, names, classes and routes are REAL public timetable entries (datameet, CC0).

Window : 10:00:00-12:00:00 IST on one booking day.
         10:00 Tatkal opens for AC classes, 11:00 Tatkal opens for non-AC classes (journey = next day);
         general advance-reservation (ARP) bookings for dates 1..60 days ahead continue throughout.
Seed   : fixed (SEED below) -> identical output on every run (same numpy version)
Inputs : the PARAMS block (every value is documented in DATA_CARD.md)
         reference/ir_trains_datameet.csv (REAL public timetable, CC0; build_train_reference.py)
Outputs: synthetic_irctc_trace_1000_1200.csv, synthetic_train_catalog.csv, DATA_CARD.md

Run:  python3 generate_synthetic_irctc_trace.py --outdir .
"""
import argparse
import csv
import datetime as dt
import heapq
import math
import os

import numpy as np

SEED = 20261122
TRACE_DATE = dt.date(2026, 11, 23)     # synthetic booking day (Monday); Tatkal journey date = next day
WINDOW_START = dt.time(10, 0, 0)
T_END = 7200.0                         # seconds in the 10:00-12:00 window
TZ = "+05:30"
N_TRAINS = 1935                        # all reserved long-distance trains in the reference timetable
TRACE_FILE = "synthetic_irctc_trace_1000_1200.csv"
INVENTORY_FILE = "synthetic_inventory_at_1000.csv"   # seats still free at 10:00 per train/class/date
TATKAL_AC = ("3A", "2A", "3E", "CC", "EC")      # Tatkal opens 10:00 (no Tatkal in 1A)
TATKAL_NONAC = ("SL", "2S")                       # Tatkal opens 11:00
STREAMS = {
    # name: (opening offset s, eligible classes, Tatkal?)
    "TATKAL_AC": (0.0, TATKAL_AC, True),
    "TATKAL_NONAC": (3600.0, TATKAL_NONAC, True),
    "GENERAL": (0.0, None, False),
}

# --------------------------------------------------------------------------------------
# PARAMS. "ANCHOR" = tied to a published figure; "DERIVED" = computed from anchors;
# "CALIBRATED" = fitted to hit an anchor; "ASSUMED" = no public figure found.
# --------------------------------------------------------------------------------------
PARAMS = dict(
    # --- volume anchors ---
    daily_online_tickets=1_453_000,      # ANCHOR S2: IRCTC avg tickets/day FY2025-26
    tatkal_tickets_day=225_000,          # ANCHOR S7: ~2.25 lakh Tatkal tickets/day online
    tatkal_ac_tickets_day=107_454,       # ANCHOR S7: 67,159 AC Tatkal tickets in first 10 min = 62.5%
    general_share_per_hour=0.03,         # ASSUMED: non-Tatkal share of the day's tickets per hour, 10-12
    # --- Tatkal opening shape (ASSUMED; tuned to the S7 per-minute shares) ---
    tk_mix_burst=0.17, tk_mix_decay=0.50,    # remaining weight = steady component until 12:00
    tk_burst_median_s=8.0, tk_burst_sigma=1.0,
    tk_decay_tau_s=900.0,
    gen_steady_ramp=0.05,
    mod_phi=0.80, mod_sigma=0.15, mod_block_s=20.0,   # slow random rate modulation (no fixed pattern)
    # --- user population ---
    p_agent_general=0.085,               # ASSUMED agent share of general bookings
    p_agent_tatkal=0.12,                 # ASSUMED agent share of Tatkal requests after the 30-min ban (S8)
    p60_general=0.12,                    # ASSUMED share of general requests for the day-60 date (opened 08:00)
    # --- booking shape (ASSUMED) ---
    pax_p=[0.38, 0.27, 0.12, 0.12, 0.04, 0.07],
    pax_p_agent=[0.18, 0.22, 0.15, 0.20, 0.08, 0.17],
    pax_p_tatkal=[0.42, 0.30, 0.15, 0.13],            # Tatkal: max 4 passengers per PNR (S8/S9 rules)
    pax_p_tatkal_agent=[0.20, 0.30, 0.22, 0.28],
    quota_p=[0.905, 0.040, 0.045, 0.010],             # GN, LD, SS, DF for general bookings
    p_premium_tatkal=0.15,                            # share of Tatkal requests choosing Premium Tatkal
    pop_sigma=0.85, demand_exp=1.15, tatkal_demand_exp=1.35,
    sold_exp=0.90, sold_sigma=0.45, sold_scale=3.0, sold_day60=0.55,
    tatkal_frac=0.25, pt_frac_of_tatkal=0.30, tqwl_frac=0.60,
    p_research=0.75, max_research=2,
    p_rac=0.90, p_wl_near=0.90, p_wl_mid=0.75, p_wl_far=0.60,
    p_tqwl_near=0.60, p_tqwl_mid=0.40, p_tqwl_far=0.25, p_pt_proceed=0.85,
    rac_frac=0.07, wl_frac_sl3a=0.70, wl_frac_other=0.50,
    pool_frac=[0.89, 0.06, 0.04, 0.01],
    # --- queue (ASSUMED, no public figure) ---
    queue_cap_per_s=1000.0, queue_ar_phi=0.97, queue_ar_sigma=0.04,
    # --- payment (ASSUMED, no public figure) ---
    pay_fail_base=0.040, pay_timeout_base=0.011,
    pay_agent_factor=0.5,
    retry_p_fail=0.62, retry_p_timeout=0.40, retry_max_attempt=3,
    think_median_s=80.0, think_sigma=0.50, think_median_agent_s=45.0, think_sigma_agent=0.40,
    think_median_retry_s=50.0, think_median_tatkal_s=27.0, think_sigma_tatkal=0.60,
    pay_ok_median_s=35.0, pay_fail_median_s=22.0, timeout_s=(240.0, 420.0),
)
# Candidate arrivals per stream before view/decision filtering; fitted so issued tickets hit the
# volume anchors (run with --probe to check). Fixed constants, not re-fit at run time.
CALIBRATED = dict(TATKAL_AC=450000, TATKAL_NONAC=300000, GENERAL=246000)

CLASS_BASE_W = {"SL": 0.40, "3A": 0.28, "3E": 0.05, "2A": 0.14, "1A": 0.03,
                "CC": 0.55, "EC": 0.12, "2S": 0.28}
CLASS_SEATS_PER_COACH = {"SL": 72, "3A": 72, "3E": 80, "2A": 46, "1A": 18, "CC": 78, "EC": 52, "2S": 108}
QUOTAS = ["GN", "LD", "SS", "DF", "TQ", "PT"]
QIDX = {q: i for i, q in enumerate(QUOTAS)}
# Tatkal charge: share of base fare with minimum and maximum (INR); approximate slabs (ASSUMED).
TATKAL_CHARGE = {"SL": (0.30, 100, 200), "3A": (0.30, 300, 400), "3E": (0.30, 300, 400), "2A": (0.30, 400, 500),
                 "CC": (0.30, 125, 225), "EC": (0.30, 400, 500), "2S": (0.10, 10, 15)}

REFERENCE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "reference")
# ASSUMED: relative demand pull of each train type (multiplies the lognormal popularity).
TYPE_POP_FACTOR = {"RAJ": 1.8, "DRNT": 1.5, "SHTB": 1.5, "SF": 1.15, "EXP": 1.0, "MAIL": 1.0,
                   "GR": 1.2, "JSHTB": 1.1, "SKR": 1.2}


def load_reference_trains():
    """REAL public timetable entries (datameet, CC0): number, name, type, classes, halts with km."""
    path = os.path.join(REFERENCE_DIR, "ir_trains_datameet.csv")
    out = []
    with open(path, newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            halts = [(c, int(k)) for c, k in (h.split(":") for h in r["halts"].split("|"))]
            out.append(dict(number=r["number"], name=r["name"], type=r["type"], zone=r["zone"],
                            from_code=r["from_code"], to_code=r["to_code"], distance=int(r["distance_km"]),
                            departure=r["departure"], classes=r["classes"].split("|"), halts=halts))
    return out


def coach_counts(rng, ty, classes):
    """ASSUMED coach composition per class, by train type (real rakes vary; not published per train)."""
    has = set(classes)
    cls = {}
    if ty == "RAJ" or (ty == "DRNT" and "SL" not in has):
        if "1A" in has: cls["1A"] = 1
        if "2A" in has: cls["2A"] = int(rng.integers(3, 6))
        if "3A" in has: cls["3A"] = int(rng.integers(8, 13))
    elif ty == "SHTB":
        if "EC" in has: cls["EC"] = int(rng.integers(1, 3))
        if "CC" in has: cls["CC"] = int(rng.integers(8, 15))
    elif ty == "GR":
        if "3A" in has: cls["3A"] = int(rng.integers(10, 17))
        if "SL" in has: cls["SL"] = int(rng.integers(2, 5))
        if "2A" in has: cls["2A"] = 1
    else:
        rng_counts = {"SL": (6, 12), "3A": (2, 7), "2A": (1, 3), "1A": (1, 2), "CC": (2, 6), "2S": (4, 9), "EC": (1, 2)}
        if ty == "DRNT": rng_counts.update({"SL": (5, 9), "3A": (4, 9)})
        if ty == "JSHTB": rng_counts.update({"CC": (2, 5), "2S": (6, 11)})
        if "SL" not in has and "CC" in has and ty in ("SF", "EXP"): rng_counts.update({"CC": (3, 7), "2S": (6, 11)})
        for c in classes:
            lo, hi = rng_counts.get(c, (1, 2))
            cls[c] = int(rng.integers(lo, hi))
    if not cls:
        for c in classes:
            cls[c] = 1
    return cls


def build_catalog(rng):
    """Train catalog: REAL train numbers/names/routes/classes (datameet CC0 timetable);
    coach counts, seat pools and popularity are ASSUMED."""
    ref = load_reference_trains()
    n_trains = min(N_TRAINS, len(ref))
    pick = np.sort(rng.choice(len(ref), size=n_trains, replace=False))
    trains = []
    for i in pick:
        r = ref[int(i)]
        cls = coach_counts(rng, r["type"], r["classes"])
        trains.append(dict(id=r["number"], name=r["name"], type=r["type"], zone=r["zone"],
                           from_code=r["from_code"], to_code=r["to_code"], distance=r["distance"],
                           departure=r["departure"], halts=r["halts"],
                           coaches=cls, cls={c: n * CLASS_SEATS_PER_COACH[c] for c, n in cls.items()}))
    pop = rng.lognormal(0.0, PARAMS["pop_sigma"], n_trains) * np.array([TYPE_POP_FACTOR.get(t["type"], 1.0) for t in trains])
    pop = pop / pop.mean()
    for t, p in zip(trains, pop):
        t["pop"] = float(p)
    return trains


# ---------------------------------- realism layer ----------------------------------------
# Everything below is drawn from its own RNG stream ([SEED, 5]) so it never shifts the
# calibrated arrival / queue / payment / inventory streams.
COACH_PREFIX = {"SL": "S", "3A": "B", "3E": "M", "2A": "A", "1A": "H", "CC": "C", "EC": "E", "2S": "D"}
BERTH_PATTERN = {
    "SL": ["LB", "MB", "UB", "LB", "MB", "UB", "SL", "SU"], "3A": ["LB", "MB", "UB", "LB", "MB", "UB", "SL", "SU"],
    "3E": ["LB", "MB", "UB", "LB", "MB", "UB", "SL", "SU"], "2A": ["LB", "UB", "LB", "UB", "SL", "SU"],
    "1A": ["LB", "UB", "LB", "UB"], "CC": ["WS", "MS", "AS", "AS", "WS"], "EC": ["WS", "AS", "AS", "WS"],
    "2S": ["WS", "MS", "AS", "AS", "MS", "WS"],
}
# ASSUMED approximate tariff (INR): per-km rate, minimum chargeable km, reservation charge, superfast charge.
TARIFF = {"SL": (0.45, 200, 20, 30), "3A": (1.18, 300, 40, 45), "3E": (1.10, 300, 40, 45), "2A": (1.70, 300, 50, 45),
          "1A": (2.85, 300, 60, 75), "CC": (0.95, 50, 40, 45), "EC": (2.05, 50, 60, 75), "2S": (0.30, 50, 15, 15)}
AC_CLASSES = {"3A", "3E", "2A", "1A", "CC", "EC"}
SUPERFAST_TYPES = {"SF", "RAJ", "DRNT", "SHTB", "GR", "JSHTB"}
PREMIUM_FACTOR = {"RAJ": 1.30, "DRNT": 1.25, "SHTB": 1.30, "GR": 0.70}
# ASSUMED payment-mode mix and relative failure / duration factors (normalised to mean 1 below).
PAY_MODES = ["UPI", "CARD", "NETBANKING", "WALLET"]
PAY_MODE_P = [0.60, 0.15, 0.13, 0.12]
PAY_MODE_P_AGENT = [0.15, 0.05, 0.35, 0.45]
PAY_FAIL_FACTOR = np.array([1.00, 1.25, 1.35, 0.45])
PAY_DUR_FACTOR = np.array([0.75, 1.15, 1.50, 0.45])
PAY_FAIL_FACTOR = PAY_FAIL_FACTOR / float(np.dot(PAY_MODE_P, PAY_FAIL_FACTOR))
PAY_DUR_FACTOR = PAY_DUR_FACTOR / float(np.dot(PAY_MODE_P, PAY_DUR_FACTOR))
P_APP_CHANNEL = 0.58                     # ASSUMED share of individual bookings made in the mobile app
# PNR first digit by the PRS region of the train's zone (approximate convention, ASSUMED).
PNR_REGION_DIGITS = {"SCR": "1", "NR": "2", "NCR": "2", "NWR": "2", "NER": "3", "SR": "4", "SWR": "4",
                     "ER": "6", "SER": "6", "ECR": "6", "NFR": "7", "ECoR": "6", "SECR": "6",
                     "CR": "8", "WR": "8", "WCR": "9"}


def sample_party(en, n, quota):
    """Passenger ages/genders consistent with the quota rules (LD = women; SS = seniors)."""
    def adult():
        return int(min(75, 18 + en.gamma(2.2, 8.0)))
    ages, genders = [], []
    for i in range(n):
        if quota == "SS":
            g = "M" if en.random() < 0.55 else "F"
            a = int(en.integers(60 if g == "M" else 58, 86))
        elif quota == "LD":
            g = "F"
            a = int(en.integers(5, 18)) if (i > 0 and en.random() < 0.20) else adult()
        else:
            g = ("M" if en.random() < 0.65 else "F") if i == 0 else ("M" if en.random() < 0.5 else "F")
            if i == 0:
                a = adult()
            elif n >= 3 and en.random() < 0.25:
                a = int(en.integers(5, 18))
            elif en.random() < 0.10:
                a = int(en.integers(60, 82))
            else:
                a = adult()
        ages.append(a); genders.append(g)
    return ages, genders


def sample_segment(en, train):
    """Boarding and destination halts along the real route; returns (from, to, km)."""
    h = train["halts"]
    if len(h) == 2 or en.random() < 0.35:
        i, j = 0, len(h) - 1
    else:
        i = int(en.integers(0, len(h) - 1)); j = int(en.integers(i + 1, len(h)))
    km = max(1, h[j][1] - h[i][1])
    return h[i][0], h[j][0], km


def fare_for(cname, ttype, km, quota, pt_mult=1.0):
    """Approximate fare per passenger (ASSUMED tariff) incl. Tatkal charge and Premium Tatkal surge."""
    rate, min_km, res, sf = TARIFF[cname]
    base = rate * max(km, min_km)
    extra = 0.0
    if quota in ("TQ", "PT"):
        pct, lo, hi = TATKAL_CHARGE[cname]
        extra = min(hi, max(lo, pct * base))
    fare = (base + res + (sf if ttype in SUPERFAST_TYPES else 0) + extra) * PREMIUM_FACTOR.get(ttype, 1.0)
    if quota == "PT":
        fare *= pt_mult
    if cname in AC_CLASSES:
        fare *= 1.05
    return int(5 * round(fare / 5))


def sample_stream_times(rng, mod_rng, n, offset, tatkal):
    """Arrival times (s after 10:00) for one demand stream, thinned by a slow random modulation."""
    P = PARAMS
    span = T_END - offset
    if tatkal:
        comp = rng.choice(3, size=n, p=[P["tk_mix_burst"], P["tk_mix_decay"], 1 - P["tk_mix_burst"] - P["tk_mix_decay"]])
    else:
        comp = np.full(n, 2)
    t = np.empty(n)
    for c in range(3):
        idx = np.where(comp == c)[0]
        out = np.empty(len(idx)); todo = np.arange(len(idx))
        while len(todo):
            m = len(todo)
            if c == 0:
                x = rng.lognormal(math.log(P["tk_burst_median_s"]), P["tk_burst_sigma"], m)
            elif c == 1:
                x = rng.exponential(P["tk_decay_tau_s"], m)
            else:
                r = P["gen_steady_ramp"]; u = rng.random(m); a = r / 2.0
                x = (-1 + np.sqrt(1 + 4 * a * u * (1 + r / 2.0))) / (2 * a) * span
            ok = x < span
            out[todo[ok]] = x[ok]; todo = todo[~ok]
        t[idx] = out
    nb = int(T_END / P["mod_block_s"]) + 1
    x = np.empty(nb); x[0] = mod_rng.normal(0, P["mod_sigma"] / math.sqrt(1 - P["mod_phi"] ** 2))
    eps = mod_rng.normal(0, P["mod_sigma"], nb)
    for i in range(1, nb):
        x[i] = P["mod_phi"] * x[i - 1] + eps[i]
    acc = np.minimum(1.0, np.exp(x - 0.45)); mean_acc = acc.mean()
    t = t + offset
    w = np.minimum(1.0, (t - offset) / 600.0)       # an opening burst is not modulated; modulation phases in
    acc_t = mean_acc * (acc[(t // P["mod_block_s"]).astype(int)] / mean_acc) ** w
    keep = rng.random(n) < np.minimum(1.0, acc_t)
    return np.sort(t[keep])


class Sim:
    def __init__(self, rng, trains):
        self.rng = rng
        self.trains = trains
        P = PARAMS
        # per-stream train/class pickers (Tatkal demand is more concentrated on popular trains)
        self.pick = {}
        for name, (_, eligible, tatkal) in STREAMS.items():
            names_l, cums, weights = [], [], []
            for t in trains:
                names = [c for c in t["cls"] if eligible is None or c in eligible]
                if names:
                    w = np.array([CLASS_BASE_W[c] for c in names]); cum = np.cumsum(w / w.sum())
                else:
                    cum = np.array([1.0])
                names_l.append(names); cums.append(cum)
                weights.append(t["pop"] ** P["tatkal_demand_exp" if tatkal else "demand_exp"] if names else 0.0)
            dw = np.array(weights); dw = dw / dw.sum()
            self.pick[name] = (np.cumsum(dw), names_l, cums)
        wd = {}
        fest = rng.choice(np.arange(8, 51), size=3, replace=False)
        for k in range(1, 60):
            d = TRACE_DATE + dt.timedelta(days=k)
            w = math.exp(-k / 25.0) + 0.10
            w *= {4: 1.3, 5: 1.1, 6: 1.3}.get(d.weekday(), 1.0)
            for f in fest:
                if k == f: w *= 2.8
                elif abs(k - f) == 1: w *= 1.5
            wd[k] = w
        w = np.array([wd[k] for k in range(1, 60)]); self.cum_k = np.cumsum(w / w.sum())
        self.fest = sorted(int(f) for f in fest)
        n = int(T_END) + 2000
        z = np.empty(n); z[0] = 0.0
        e = rng.normal(0, P["queue_ar_sigma"], n)
        for i in range(1, n):
            z[i] = P["queue_ar_phi"] * z[i - 1] + e[i]
        cap = P["queue_cap_per_s"] * np.exp(np.clip(z, -0.4, 0.4))
        self.brownouts = []
        for _ in range(2):
            s = rng.uniform(30, 7000); d = rng.uniform(20, 50)
            cap[int(s):int(s + d)] *= 0.35
            self.brownouts.append((round(s, 1), round(d, 1)))
        self.cap = cap
        self.incidents = []
        for _ in range(3):
            s = rng.uniform(120, 6900); d = rng.uniform(90, 240); m = rng.uniform(2.5, 4.0)
            self.incidents.append((s, s + d, m))
        self.B = 0.0; self.Bt = 0.0
        self.inv = {}
        self.inv_open = {}               # availability of each (train, class, date) at 10:00, before any request
        self.berth_next = {}
        self.pnrs = set()

    def pick_train_class(self, stream, u_train, u_class):
        cum_dw, names_l, cums = self.pick[stream]
        tr = int(min(np.searchsorted(cum_dw, u_train), len(cum_dw) - 1))
        names = names_l[tr]
        cname = names[int(min(np.searchsorted(cums[tr], u_class), len(names) - 1))]
        return tr, list(self.trains[tr]["cls"].keys()).index(cname)

    # ---- inventory ----
    def combo(self, tr, ci, k):
        """v = [GN, LD, SS, DF, RAC left, WL left, WL cap, RAC cap, TQ, PT, TQWL left, TQWL cap, PT cap]."""
        key = (tr, ci, k)
        v = self.inv.get(key)
        if v is not None:
            return v
        P = PARAMS; rng = self.rng
        tdef = self.trains[tr]
        cname = list(tdef["cls"].keys())[ci]
        C = tdef["cls"][cname]
        has_tatkal = cname in TATKAL_AC or cname in TATKAL_NONAC
        c_tat = int(round(C * P["tatkal_frac"])) if has_tatkal else 0
        c_pt = int(round(c_tat * P["pt_frac_of_tatkal"])); c_tq = c_tat - c_pt
        c_gen = C - c_tat
        pf = P["pool_frac"]
        caps = [int(round(c_gen * pf[0])), int(round(c_gen * pf[1])), int(round(c_gen * pf[2]))]
        caps.append(c_gen - sum(caps))
        rac_cap = int(round(C * P["rac_frac"])) if cname in ("SL", "3A", "2A") else 0
        wl_cap = int(round(C * (P["wl_frac_sl3a"] if cname in ("SL", "3A") else P["wl_frac_other"])))
        tqwl_cap = int(round(c_tq * P["tqwl_frac"]))
        if k >= 60:   # day-60 opened at 08:00, two hours of sales already happened
            s = P["sold_day60"] * (tdef["pop"] ** P["sold_exp"]) * rng.lognormal(0, P["sold_sigma"])
        else:
            mean = P["sold_scale"] * (tdef["pop"] ** P["sold_exp"]) * (0.10 + 0.90 * math.exp(-k / 22.0))
            if k in self.fest: mean *= 1.35
            s = mean * rng.lognormal(0, P["sold_sigma"])
        s = min(s, 1.0 + (rac_cap + wl_cap) / C)
        avail = []
        for j in range(4):
            sj = min(1.0, s * (rng.lognormal(0, 0.12 if j == 0 else 0.20))) if s > 0 else 0.0
            avail.append(int(round(caps[j] * (1 - sj))))
        extra = max(0.0, s - 1.0) * C
        rac_used = min(rac_cap, extra)
        wl_used = min(wl_cap, max(0.0, extra - rac_cap))
        v = [avail[0], avail[1], avail[2], avail[3], int(rac_cap - rac_used), int(wl_cap - wl_used), wl_cap, rac_cap,
             c_tq, c_pt, tqwl_cap, tqwl_cap, c_pt]
        self.inv[key] = v
        self.inv_open[key] = list(v)
        # berth ranges: general pools first, then Tatkal, then Premium Tatkal
        self.berth_next[key] = {"gen": sum(caps) - sum(avail) + 1, "tq": c_gen + 1, "pt": c_gen + c_tq + 1}
        return v

    @staticmethod
    def decide(v, q, n):
        if q == "TQ":
            if v[8] >= n: return "CNF", 8
            if v[10] >= n: return "WL", 10
            return "regret", -1
        if q == "PT":
            return ("CNF", 9) if v[9] >= n else ("regret", -1)
        pool = QIDX[q]
        if v[pool] >= n: return "CNF", pool
        if pool != 0 and v[0] >= n: return "CNF", 0
        if v[4] >= n: return "RAC", 4
        if v[5] >= n: return "WL", 5
        return "regret", -1

    def queue_wait(self, t):
        rng = self.rng
        cnow = self.cap[int(t)]
        self.B = max(0.0, self.B - cnow * (t - self.Bt)); self.Bt = t
        self.B += 1.0
        w = self.B / cnow * rng.lognormal(0, 0.20) + rng.lognormal(math.log(0.9), 0.5)
        return min(w, 600.0)

    def inc_mult(self, t):
        m = 1.0
        for s, e, mm in self.incidents:
            if s <= t < e: m = max(m, mm)
        return m


def run(cands, quiet=False):
    P = PARAMS
    cat_rng = np.random.default_rng([SEED, 1])
    arr_rng = np.random.default_rng([SEED, 2])
    sim_rng = np.random.default_rng([SEED, 3])
    mod_rng = np.random.default_rng([SEED, 4])
    en = np.random.default_rng([SEED, 5])
    trains = build_catalog(cat_rng)
    sim = Sim(sim_rng, trains)

    parts = []
    for si, (name, (offset, _, tatkal)) in enumerate(STREAMS.items()):
        t = sample_stream_times(arr_rng, mod_rng, int(cands[name]), offset, tatkal)
        parts.append((t, np.full(len(t), si)))
    times = np.concatenate([p[0] for p in parts]); sidx = np.concatenate([p[1] for p in parts])
    order = np.argsort(times, kind="stable"); times = times[order]; sidx = sidx[order]
    stream_names = list(STREAMS.keys())
    n0 = len(times)
    r = arr_rng
    u_agent = r.random(n0); u_train = r.random(n0); u_cls = r.random(n0)
    u_k60 = r.random(n0); u_k = r.random(n0)
    pax_gen = r.choice(6, p=P["pax_p"], size=n0) + 1
    pax_gen_ag = r.choice(6, p=P["pax_p_agent"], size=n0) + 1
    pax_tk = r.choice(4, p=P["pax_p_tatkal"], size=n0) + 1
    pax_tk_ag = r.choice(4, p=P["pax_p_tatkal_agent"], size=n0) + 1
    quota_gen = r.choice(4, p=P["quota_p"], size=n0)
    u_pt = r.random(n0)
    u_proceed = r.random(n0)
    sess_ids = r.permutation(n0 * 2)[:n0] + 1_000_000

    heap = []; seq = 0; rows = []
    stats = dict(retries=0, dropped_at_view=0, dropped_retry=0)

    def proceed_prob(status, v, q):
        if q == "PT": return P["p_pt_proceed"] if status == "CNF" else 0.0
        if status == "CNF": return 0.985
        if status == "RAC": return P["p_rac"]
        if status == "WL":
            if q == "TQ":
                pos = v[11] - v[10]
                return P["p_tqwl_near"] if pos < 20 else (P["p_tqwl_mid"] if pos < 80 else P["p_tqwl_far"])
            pos = v[6] - v[5]
            return P["p_wl_near"] if pos < 30 else (P["p_wl_mid"] if pos < 150 else P["p_wl_far"])
        return 0.0

    def handle_arrival(t, att, u_pr):
        nonlocal seq
        tr, ci, k, n, q = att["tr"], att["ci"], att["k"], att["n"], att["q"]
        v = sim.combo(tr, ci, k)
        st, _ = sim.decide(v, QUOTAS[q], n)
        tries = 0
        while st == "regret" and att["attempt"] == 1 and tries < P["max_research"] and sim.rng.random() < P["p_research"]:
            tries += 1
            tr, ci = sim.pick_train_class(att["stream"], sim.rng.random(), sim.rng.random())
            att = dict(att); att["tr"] = tr; att["ci"] = ci
            att["seg"] = sample_segment(en, trains[tr])
            v = sim.combo(tr, ci, k)
            st, _ = sim.decide(v, QUOTAS[q], n)
        if u_pr >= proceed_prob(st, v, QUOTAS[q]):
            stats["dropped_retry" if att["attempt"] > 1 else "dropped_at_view"] += 1
            return
        wait = sim.queue_wait(t)
        cong = min(1.0, wait / 90.0)
        ag = att["utype"] == "AGENT"
        f = P["pay_agent_factor"] if ag else 1.0
        im = sim.inc_mult(t)
        mode = int(en.choice(4, p=PAY_MODE_P_AGENT if ag else PAY_MODE_P))
        pf = min(0.5, P["pay_fail_base"] * (1 + 1.6 * cong) * im * f * PAY_FAIL_FACTOR[mode])
        pt = min(0.2, P["pay_timeout_base"] * (1 + 2.0 * cong) * math.sqrt(im) * f)
        u = sim.rng.random()
        outcome = "failure" if u < pf else ("timeout" if u < pf + pt else "success")
        tatkal = STREAMS[att["stream"]][2]
        if att["attempt"] > 1:
            think = sim.rng.lognormal(math.log(P["think_median_retry_s"]), P["think_sigma"])
        elif tatkal:
            think = sim.rng.lognormal(math.log(P["think_median_tatkal_s"]), P["think_sigma_tatkal"])
        elif ag:
            think = sim.rng.lognormal(math.log(P["think_median_agent_s"]), P["think_sigma_agent"])
        else:
            think = sim.rng.lognormal(math.log(P["think_median_s"]), P["think_sigma"])
        think = max(15.0, think)
        if outcome == "success":
            dur = max(8.0, sim.rng.lognormal(math.log(P["pay_ok_median_s"]), 0.5))
        elif outcome == "failure":
            dur = max(5.0, sim.rng.lognormal(math.log(P["pay_fail_median_s"]), 0.6))
        else:
            dur = sim.rng.uniform(*P["timeout_s"])
        if outcome != "timeout":
            dur = max(5.0, dur * PAY_DUR_FACTOR[mode])
        tc = t + wait + think + dur
        seq += 1
        heapq.heappush(heap, (tc, seq, "commit", dict(t=t, wait=wait, outcome=outcome, att=att,
                                                      think=think, dur=dur, mode=PAY_MODES[mode])))

    def handle_commit(tc, d):
        nonlocal seq
        att = d["att"]
        tr, ci, k, n, q = att["tr"], att["ci"], att["k"], att["n"], att["q"]
        quota = QUOTAS[q]
        reason = ""
        cname = list(trains[tr]["cls"].keys())[ci]
        booking_status, pnr, pt_mult = "", "", 1.0
        v = sim.combo(tr, ci, k)
        if quota == "PT" and v[12] > 0:
            pt_mult = 1.0 + (1.0 - v[9] / v[12])          # Premium Tatkal fare rises as the PT pool fills
        if d["outcome"] == "success":
            st, idx = sim.decide(v, quota, n)
            if st == "regret":
                reason = "NO_AVAILABILITY_REFUNDED"
            else:
                v[idx] -= n
                key = (tr, ci, k)
                if st == "CNF":
                    group = "tq" if idx == 8 else ("pt" if idx == 9 else "gen")
                    first = sim.berth_next[key][group]; sim.berth_next[key][group] += n
                    spc = CLASS_SEATS_PER_COACH[cname]; pat = BERTH_PATTERN[cname]
                    parts = []
                    for b in range(first, first + n):
                        coach = (b - 1) // spc + 1; seat = (b - 1) % spc + 1
                        parts.append(f"CNF/{COACH_PREFIX[cname]}{coach}/{seat}/{pat[(seat - 1) % len(pat)]}")
                    booking_status = ";".join(parts)
                elif st == "RAC":
                    last = v[7] - v[4]
                    booking_status = ";".join(f"RAC {p}" for p in range(last - n + 1, last + 1))
                elif idx == 10:
                    last = v[11] - v[10]
                    booking_status = ";".join(f"TQWL {p}" for p in range(last - n + 1, last + 1))
                else:
                    last = v[6] - v[5]
                    booking_status = ";".join(f"GNWL {p}" for p in range(last - n + 1, last + 1))
                digit = PNR_REGION_DIGITS.get(trains[tr]["zone"], "2")
                while True:
                    pnr = digit + f"{int(en.integers(0, 10**9)):09d}"
                    if pnr not in sim.pnrs:
                        sim.pnrs.add(pnr); break
        else:
            st = "regret"
            reason = "PAYMENT_FAILURE" if d["outcome"] == "failure" else "PAYMENT_TIMEOUT"
        frm, to, km = att["seg"]
        extra = dict(stream=att["stream"], channel=att["channel"], train_name=trains[tr]["name"],
                     train_type=trains[tr]["type"], frm=frm, to=to, km=km, ages=att["ages"][:n],
                     genders=att["genders"][:n], think=d["think"], mode=d["mode"], dur=d["dur"], commit=tc,
                     booking_status=booking_status, pnr=pnr,
                     fare=fare_for(cname, trains[tr]["type"], km, quota, pt_mult) * n)
        rows.append((d["t"], att["sid"], att["attempt"], att["utype"], trains[tr]["id"], cname,
                     quota, (TRACE_DATE + dt.timedelta(days=k)).isoformat(), n,
                     d["wait"], d["outcome"], st, reason, extra))
        if d["outcome"] != "success" and att["attempt"] < P["retry_max_attempt"]:
            pr = P["retry_p_fail"] if d["outcome"] == "failure" else P["retry_p_timeout"]
            if sim.rng.random() < pr:
                tn = tc + sim.rng.lognormal(math.log(20.0), 0.6)
                if tn < T_END:
                    a2 = dict(att); a2["attempt"] = att["attempt"] + 1
                    eligible = STREAMS[att["stream"]][1]
                    names = list(trains[tr]["cls"].keys())
                    others = [i for i, c in enumerate(names) if i != ci and (eligible is None or c in eligible)]
                    if others and sim.rng.random() < 0.12:
                        a2["ci"] = int(sim.rng.choice(others))
                    seq += 1
                    heapq.heappush(heap, (tn, seq, "arrive", dict(att=a2, u=sim.rng.random())))
                    stats["retries"] += 1

    i = 0
    while i < n0 or heap:
        if i < n0 and (not heap or times[i] <= heap[0][0]):
            t = float(times[i]); stream = stream_names[int(sidx[i])]
            offset, _, tatkal = STREAMS[stream]
            if tatkal:
                agent_ok = t >= offset + 1800.0            # S8: agents barred for 30 min after Tatkal opens
                is_agent = agent_ok and u_agent[i] < P["p_agent_tatkal"]
                n = int(pax_tk_ag[i] if is_agent else pax_tk[i])
                q = QIDX["PT"] if u_pt[i] < P["p_premium_tatkal"] else QIDX["TQ"]
                k = 1
            else:
                is_agent = u_agent[i] < P["p_agent_general"]
                n = int(pax_gen_ag[i] if is_agent else pax_gen[i])
                q = int(quota_gen[i])
                if q in (QIDX["SS"], QIDX["DF"]): n = min(n, 2)
                k = 60 if u_k60[i] < P["p60_general"] else min(59, int(np.searchsorted(sim.cum_k, u_k[i])) + 1)
            tr, ci = sim.pick_train_class(stream, float(u_train[i]), float(u_cls[i]))
            ut = "AGENT" if is_agent else "INDIVIDUAL"
            att = dict(stream=stream, tr=tr, ci=ci, k=k, n=n, q=q, utype=ut, sid=int(sess_ids[i]), attempt=1)
            att["ages"], att["genders"] = sample_party(en, n, QUOTAS[q])
            att["channel"] = "WEB" if ut == "AGENT" or en.random() >= P_APP_CHANNEL else "APP"
            att["seg"] = sample_segment(en, trains[tr])
            handle_arrival(t, att, float(u_proceed[i]))
            i += 1
        else:
            tt, _, kind, d = heapq.heappop(heap)
            if kind == "commit": handle_commit(tt, d)
            else: handle_arrival(tt, d["att"], d["u"])

    rows.sort(key=lambda x: x[0])
    return rows, sim, trains, stats, n0


TRACE_COLUMNS = ["request_id", "data_label", "request_timestamp", "session_id", "attempt_no", "user_type",
                 "booking_channel", "train", "train_name", "train_type", "class", "quota", "journey_date",
                 "boarding_station", "destination_station", "distance_km", "num_passengers", "passenger_ages",
                 "passenger_genders", "queue_wait_s", "think_time_s", "payment_mode", "payment_duration_s",
                 "payment_outcome", "commit_timestamp", "final_status", "booking_status", "pnr", "fare_inr",
                 "regret_reason"]


def fmt_ts(t):
    base = dt.datetime.combine(TRACE_DATE, WINDOW_START)
    d = base + dt.timedelta(milliseconds=int(round(t * 1000)))
    return d.strftime("%Y-%m-%dT%H:%M:%S.") + f"{d.microsecond // 1000:03d}" + TZ


def targets():
    P = PARAMS
    return {"TATKAL_AC": P["tatkal_ac_tickets_day"],
            "TATKAL_NONAC": P["tatkal_tickets_day"] - P["tatkal_ac_tickets_day"],
            "GENERAL": P["daily_online_tickets"] * P["general_share_per_hour"] * 2}


def build_stats(rows):
    o = {"rows": len(rows), "sessions": len({r[1] for r in rows})}
    issued = [r for r in rows if r[11] != "regret"]
    o["issued"] = len(issued)
    o["issued_by_stream"] = {s: sum(1 for r in issued if r[13]["stream"] == s) for s in STREAMS}
    for s, (offset, _, tatkal) in STREAMS.items():
        if not tatkal:
            continue
        c = np.array([r[13]["commit"] - offset for r in issued if r[13]["stream"] == s])
        tot = max(1, len(c))
        o[f"{s}_min0"] = float(((c >= 0) & (c < 60)).sum() / tot)
        o[f"{s}_min1"] = float(((c >= 60) & (c < 120)).sum() / tot)
        o[f"{s}_first10"] = float(((c >= 0) & (c < 600)).sum() / tot)
        tq = [r for r in issued if r[13]["stream"] == s and r[6] == "TQ"]
        o[f"{s}_tqwl_share"] = sum(1 for r in tq if r[11] == "WL") / max(1, len(tq))
        att = [r for r in rows if r[13]["stream"] == s and r[2] == 1]
        o[f"{s}_waitlisted_or_regret"] = sum(1 for r in att if r[11] != "CNF") / max(1, len(att))
    st = np.array([r[11] for r in rows]); t = np.array([r[0] for r in rows]); w = np.array([r[9] for r in rows])
    o["status_rows"] = {c: float((st == c).mean()) for c in ("CNF", "RAC", "WL", "regret")}
    o["reasons"] = {c: sum(1 for r in rows if r[12] == c) for c in ("PAYMENT_FAILURE", "PAYMENT_TIMEOUT", "NO_AVAILABILITY_REFUNDED")}
    ut = np.array([r[3] for r in rows]); o["users"] = {u: float((ut == u).mean()) for u in ("INDIVIDUAL", "AGENT")}
    qt = np.array([r[6] for r in rows]); o["quotas"] = {q: float((qt == q).mean()) for q in QUOTAS}
    b = np.bincount((t // 60).astype(int), minlength=120)
    o["peak_req_min"] = int(b.max()); o["peak_req_at"] = int(b.argmax())
    cm = np.array([r[13]["commit"] for r in issued]); cm = cm[cm < T_END]
    bc = np.bincount((cm // 60).astype(int), minlength=120)
    o["peak_tickets_min"] = int(bc.max()); o["peak_tickets_at"] = int(bc.argmax())
    o["bins15"] = [int(b[i:i + 15].sum()) for i in range(0, 120, 15)]
    o["wait"] = {}
    for lo, hi in ((0, 300), (300, 3600), (3600, 3900), (3900, 7200)):
        m = (t >= lo) & (t < hi)
        o["wait"][(lo, hi)] = (float(np.median(w[m])), float(np.percentile(w[m], 95)), float(w[m].max()))
    po = np.array([r[10] for r in rows])
    o["pay"] = {}
    for lo, hi in ((0, 600), (600, 3600), (3600, 4200), (4200, 7200)):
        m = (t >= lo) & (t < hi)
        o["pay"][(lo, hi)] = {c: float((po[m] == c).mean()) for c in ("success", "failure", "timeout")}
    return o


SOURCES = [
    ("S2", "Asianet Newsable (reports IRCTC official data)",
     "https://newsable.asianetnews.com/india/irctc-boosts-security-deactivates-3-crore-suspicious-user-ids-articleshow-hv4mmcu",
     "IRCTC averaged 14.53 lakh tickets/day in FY2025-26; record 37,410 tickets/min at 10:02 on 16 Aug 2025 (Tatkal opening, record day - used only as an upper reference)"),
    ("S5", "PIB Aug 2026 document",
     "https://static.pib.gov.in/WriteReadData/specificdocs/documents/2026/aug/doc202686945401.pdf",
     "PRS capacity quoted as 32,000 -> 1.5 lakh bookings/min (platform capacity, not a waiting-room rate)"),
    ("S6", "datameet Indian Railways Data (CC0)", "https://github.com/datameet/railways",
     "Real public timetable snapshot (~2016): train numbers, names, types, classes, routes, halts. Used for train identity and routes only; contains no booking data"),
    ("S7", "Free Press Journal: IRCTC Tatkal booking trends (analysis of 24 May - 2 Jun bookings)",
     "https://www.freepressjournal.in/mumbai/irctc-tatkal-booking-trends-62-ac-tickets-sold-in-10-minutes-aadhaar-verification-to-be-mandatory-soon",
     "~2.25 lakh Tatkal tickets/day online; AC: 67,159 tickets (62.5%) in the first 10 min, ~5,615 in minute 1 and 22,827 in minute 2; non-AC: ~4% in minute 1, ~17.5% in minute 2"),
    ("S8", "Railway Board Commercial Circular 08 of 2025",
     "https://indianrailways.gov.in/railwayboard/uploads/directorate/traffic_comm/Comm_Cir_2025/CC%2008%20of%202025.pdf",
     "Authorised agents may not book opening-day Tatkal tickets in the first 30 minutes: 10:00-10:30 (AC) and 11:00-11:30 (non-AC)"),
    ("S9", "Business Standard: LocalCircles survey on Tatkal",
     "https://www.business-standard.com/india-news/irctc-tatkal-ticketing-error-indian-railways-agents-125060200354_1.html",
     "70% of users trying Tatkal in the past year were waitlisted within a minute of opening (survey; loose cross-check only)"),
]

NOTE_STATUS = {
    "daily_online_tickets": ("ANCHOR", "S2 mean tickets/day FY2025-26"),
    "tatkal_tickets_day": ("ANCHOR", "S7 ~2.25 lakh Tatkal tickets/day; assumed sold within this window"),
    "tatkal_ac_tickets_day": ("ANCHOR", "S7: 67,159 / 0.625; non-AC Tatkal = total - AC (DERIVED)"),
    "general_share_per_hour": ("ASSUMED", "non-Tatkal tickets per hour between 10:00 and 12:00, as a share of the day"),
}


def write_data_card(path, rows, sim, stats, n0):
    P = PARAMS
    o = build_stats(rows)
    tg = targets()
    L = []; A = L.append
    A("# DATA CARD - SYNTHETIC IRCTC-style Tatkal-window trace (10:00-12:00 IST)\n")
    A("> **EVERY BOOKING IN THIS DATASET IS SYNTHETIC.** No IRCTC or passenger booking data was used. Every row carries `data_label = SYNTHETIC`. "
      "Train numbers, names, classes and routes are real public timetable entries (S6). Booking volumes and Tatkal timing are calibrated to the published figures in section 3; "
      "every other parameter is an assumption listed in section 4.\n")
    A("## 1. Purpose and scope\n")
    A(f"Simulator input for the Tatkal opening rush on one booking day, **{TRACE_DATE.isoformat()}** (a Monday), 10:00:00-12:00:00 IST. "
      f"Tatkal opens at **10:00 for AC classes** (3A, 2A, 3E, CC, EC; no Tatkal in 1A) and at **11:00 for non-AC classes** (SL, 2S), for journeys on the next day ({(TRACE_DATE + dt.timedelta(days=1)).isoformat()}). "
      "General advance-reservation bookings (GN/LD/SS/DF quotas, journeys 1-60 days ahead) continue through the window. "
      "Bots blocked upstream and users who abandon before submitting are not in the trace.\n")
    A("## 2. Files\n")
    A("| File | Content |\n|---|---|")
    A(f"| `{TRACE_FILE}` | {o['rows']:,} booking attempts that reached the payment stage |")
    A(f"| `synthetic_train_catalog.csv` | {N_TRAINS:,} **real** Indian Railways trains (number, name, type, zone, route from the public timetable) with **assumed** coach counts and seat pools per class: GN/LD/SS/DF, Tatkal (TQ), Premium Tatkal (PT), RAC, WL and TQWL caps |")
    A(f"| `{INVENTORY_FILE}` | seats still free at 10:00 (before any request in the window) for every train/class/journey date that is requested: per quota pool, plus RAC, WL and TQWL places left. The simulator starts from these by default |")
    A("| `reference/ir_trains_datameet.csv`, `reference/ir_stations_datameet.csv` | Real public timetable extract (S6, CC0), built by `build_train_reference.py` |")
    A("| `generate_synthetic_irctc_trace.py` | Generator (fixed seed); re-running reproduces the files |")
    A("| `validate_trace.py` | Independent rule checks on the CSVs |\n")
    A("**Schema** (one row = one booking attempt; times IST):\n")
    A("| Column | Meaning |\n|---|---|")
    for col, meaning in [
        ("request_id", "`SYN-REQ-nnnnnnn`, ordered by request time"), ("data_label", "always `SYNTHETIC`"),
        ("request_timestamp", "ISO-8601 with ms; moment the request enters the waiting stage"),
        ("session_id", "`SYN-S<id>`; groups an attempt with its retries"),
        ("attempt_no", "1 = first attempt, 2-3 = retry after a failed/timed-out payment"),
        ("user_type", "`INDIVIDUAL` or `AGENT` (authorised ticketing agent)"),
        ("booking_channel", "`WEB` or `APP` (agents always `WEB`)"),
        ("train, train_name, train_type", "**real** train number, name and type from the public timetable"),
        ("class", "SL/3A/3E/2A/1A/CC/EC/2S"),
        ("quota", "`TQ` Tatkal, `PT` Premium Tatkal, `GN` general, `LD` ladies, `SS` senior citizen, `DF` divyang"),
        ("journey_date", "next day for Tatkal; 1-60 days ahead for general quotas"),
        ("boarding_station, destination_station, distance_km", "real halt codes on the train's route; km along the route"),
        ("num_passengers", "1-4 for Tatkal, 1-6 otherwise (max 2 for SS and DF)"),
        ("passenger_ages, passenger_genders", "`|`-separated; LD = women, SS = seniors (M >= 60, F >= 58)"),
        ("queue_wait_s", "seconds from request to admission to the booking page"),
        ("think_time_s", "admission to payment start (passenger entry, captcha, review)"),
        ("payment_mode", "`UPI`, `CARD`, `NETBANKING`, `WALLET`"),
        ("payment_duration_s", "seconds the payment took until success / failure / timeout"),
        ("payment_outcome", "`success`, `failure`, `timeout`"),
        ("commit_timestamp", "request + queue wait + think time + payment duration"),
        ("final_status", "`CNF`, `RAC`, `WL` = ticket issued with that status (Tatkal waitlist is `WL` with `TQWL n` in booking_status); `regret` = no ticket issued"),
        ("booking_status", "per passenger, `;`-separated: `CNF/B3/37/UB`, `RAC 12`, `GNWL 45`, `TQWL 8`; blank for regret"),
        ("pnr", "10-digit PNR for issued tickets; blank for regret"),
        ("fare_inr", "party fare on that segment from an approximate tariff incl. Tatkal charge and Premium Tatkal surge"),
        ("regret_reason", "blank for issued; `PAYMENT_FAILURE`, `PAYMENT_TIMEOUT` or `NO_AVAILABILITY_REFUNDED`")]:
        A(f"| `{col}` | {meaning} |")
    A("")
    A("## 3. Published figures used\n")
    A("Sources are news reports, a survey and an official circular; confirm against primary documents before citing in a paper.\n")
    A("| ID | Source | URL | What was taken from it |\n|---|---|---|---|")
    for sid, name, url, what in SOURCES:
        A(f"| {sid} | {name} | {url} | {what} |")
    A("\nHow the anchors enter the generator, and how close the output lands:\n")
    A("| Anchor | Target | Generated | Deviation |\n|---|---|---|---|")
    for s, label in (("TATKAL_AC", "AC Tatkal tickets issued (S7)"), ("TATKAL_NONAC", "Non-AC Tatkal tickets issued (S7 total - AC)"),
                     ("GENERAL", "General-quota tickets issued 10-12 (S2 x assumed 3%/hour)")):
        A(f"| {label} | {tg[s]:,.0f} | {o['issued_by_stream'][s]:,} | {100 * (o['issued_by_stream'][s] / tg[s] - 1):+.2f}% |")
    A(f"| AC Tatkal tickets booked in the first 10 min (S7) | 62.5% | {100 * o['TATKAL_AC_first10']:.1f}% | shape, tuned |")
    A(f"| AC Tatkal tickets booked in minute 1 / minute 2 (S7) | 5.2% / 21.2% | {100 * o['TATKAL_AC_min0']:.1f}% / {100 * o['TATKAL_AC_min1']:.1f}% | shape, tuned |")
    A(f"| Non-AC Tatkal tickets booked in minute 1 / minute 2 (S7) | 4% / 17.5% | {100 * o['TATKAL_NONAC_min0']:.1f}% / {100 * o['TATKAL_NONAC_min1']:.1f}% | shape, tuned |")
    A(f"| Tatkal users waitlisted or without a ticket (S9 survey, loose) | ~70% of users who tried | AC {100 * o['TATKAL_AC_waitlisted_or_regret']:.1f}%, non-AC {100 * o['TATKAL_NONAC_waitlisted_or_regret']:.1f}% of first attempts that reached payment | not like-for-like: the trace excludes the {stats['dropped_at_view']:,} users who saw no seats and left before paying |")
    A(f"| Peak tickets per minute (S2 record day: 37,410 at 10:02) | below record | {o['peak_tickets_min']:,} at {10 + o['peak_tickets_at'] // 60:02d}:{o['peak_tickets_at'] % 60:02d} | ordinary day |")
    A("| Agents barred 10:00-10:30 (AC Tatkal) and 11:00-11:30 (non-AC Tatkal) (S8) | rule | enforced; verified by validation | - |\n")
    A("## 4. Every parameter and its status\n")
    A("`ANCHOR` = tied to a published figure; `CALIBRATED` = fitted to hit an anchor; `ASSUMED` = **no public figure found, chosen by the author**.\n")
    A("| Parameter | Value | Status | Note |\n|---|---|---|---|")
    for key, val in P.items():
        stt, note = NOTE_STATUS.get(key, ("ASSUMED", ""))
        A(f"| `{key}` | {val} | {stt} | {note} |")
    A(f"| `CALIBRATED` | {CALIBRATED} | CALIBRATED | candidate arrivals per stream, fitted to the volume anchors |")
    A(f"| `SEED` | {SEED} | fixed | numpy PCG64 streams `[SEED,1..5]` for catalog, arrivals, simulation, modulation, realism layer |")
    A(f"| `N_TRAINS` | {N_TRAINS} | REAL + ASSUMED | real trains drawn (seeded) from the S6 timetable; seats per coach SL/3A 72, 3E 80, 2A 46, 1A 18, CC 78, EC 52, 2S 108 (assumed) |")
    A(f"| `TYPE_POP_FACTOR` | {TYPE_POP_FACTOR} | ASSUMED | demand pull by train type |")
    A(f"| `TATKAL_CHARGE` | {TATKAL_CHARGE} | ASSUMED | share of base fare with min/max (INR); slabs differ between sources |")
    A(f"| `PAY_MODE_P` / agents | {PAY_MODE_P} / {PAY_MODE_P_AGENT} | ASSUMED | UPI, CARD, NETBANKING, WALLET |")
    A("| `TARIFF`, `PREMIUM_FACTOR`, GST | approximate per-km fares, reservation/superfast charges | ASSUMED | not the official fare table |")
    A("| Premium Tatkal surge | fare x (1 + share of PT pool already sold) | ASSUMED | real PT pricing is dynamic and unpublished |\n")
    A("## 5. Method (short)\n")
    A("1. **Arrivals**: three streams. AC Tatkal (from 10:00) and non-AC Tatkal (from 11:00) each mix an opening burst (lognormal), an exponential decay and a steady tail; general bookings arrive at a mildly rising steady rate. A slow random AR(1) modulation thins arrivals (phased in over 10 min after an opening).")
    A("2. **Attributes**: Tatkal requests target the next day, choose TQ or PT, carry at most 4 passengers, and concentrate on popular trains; agents are absent for the first 30 min after each Tatkal opening. General requests use GN/LD/SS/DF quotas and journey dates 1-60 days ahead.")
    A("3. **Inventory**: per (train, class, journey date) seat pools: general (GN/LD/SS/DF, partly pre-sold), Tatkal and Premium Tatkal (released full at the opening), RAC, WL and TQWL caps. Tatkal: CNF, else TQWL, else regret; Premium Tatkal: CNF or regret. Berths are allotted from separate ranges per pool, so no berth is sold twice.")
    A("4. **View/decision**: the user sees availability at request time; on REGRET most re-search another train in the same stream; TQWL and Premium Tatkal prices lower the chance of proceeding. Commit happens after queue wait + think time + payment, so availability can run out in between (`NO_AVAILABILITY_REFUNDED`).")
    A("5. **Queue**: one shared waiting stage drained at an AR(1)-noisy rate with two short random brownouts; wait = backlog/rate with jitter, capped at 600 s.")
    A("6. **Payment**: failure/timeout probabilities rise with congestion and during three random gateway-incident windows; failed/timed-out users retry (no retries generated after 12:00).\n")
    A("## 6. Measured properties of the generated file\n")
    A(f"- Rows: **{o['rows']:,}** ({o['sessions']:,} sessions). Tickets issued: **{o['issued']:,}** ({', '.join(f'{k} {v:,}' for k, v in o['issued_by_stream'].items())}).")
    A("- Row status: " + ", ".join(f"{c} {100 * v:.1f}%" for c, v in o['status_rows'].items()) + f". Regret reasons: " + ", ".join(f"{k} {v:,}" for k, v in o['reasons'].items()) + ".")
    A("- Quotas: " + ", ".join(f"{q} {100 * v:.1f}%" for q, v in o['quotas'].items()) + ". Users: " + ", ".join(f"{u} {100 * v:.1f}%" for u, v in o['users'].items()) + ".")
    A(f"- TQWL share of issued Tatkal tickets: AC {100 * o['TATKAL_AC_tqwl_share']:.1f}%, non-AC {100 * o['TATKAL_NONAC_tqwl_share']:.1f}%.")
    A(f"- Peak requests per minute: **{o['peak_req_min']:,}** (minute starting {10 + o['peak_req_at'] // 60:02d}:{o['peak_req_at'] % 60:02d}). Peak tickets booked per minute: **{o['peak_tickets_min']:,}**. 15-min request bins (10:00..11:45): {o['bins15']}.")
    A("- Queue wait seconds (median / p95 / max): " + "; ".join(f"{10 + lo // 3600}:{(lo % 3600) // 60:02d}-{10 + hi // 3600}:{(hi % 3600) // 60:02d}: {m:.1f} / {p:.1f} / {x:.1f}" for (lo, hi), (m, p, x) in o['wait'].items()) + ".")
    A("- Payment outcomes: " + "; ".join(f"{10 + lo // 3600}:{(lo % 3600) // 60:02d}-{10 + hi // 3600}:{(hi % 3600) // 60:02d}: " + ", ".join(f"{c} {100 * v:.1f}%" for c, v in d.items()) for (lo, hi), d in o['pay'].items()) + ".\n")
    A("## 7. Limitations (state these in the report)\n")
    A("- Only the **daily volume, the Tatkal ticket counts and their first-minutes timing, and the agent rule** are tied to published data, and those come from news reports of one ~10-day analysis and an official circular. Seat pools, Tatkal quota sizes, queue, payment, passenger mix, popularity and the general-booking rate are **assumptions**.")
    A("- Train numbers, names, routes and halts are **real public timetable entries** (S6, ~2016 snapshot). Coach counts, seat pools, popularity and every booking are **synthetic**; per-train results must not be read as that train's real demand.")
    A("- PNRs, berths, passengers, fares, payment modes and durations are generated; they describe no real passenger or ticket.")
    A("- Not modelled: cancellations, counter sales, Tatkal sold after 12:00, bots, partial-confirmation PNRs, and the Aadhaar authentication step.\n")
    A("## 8. Wording the report can truthfully use\n")
    A("> \"The workload is a **synthetic** 10:00-12:00 Tatkal-window trace generated with a fixed seed (data card and generator provided). Train numbers, names and routes come from a real public Indian Railways timetable (datameet, CC0). Daily volume, Tatkal ticket counts, the share of Tatkal tickets booked in the first minutes and the agent restriction are calibrated to published figures; all remaining parameters are stated assumptions.\"\n")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(L))


def write_outputs(outdir, rows, sim, trains, stats, n0):
    os.makedirs(outdir, exist_ok=True)
    path = os.path.join(outdir, TRACE_FILE)
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(TRACE_COLUMNS)
        for n_, r in enumerate(rows, 1):
            x = r[13]
            w.writerow([f"SYN-REQ-{n_:07d}", "SYNTHETIC", fmt_ts(r[0]), f"SYN-S{r[1]}", r[2], r[3], x["channel"],
                        r[4], x["train_name"], x["train_type"], r[5], r[6], r[7], x["frm"], x["to"], x["km"], r[8],
                        "|".join(map(str, x["ages"])), "|".join(x["genders"]), f"{r[9]:.2f}", f"{x['think']:.2f}",
                        x["mode"], f"{x['dur']:.2f}", r[10], fmt_ts(x["commit"]), r[11], x["booking_status"],
                        x["pnr"], x["fare"], r[12]])
    cpath = os.path.join(outdir, "synthetic_train_catalog.csv")
    P = PARAMS
    with open(cpath, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["data_label", "train", "train_name", "train_type", "zone", "from_station", "to_station",
                    "distance_km", "departure", "class", "coaches", "total_seats", "gn_seats", "ld_seats",
                    "ss_seats", "df_seats", "tq_seats", "pt_seats", "rac_cap", "wl_cap", "tqwl_cap", "relative_popularity"])
        pf = P["pool_frac"]
        for t in trains:
            for c, C in t["cls"].items():
                has_tatkal = c in TATKAL_AC or c in TATKAL_NONAC
                c_tat = int(round(C * P["tatkal_frac"])) if has_tatkal else 0
                c_pt = int(round(c_tat * P["pt_frac_of_tatkal"])); c_tq = c_tat - c_pt; c_gen = C - c_tat
                caps = [int(round(c_gen * pf[0])), int(round(c_gen * pf[1])), int(round(c_gen * pf[2]))]
                caps.append(c_gen - sum(caps))
                rac = int(round(C * P["rac_frac"])) if c in ("SL", "3A", "2A") else 0
                wl = int(round(C * (P["wl_frac_sl3a"] if c in ("SL", "3A") else P["wl_frac_other"])))
                w.writerow(["SYNTHETIC_CAPACITY", t["id"], t["name"], t["type"], t["zone"], t["from_code"], t["to_code"],
                            t["distance"], t["departure"], c, t["coaches"][c], C, *caps, c_tq, c_pt, rac, wl,
                            int(round(c_tq * P["tqwl_frac"])), f"{t['pop']:.4f}"])
    ipath = os.path.join(outdir, INVENTORY_FILE)
    with open(ipath, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["data_label", "train", "class", "journey_date", "gn_avail", "ld_avail", "ss_avail", "df_avail",
                    "tq_avail", "pt_avail", "rac_avail", "wl_avail", "tqwl_avail"])
        for (tr, ci, k), v in sorted(sim.inv_open.items(), key=lambda item: (trains[item[0][0]]["id"], item[0][1], item[0][2])):
            w.writerow(["SYNTHETIC", trains[tr]["id"], list(trains[tr]["cls"].keys())[ci],
                        (TRACE_DATE + dt.timedelta(days=k)).isoformat(), v[0], v[1], v[2], v[3],
                        *((v[8], v[9]) if k == 1 else (0, 0)), v[4], v[5], v[10] if k == 1 else 0])   # Tatkal: next day only
    write_data_card(os.path.join(outdir, "DATA_CARD.md"), rows, sim, stats, n0)
    print("wrote", path, cpath, ipath)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--outdir", default=".")
    ap.add_argument("--probe", action="store_true", help="run without writing files and print calibration summary")
    ap.add_argument("--cands", default=None, help="override candidates, e.g. 190000,210000,160000")
    ap.add_argument("--set", nargs="*", default=[], help="calibration-only overrides key=value")
    a = ap.parse_args()
    for kv in a.set:
        k_, v_ = kv.split("=")
        PARAMS[k_] = type(PARAMS[k_])(float(v_))
    cands = dict(CALIBRATED)
    if a.cands:
        for name, v in zip(STREAMS, a.cands.split(",")):
            cands[name] = int(v)
    rows, sim, trains, stats, n0 = run(cands)
    o = build_stats(rows)
    tg = targets()
    print(f"candidates={cands} kept={n0} rows={len(rows)} stats={stats}")
    for s in STREAMS:
        print(f"  {s:13} issued {o['issued_by_stream'][s]:7,}  target {tg[s]:9,.0f}  ({100 * (o['issued_by_stream'][s] / tg[s] - 1):+.2f}%)")
    for s in ("TATKAL_AC", "TATKAL_NONAC"):
        print(f"  {s:13} min0 {100 * o[s + '_min0']:.1f}%  min1 {100 * o[s + '_min1']:.1f}%  first10 {100 * o[s + '_first10']:.1f}%  "
              f"TQWL share {100 * o[s + '_tqwl_share']:.1f}%  not-CNF first attempts {100 * o[s + '_waitlisted_or_regret']:.1f}%")
    print(f"  peak req/min {o['peak_req_min']} at {o['peak_req_at']}  peak tickets/min {o['peak_tickets_min']} at {o['peak_tickets_at']}")
    print("  wait", {f"{lo}-{hi}": tuple(round(x, 1) for x in v) for (lo, hi), v in o["wait"].items()})
    if a.probe:
        return
    write_outputs(a.outdir, rows, sim, trains, stats, n0)


if __name__ == "__main__":
    main()
