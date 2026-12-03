# Booking Simulator and Trace Analysis

The primary project is a hotel-room booking simulator grounded in a documented, real-world reservation dataset. It compares allocation policies under limited inventory, cancellation, no-show, queue and payment scenarios. A separate train booking dashboard remains available for the supplied train trace data.

## Recommended: hotel booking project

The [Hotel Booking Demand dataset](data/README.md) contains 119,390 historical reservations from a resort hotel and a city hotel in Portugal. It was extracted from hotel property-management systems and published as an open-access research dataset. It includes booking lead time, arrival date, room type, customer type, channel, deposit category, daily rate, cancellations, no-shows and actual waiting-list days.

Start the interactive hotel simulator:

```powershell
python -m pip install -r requirements.txt
streamlit run hotel_dashboard.py
```

Select hotel, arrival year/month/day and reserved room type. Set room inventory, modeled payment success, overbooking, waitlist service rate and random seed, then compare FCFS, contract/group priority, channel round robin and lottery. Inspect cohort fairness and reservation-level results, and download CSV outputs.

Run booking strategies for each historical hotel/date/room-type window in batch:

```powershell
python hotel_main.py
```

Batch outputs are written to `hotel_results/`.

## Simulator method and limits

The dataset has no exact booking timestamps, so the simulator estimates booking date as arrival date minus recorded lead time; stable row order resolves ties. Each row is one reservation, modeled as one room request because the source does not report rooms per reservation. Priority and channel round robin are policy scenarios, since personal customer IDs are not included. Historical cancellation/no-show outcomes are replayed; cancellations release inventory for waitlist promotion. Overbooking can create simulated guests who are walked.

The dataset does not include individual payment transaction results. The payment slider adds an explicitly modeled failure rate with shared random draws across strategies. Recorded deposit categories are not treated as payment outcomes. Scenario capacity and queue service rate are editable assumptions. Revenue estimates use recorded ADR multiplied by stay nights for rooms used, and do not represent audited hotel profit.

## Train booking dashboard

The existing train scenario is still available:

```powershell
streamlit run dashboard.py
```

It uses the supplied IRCTC-style trace spans in `data/irctc_peak_2hr_booking_traces_2lakh.csv`; the trace file's official provenance is not documented. Train trace normalization is handled by `train_trace_loader.py`, allocation strategies by `strategy_simulator.py`, and the batch workflow by `main.py`.

## Project workflow

1. **Source data:** use the included hotel PMS dataset and cite the original article, or document an alternate authorized real register/log.
2. **Normalize records:** `hotel_simulator.py` derives arrival dates, estimated booking dates, guest counts and stay nights.
3. **Select a scenario:** choose a hotel, arrival date and room type; set inventory and simulation assumptions.
4. **Compare strategies:** run the same request set through each selected policy with shared payment draws and the same historical cancellation/no-show outcomes.
5. **Analyze:** compare confirmations, cancellations, no-shows, waitlist, overbooking walk-outs, utilization, revenue and fairness across customer types.
6. **Reproduce:** reuse the same filters and random seed, or rerun `hotel_main.py` to export all historical windows.

## Key files

- `hotel_dashboard.py` — main interactive project dashboard.
- `hotel_simulator.py` — public hotel data loader, policies, simulation and metrics.
- `hotel_main.py` — reproducible batch analysis.
- `data/hotel_bookings.csv` — downloaded public reservation dataset.
- `data/README.md` — source, attribution, license and checksum.
- `dashboard.py` — train trace dashboard.
- `strategy_simulator.py` and `train_trace_loader.py` — train simulation and normalization.
