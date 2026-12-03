# DATA CARD - SYNTHETIC IRCTC-style Tatkal-window trace (10:00-12:00 IST)

> **EVERY BOOKING IN THIS DATASET IS SYNTHETIC.** No IRCTC or passenger booking data was used. Every row carries `data_label = SYNTHETIC`. Train numbers, names, classes and routes are real public timetable entries (S6). Booking volumes and Tatkal timing are calibrated to the published figures in section 3; every other parameter is an assumption listed in section 4.

## 1. Purpose and scope

Simulator input for the Tatkal opening rush on one booking day, **2026-11-23** (a Monday), 10:00:00-12:00:00 IST. Tatkal opens at **10:00 for AC classes** (3A, 2A, 3E, CC, EC; no Tatkal in 1A) and at **11:00 for non-AC classes** (SL, 2S), for journeys on the next day (2026-11-24). General advance-reservation bookings (GN/LD/SS/DF quotas, journeys 1-60 days ahead) continue through the window. Bots blocked upstream and users who abandon before submitting are not in the trace.

## 2. Files

| File | Content |
|---|---|
| `synthetic_irctc_trace_1000_1200.csv` | 358,198 booking attempts that reached the payment stage |
| `synthetic_train_catalog.csv` | 1,935 **real** Indian Railways trains (number, name, type, zone, route from the public timetable) with **assumed** coach counts and seat pools per class: GN/LD/SS/DF, Tatkal (TQ), Premium Tatkal (PT), RAC, WL and TQWL caps |
| `synthetic_inventory_at_1000.csv` | seats still free at 10:00 (before any request in the window) for every train/class/journey date that is requested: per quota pool, plus RAC, WL and TQWL places left. The simulator starts from these by default |
| `reference/ir_trains_datameet.csv`, `reference/ir_stations_datameet.csv` | Real public timetable extract (S6, CC0), built by `build_train_reference.py` |
| `generate_synthetic_irctc_trace.py` | Generator (fixed seed); re-running reproduces the files |
| `validate_trace.py` | Independent rule checks on the CSVs |

**Schema** (one row = one booking attempt; times IST):

| Column | Meaning |
|---|---|
| `request_id` | `SYN-REQ-nnnnnnn`, ordered by request time |
| `data_label` | always `SYNTHETIC` |
| `request_timestamp` | ISO-8601 with ms; moment the request enters the waiting stage |
| `session_id` | `SYN-S<id>`; groups an attempt with its retries |
| `attempt_no` | 1 = first attempt, 2-3 = retry after a failed/timed-out payment |
| `user_type` | `INDIVIDUAL` or `AGENT` (authorised ticketing agent) |
| `booking_channel` | `WEB` or `APP` (agents always `WEB`) |
| `train, train_name, train_type` | **real** train number, name and type from the public timetable |
| `class` | SL/3A/3E/2A/1A/CC/EC/2S |
| `quota` | `TQ` Tatkal, `PT` Premium Tatkal, `GN` general, `LD` ladies, `SS` senior citizen, `DF` divyang |
| `journey_date` | next day for Tatkal; 1-60 days ahead for general quotas |
| `boarding_station, destination_station, distance_km` | real halt codes on the train's route; km along the route |
| `num_passengers` | 1-4 for Tatkal, 1-6 otherwise (max 2 for SS and DF) |
| `passenger_ages, passenger_genders` | `|`-separated; LD = women, SS = seniors (M >= 60, F >= 58) |
| `queue_wait_s` | seconds from request to admission to the booking page |
| `think_time_s` | admission to payment start (passenger entry, captcha, review) |
| `payment_mode` | `UPI`, `CARD`, `NETBANKING`, `WALLET` |
| `payment_duration_s` | seconds the payment took until success / failure / timeout |
| `payment_outcome` | `success`, `failure`, `timeout` |
| `commit_timestamp` | request + queue wait + think time + payment duration |
| `final_status` | `CNF`, `RAC`, `WL` = ticket issued with that status (Tatkal waitlist is `WL` with `TQWL n` in booking_status); `regret` = no ticket issued |
| `booking_status` | per passenger, `;`-separated: `CNF/B3/37/UB`, `RAC 12`, `GNWL 45`, `TQWL 8`; blank for regret |
| `pnr` | 10-digit PNR for issued tickets; blank for regret |
| `fare_inr` | party fare on that segment from an approximate tariff incl. Tatkal charge and Premium Tatkal surge |
| `regret_reason` | blank for issued; `PAYMENT_FAILURE`, `PAYMENT_TIMEOUT` or `NO_AVAILABILITY_REFUNDED` |

