# RailBook — Booking Trace Simulation Studio

A full-stack train booking simulator and trace analysis dashboard. It replays the supplied 10:00–12:00 IST synthetic Tatkal-window booking workload (AC Tatkal opens at 10:00, non-AC Tatkal at 11:00, general bookings continue) and compares ten request-scheduling and admission-control policies for a selected train, class, quota, journey date and booking-time window.

> **Data label:** every booking request in the bundled trace is synthetic; it contains no IRCTC or passenger booking records. Train numbers, names, classes, routes and halts are **real** entries from a public Indian Railways timetable (datameet, CC0). Aggregate volume, the first-hour share, the 08:00 peak and the access rules are calibrated to published figures; capacity, queue, payment, passenger mix, user mix and train popularity are generated assumptions. See [data/DATA_CARD.md](data/DATA_CARD.md) before interpreting results.

## Run locally

Use two PowerShell terminals from this project folder.

Terminal 1 — backend:

```powershell
npm run dev:server
```

Terminal 2 — frontend:

```powershell
npm run dev:client
```

Open `http://localhost:3000`. The backend reads `data/synthetic_irctc_trace_1000_1200.csv` and `data/synthetic_train_catalog.csv` directly. The first data request loads and normalizes the trace in memory; later requests reuse it.

Both development servers listen on the local network. To use the website from a phone or another computer on the same Wi-Fi, get this PC's IPv4 address with `ipconfig`, then open `http://<PC-IPv4-address>:3000` on the other device while both terminals are running. The Vite server forwards `/api` requests to this PC's backend on port 5001. For a built deployment, run `npm run build:client` and `npm run server`, then open `http://<PC-IPv4-address>:5001`. Allow Node.js through Windows Defender Firewall on **Private networks** if Windows prompts or the page cannot connect. Devices must be on the same network; guest Wi-Fi/client isolation can prevent access.

For a production-style static frontend build:

```powershell
npm run build:client
npm run server
```

## What the replay dashboard does

1. Select a synthetic train, class, journey date, quota and booking time window.
2. Set available seats, booking-worker concurrency, payment service time (recorded in the trace, or modeled), starvation aging (0 = off), seat-hold timeout, token-bucket and waiting-room settings, fare and random seed.
3. Run one or more scheduling policies on the same requests, recorded payment outcomes and seeded payment durations.
4. Compare confirmation and payment outcomes, RAC/WL, mean/p95 queue wait and response time, throughput, worker utilization, peak queue, aging overrides, inventory-blocked requests and Jain fairness.
5. Inspect every request and the full chronological event trace, or export request and event CSVs. Dataset Insights shows the Tatkal-window demand profile and source trace breakdowns.
6. Start the live booking window and switch between coach blueprints. Seats lock amber when each request enters payment, turn green when payment succeeds, and turn red when it fails. A released seat can then be assigned to the next eligible waiting party. Pause, resume, reset or replay the window.

Retries with the same `session_id` are grouped into one booking request; the first-attempt timestamp and final recorded payment outcome are retained. The simulator models a distributed booking pipeline as discrete-event components: request ingress, a scheduling queue, a configurable pool of booking workers, atomic seat locks, payment resolution and seat-release / queue promotion. A worker starts a request only when enough seats are available for the whole party. Those seats stay amber for the configured payment duration, then all turn green on success or red on failure; a failure releases inventory immediately for the next eligible party. Payments already in progress are atomic and are not preempted.

The supported policies are FCFS, Round Robin, SJF, non-preemptive SRTF, Priority, Multi-Priority Queue, MLFQ, seeded lottery, and two strategies used by real high-demand ticketing systems:

- **Virtual waiting room** (Ticketmaster / Queue-it style): requests arriving in the first *N* seconds after opening are treated as already waiting at opening time and get a seeded random queue position; later arrivals queue FIFO behind them.
- **Token-bucket rate limiting**: admission control at ingress. Each admitted request uses a token; tokens refill at a fixed rate up to the bucket size. A request without a token receives "retry later" and retries with exponential backoff; after the configured retries it gives up (`RATE_LIMITED`).

A **seat-hold timeout** can be applied to every policy: a seat locked for payment is released when the hold expires, even if the payment is still running (`HOLD_EXPIRED`), so stuck payments stop blocking inventory. The aging rule promotes the longest-waiting eligible request to prevent scheduler starvation. Requests blocked by unavailable inventory are reported separately because aging cannot create seats when all inventory is confirmed. Strategy comparisons use identical per-request payment durations and outcomes. SJF/SRTF use the modeled payment duration; Priority uses the source's recorded queue delay; Multi-Priority Queue and Round Robin use user groups when the selected trace contains multiple groups. When a scenario has no scheduler contention or has only one user group, some policies can naturally produce identical outcomes.