## 3. Published figures used

Sources are news reports, a survey and an official circular; confirm against primary documents before citing in a paper.

| ID | Source | URL | What was taken from it |
|---|---|---|---|
| S2 | Asianet Newsable (reports IRCTC official data) | https://newsable.asianetnews.com/india/irctc-boosts-security-deactivates-3-crore-suspicious-user-ids-articleshow-hv4mmcu | IRCTC averaged 14.53 lakh tickets/day in FY2025-26; record 37,410 tickets/min at 10:02 on 16 Aug 2025 (Tatkal opening, record day - used only as an upper reference) |
| S5 | PIB Aug 2026 document | https://static.pib.gov.in/WriteReadData/specificdocs/documents/2026/aug/doc202686945401.pdf | PRS capacity quoted as 32,000 -> 1.5 lakh bookings/min (platform capacity, not a waiting-room rate) |
| S6 | datameet Indian Railways Data (CC0) | https://github.com/datameet/railways | Real public timetable snapshot (~2016): train numbers, names, types, classes, routes, halts. Used for train identity and routes only; contains no booking data |
| S7 | Free Press Journal: IRCTC Tatkal booking trends (analysis of 24 May - 2 Jun bookings) | https://www.freepressjournal.in/mumbai/irctc-tatkal-booking-trends-62-ac-tickets-sold-in-10-minutes-aadhaar-verification-to-be-mandatory-soon | ~2.25 lakh Tatkal tickets/day online; AC: 67,159 tickets (62.5%) in the first 10 min, ~5,615 in minute 1 and 22,827 in minute 2; non-AC: ~4% in minute 1, ~17.5% in minute 2 |
| S8 | Railway Board Commercial Circular 08 of 2025 | https://indianrailways.gov.in/railwayboard/uploads/directorate/traffic_comm/Comm_Cir_2025/CC%2008%20of%202025.pdf | Authorised agents may not book opening-day Tatkal tickets in the first 30 minutes: 10:00-10:30 (AC) and 11:00-11:30 (non-AC) |
| S9 | Business Standard: LocalCircles survey on Tatkal | https://www.business-standard.com/india-news/irctc-tatkal-ticketing-error-indian-railways-agents-125060200354_1.html | 70% of users trying Tatkal in the past year were waitlisted within a minute of opening (survey; loose cross-check only) |

How the anchors enter the generator, and how close the output lands:

| Anchor | Target | Generated | Deviation |
|---|---|---|---|
| AC Tatkal tickets issued (S7) | 107,454 | 106,197 | -1.17% |
| Non-AC Tatkal tickets issued (S7 total - AC) | 117,546 | 119,082 | +1.31% |
| General-quota tickets issued 10-12 (S2 x assumed 3%/hour) | 87,180 | 87,051 | -0.15% |
| AC Tatkal tickets booked in the first 10 min (S7) | 62.5% | 67.0% | shape, tuned |
| AC Tatkal tickets booked in minute 1 / minute 2 (S7) | 5.2% / 21.2% | 4.9% / 24.5% | shape, tuned |
| Non-AC Tatkal tickets booked in minute 1 / minute 2 (S7) | 4% / 17.5% | 3.9% / 19.5% | shape, tuned |
| Tatkal users waitlisted or without a ticket (S9 survey, loose) | ~70% of users who tried | AC 40.5%, non-AC 27.8% of first attempts that reached payment | not like-for-like: the trace excludes the 279,947 users who saw no seats and left before paying |
| Peak tickets per minute (S2 record day: 37,410 at 10:02) | below record | 26,093 at 10:01 | ordinary day |
| Agents barred 10:00-10:30 (AC Tatkal) and 11:00-11:30 (non-AC Tatkal) (S8) | rule | enforced; verified by validation | - |

## 4. Every parameter and its status

`ANCHOR` = tied to a published figure; `CALIBRATED` = fitted to hit an anchor; `ASSUMED` = **no public figure found, chosen by the author**.

| Parameter | Value | Status | Note |
|---|---|---|---|
| `daily_online_tickets` | 1453000 | ANCHOR | S2 mean tickets/day FY2025-26 |
| `tatkal_tickets_day` | 225000 | ANCHOR | S7 ~2.25 lakh Tatkal tickets/day; assumed sold within this window |
| `tatkal_ac_tickets_day` | 107454 | ANCHOR | S7: 67,159 / 0.625; non-AC Tatkal = total - AC (DERIVED) |
| `general_share_per_hour` | 0.03 | ASSUMED | non-Tatkal tickets per hour between 10:00 and 12:00, as a share of the day |
| `tk_mix_burst` | 0.17 | ASSUMED |  |
| `tk_mix_decay` | 0.5 | ASSUMED |  |
| `tk_burst_median_s` | 8.0 | ASSUMED |  |
| `tk_burst_sigma` | 1.0 | ASSUMED |  |
| `tk_decay_tau_s` | 900.0 | ASSUMED |  |
| `gen_steady_ramp` | 0.05 | ASSUMED |  |
| `mod_phi` | 0.8 | ASSUMED |  |
| `mod_sigma` | 0.15 | ASSUMED |  |
| `mod_block_s` | 20.0 | ASSUMED |  |
| `p_agent_general` | 0.085 | ASSUMED |  |
| `p_agent_tatkal` | 0.12 | ASSUMED |  |
| `p60_general` | 0.12 | ASSUMED |  |
| `pax_p` | [0.38, 0.27, 0.12, 0.12, 0.04, 0.07] | ASSUMED |  |
| `pax_p_agent` | [0.18, 0.22, 0.15, 0.2, 0.08, 0.17] | ASSUMED |  |
| `pax_p_tatkal` | [0.42, 0.3, 0.15, 0.13] | ASSUMED |  |
| `pax_p_tatkal_agent` | [0.2, 0.3, 0.22, 0.28] | ASSUMED |  |
| `quota_p` | [0.905, 0.04, 0.045, 0.01] | ASSUMED |  |
| `p_premium_tatkal` | 0.15 | ASSUMED |  |
| `pop_sigma` | 0.85 | ASSUMED |  |
| `demand_exp` | 1.15 | ASSUMED |  |
| `tatkal_demand_exp` | 1.35 | ASSUMED |  |
| `sold_exp` | 0.9 | ASSUMED |  |
| `sold_sigma` | 0.45 | ASSUMED |  |
| `sold_scale` | 3.0 | ASSUMED |  |
| `sold_day60` | 0.55 | ASSUMED |  |
| `tatkal_frac` | 0.25 | ASSUMED |  |
| `pt_frac_of_tatkal` | 0.3 | ASSUMED |  |
| `tqwl_frac` | 0.6 | ASSUMED |  |
| `p_research` | 0.75 | ASSUMED |  |
| `max_research` | 2 | ASSUMED |  |
| `p_rac` | 0.9 | ASSUMED |  |
| `p_wl_near` | 0.9 | ASSUMED |  |
| `p_wl_mid` | 0.75 | ASSUMED |  |
| `p_wl_far` | 0.6 | ASSUMED |  |
| `p_tqwl_near` | 0.6 | ASSUMED |  |
| `p_tqwl_mid` | 0.4 | ASSUMED |  |
| `p_tqwl_far` | 0.25 | ASSUMED |  |
| `p_pt_proceed` | 0.85 | ASSUMED |  |
| `rac_frac` | 0.07 | ASSUMED |  |
| `wl_frac_sl3a` | 0.7 | ASSUMED |  |
| `wl_frac_other` | 0.5 | ASSUMED |  |
| `pool_frac` | [0.89, 0.06, 0.04, 0.01] | ASSUMED |  |
| `queue_cap_per_s` | 1000.0 | ASSUMED |  |
| `queue_ar_phi` | 0.97 | ASSUMED |  |
| `queue_ar_sigma` | 0.04 | ASSUMED |  |
| `pay_fail_base` | 0.04 | ASSUMED |  |
| `pay_timeout_base` | 0.011 | ASSUMED |  |
| `pay_agent_factor` | 0.5 | ASSUMED |  |
| `retry_p_fail` | 0.62 | ASSUMED |  |
| `retry_p_timeout` | 0.4 | ASSUMED |  |
| `retry_max_attempt` | 3 | ASSUMED |  |
| `think_median_s` | 80.0 | ASSUMED |  |
| `think_sigma` | 0.5 | ASSUMED |  |
| `think_median_agent_s` | 45.0 | ASSUMED |  |
| `think_sigma_agent` | 0.4 | ASSUMED |  |
| `think_median_retry_s` | 50.0 | ASSUMED |  |
| `think_median_tatkal_s` | 27.0 | ASSUMED |  |
| `think_sigma_tatkal` | 0.6 | ASSUMED |  |
| `pay_ok_median_s` | 35.0 | ASSUMED |  |
| `pay_fail_median_s` | 22.0 | ASSUMED |  |
| `timeout_s` | (240.0, 420.0) | ASSUMED |  |
| `CALIBRATED` | {'TATKAL_AC': 450000, 'TATKAL_NONAC': 300000, 'GENERAL': 246000} | CALIBRATED | candidate arrivals per stream, fitted to the volume anchors |
| `SEED` | 20261122 | fixed | numpy PCG64 streams `[SEED,1..5]` for catalog, arrivals, simulation, modulation, realism layer |
| `N_TRAINS` | 1935 | REAL + ASSUMED | real trains drawn (seeded) from the S6 timetable; seats per coach SL/3A 72, 3E 80, 2A 46, 1A 18, CC 78, EC 52, 2S 108 (assumed) |
| `TYPE_POP_FACTOR` | {'RAJ': 1.8, 'DRNT': 1.5, 'SHTB': 1.5, 'SF': 1.15, 'EXP': 1.0, 'MAIL': 1.0, 'GR': 1.2, 'JSHTB': 1.1, 'SKR': 1.2} | ASSUMED | demand pull by train type |
| `TATKAL_CHARGE` | {'SL': (0.3, 100, 200), '3A': (0.3, 300, 400), '3E': (0.3, 300, 400), '2A': (0.3, 400, 500), 'CC': (0.3, 125, 225), 'EC': (0.3, 400, 500), '2S': (0.1, 10, 15)} | ASSUMED | share of base fare with min/max (INR); slabs differ between sources |
| `PAY_MODE_P` / agents | [0.6, 0.15, 0.13, 0.12] / [0.15, 0.05, 0.35, 0.45] | ASSUMED | UPI, CARD, NETBANKING, WALLET |
| `TARIFF`, `PREMIUM_FACTOR`, GST | approximate per-km fares, reservation/superfast charges | ASSUMED | not the official fare table |
| Premium Tatkal surge | fare x (1 + share of PT pool already sold) | ASSUMED | real PT pricing is dynamic and unpublished |