By default the payment service time is each request's recorded `payment_duration_s` from the trace (itself a generated value); a modeled duration with seeded variation can be selected instead. Aging is off by default so each policy's own ordering is visible. Requests are all-or-nothing by passenger count: a group request can occupy several seats, so request count and occupied-seat count differ. The coach layout and seat IDs are synthetic. Seat inventory defaults to the seats still free when the window opened for that train, class, date and quota (`data/synthetic_inventory_at_1000.csv`; general quotas for near dates are largely pre-sold), together with the RAC and waitlist places left; it can be changed to model tighter or looser supply.

The trace contains no physical seat assignments. Coach geometry and seat IDs are inferred from synthetic class capacities; per-seat counters show how many payment holds and waitlist promotions have touched that berth. Payment duration and the hold-to-red-to-promotion sequence are simulator assumptions because the trace contains final payment outcomes, not transaction latency or in-flight states.

## Trace contents

`data/synthetic_irctc_trace_1000_1200.csv` contains 358,198 payment-stage attempts grouped into 349,099 sessions, from 10:00 to 12:00 on one booking day (23 Nov 2026). Quotas are Tatkal (TQ), Premium Tatkal (PT) and the general quotas (GN/LD/SS/DF); Tatkal requests are for the next day, carry at most 4 passengers, have their own seat pools and waitlist (TQWL), and agents are barred for the first 30 minutes after each Tatkal opening. Daily volume, Tatkal ticket counts and the share of Tatkal tickets sold in the first minutes are calibrated to published figures (see the data card). Each row has an IRCTC-style record: timestamp, session/retry, user type, web/app channel, real train number and name, class, quota, journey date, real boarding and destination halts with km, passenger ages and genders (consistent with LD/SS quota rules), queue wait, think time, payment mode, payment duration and outcome, commit time, final status, per-passenger booking status (`CNF/S4/37/UB`, `RAC 12`, `GNWL 45`), PNR and fare. `data/synthetic_train_catalog.csv` lists the 1,200 real trains used, with assumed coach counts and seat pools. `data/build_train_reference.py` builds `data/reference/` from the public timetable; `data/generate_synthetic_irctc_trace.py` reproduces the trace; `data/validate_trace.py` checks it (quota rules, unique PNRs, no berth allotted twice, routes, timestamps, no overselling). The [data card](data/DATA_CARD.md) documents generator assumptions, validation and interpretation limits.

## Stack

- React, Vite, Tailwind CSS and Recharts
- Node.js, Express and SQLite for the existing simulation history and analysis routes
- CSV trace and catalog files as the source for this replay workflow

## Main files

- `client/src/pages/TraceReplay.jsx` — strategy comparison, controls and allocation detail.
- `client/src/pages/TraceOverview.jsx` — trace demand and outcome analysis.
- `server/src/traceDataset.js` — trace loading, retry grouping, filters and strategy replay.
- `server/src/routes.js` — `/api/trace/options`, `/api/trace/overview` and `/api/trace/compare` endpoints.
- `data/DATA_CARD.md` — data provenance, generator method and limitations.

## Hotel booking simulation (real data)

The **Hotel simulation** and **Hotel dataset insights** pages use real bookings from two hotels in Portugal: *Hotel booking demand datasets* (Antonio, Almeida & Nunes, Data in Brief 22, 2019, doi:10.1016/j.dib.2018.11.126, open access). The file is `data/hotel/hotel_bookings.csv` (119,390 rows; 118,564 used after removing zero-night, zero-guest and negative-price rows).

Every booking whose stay overlaps the chosen arrival month is replayed as a request on its real booking date (arrival minus lead time), with its real stay, price, deposit, and real cancellation or no-show date. Six policies are compared on the same requests: FCFS, FCFS + waitlist, overbooking, deposit priority, revenue threshold (bid price) and minimum stay. Metrics: acceptance, stays, real cancellations and no-shows, walked guests, waitlist promotions and waiting days, nightly occupancy, revenue, RevPAR, revenue lost to rejections, and Jain fairness across customer types.

Room counts are not published, so capacity is derived from peak observed occupancy (City 226, Resort 187); at that capacity FCFS reproduces the historical outcome, which validates the replay. The data contains only accepted bookings, and booking dates have day resolution. See [data/hotel/DATA_CARD.md](data/hotel/DATA_CARD.md).

- `server/src/hotelDataset.js` — loading, cleaning, trace analysis and the day-by-day hotel replay.
- `client/src/pages/HotelSimulation.jsx`, `client/src/pages/HotelOverview.jsx` — hotel pages.