## 5. Method (short)

1. **Arrivals**: three streams. AC Tatkal (from 10:00) and non-AC Tatkal (from 11:00) each mix an opening burst (lognormal), an exponential decay and a steady tail; general bookings arrive at a mildly rising steady rate. A slow random AR(1) modulation thins arrivals (phased in over 10 min after an opening).
2. **Attributes**: Tatkal requests target the next day, choose TQ or PT, carry at most 4 passengers, and concentrate on popular trains; agents are absent for the first 30 min after each Tatkal opening. General requests use GN/LD/SS/DF quotas and journey dates 1-60 days ahead.
3. **Inventory**: per (train, class, journey date) seat pools: general (GN/LD/SS/DF, partly pre-sold), Tatkal and Premium Tatkal (released full at the opening), RAC, WL and TQWL caps. Tatkal: CNF, else TQWL, else regret; Premium Tatkal: CNF or regret. Berths are allotted from separate ranges per pool, so no berth is sold twice.
4. **View/decision**: the user sees availability at request time; on REGRET most re-search another train in the same stream; TQWL and Premium Tatkal prices lower the chance of proceeding. Commit happens after queue wait + think time + payment, so availability can run out in between (`NO_AVAILABILITY_REFUNDED`).
5. **Queue**: one shared waiting stage drained at an AR(1)-noisy rate with two short random brownouts; wait = backlog/rate with jitter, capped at 600 s.
6. **Payment**: failure/timeout probabilities rise with congestion and during three random gateway-incident windows; failed/timed-out users retry (no retries generated after 12:00).

## 6. Measured properties of the generated file

- Rows: **358,198** (349,099 sessions). Tickets issued: **312,330** (TATKAL_AC 106,197, TATKAL_NONAC 119,082, GENERAL 87,051).
- Row status: CNF 64.5%, RAC 1.2%, WL 21.5%, regret 12.8%. Regret reasons: PAYMENT_FAILURE 16,820, PAYMENT_TIMEOUT 4,402, NO_AVAILABILITY_REFUNDED 24,646.
- Quotas: GN 23.3%, LD 1.0%, SS 1.2%, DF 0.3%, TQ 61.6%, PT 12.7%. Users: INDIVIDUAL 96.8%, AGENT 3.2%.
- TQWL share of issued Tatkal tickets: AC 31.3%, non-AC 23.5%.
- Peak requests per minute: **56,726** (minute starting 10:00). Peak tickets booked per minute: **26,093**. 15-min request bins (10:00..11:45): [119037, 22281, 17021, 15995, 105518, 34912, 23255, 20179].
- Queue wait seconds (median / p95 / max): 10:00-10:05: 8.9 / 30.4 / 59.1; 10:05-11:00: 0.9 / 2.1 / 8.5; 11:00-11:05: 2.7 / 16.2 / 30.9; 11:05-12:00: 0.9 / 2.0 / 8.2.
- Payment outcomes: 10:00-10:10: success 93.6%, failure 5.1%, timeout 1.3%; 10:10-11:00: success 94.9%, failure 4.0%, timeout 1.1%; 11:00-11:10: success 94.4%, failure 4.4%, timeout 1.2%; 11:10-12:00: success 93.7%, failure 5.0%, timeout 1.3%.

## 7. Limitations (state these in the report)

- Only the **daily volume, the Tatkal ticket counts and their first-minutes timing, and the agent rule** are tied to published data, and those come from news reports of one ~10-day analysis and an official circular. Seat pools, Tatkal quota sizes, queue, payment, passenger mix, popularity and the general-booking rate are **assumptions**.
- Train numbers, names, routes and halts are **real public timetable entries** (S6, ~2016 snapshot). Coach counts, seat pools, popularity and every booking are **synthetic**; per-train results must not be read as that train's real demand.
- PNRs, berths, passengers, fares, payment modes and durations are generated; they describe no real passenger or ticket.
- Not modelled: cancellations, counter sales, Tatkal sold after 12:00, bots, partial-confirmation PNRs, and the Aadhaar authentication step.

## 8. Wording the report can truthfully use

> "The workload is a **synthetic** 10:00-12:00 Tatkal-window trace generated with a fixed seed (data card and generator provided). Train numbers, names and routes come from a real public Indian Railways timetable (datameet, CC0). Daily volume, Tatkal ticket counts, the share of Tatkal tickets booked in the first minutes and the agent restriction are calibrated to published figures; all remaining parameters are stated assumptions."
