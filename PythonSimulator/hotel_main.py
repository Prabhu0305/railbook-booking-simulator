"""Run reproducible hotel allocation comparisons over all historical windows."""
from pathlib import Path
import pandas as pd

from hotel_simulator import LABELS, STRATEGIES, compare_hotel_strategies, load_hotel_bookings

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data" / "hotel_bookings.csv"
OUTPUT = Path("hotel_results")


def main():
    OUTPUT.mkdir(parents=True, exist_ok=True)
    bookings = load_hotel_bookings(DATA)
    bookings.to_csv(OUTPUT / "normalized_bookings.csv", index=False)
    window_cols = ["hotel", "arrival_date", "reserved_room_type"]
    summaries = []
    windows = list(bookings.groupby(window_cols, sort=True, dropna=False))
    print(f"Loaded {len(bookings):,} reservations across {len(windows):,} hotel/date/room-type windows.")
    for key, frame in windows:
        # Inventory is not published; use 70% of requests as a transparent,
        # deliberately constrained capacity scenario for every window.
        capacity = max(1, int(round(len(frame) * 0.70)))
        _, summary = compare_hotel_strategies(frame, capacity, STRATEGIES, seed=42,
                                              payment_success_rate=0.98,
                                              overbooking_pct=0,
                                              queue_days_per_booking=0.25)
        row_context = dict(zip(window_cols, key))
        for _, row in summary.iterrows():
            item = {**row_context, **row.to_dict()}
            item["capacity_assumption"] = capacity
            summaries.append(item)

    detail = pd.DataFrame(summaries)
    detail.to_csv(OUTPUT / "strategy_window_summary.csv", index=False)
    overall = detail.groupby("strategy", as_index=False).agg(
        windows=("requests", "size"), requests=("requests", "sum"),
        confirmed=("confirmed", "sum"), cancelled=("cancelled", "sum"),
        no_show=("no_show", "sum"), walked=("walked", "sum"),
        waitlisted=("waitlisted", "sum"), payment_failed=("payment_failed", "sum"),
        revenue=("revenue", "sum"),
    )
    overall["confirmation_rate_pct"] = (overall.confirmed / overall.requests * 100).round(1)
    overall.to_csv(OUTPUT / "strategy_overall_summary.csv", index=False)

    historical = bookings.assign(arrival_month=bookings.arrival_date.dt.to_period("M").astype(str)).groupby(["hotel", "arrival_month"], as_index=False).agg(
        reservations=("request_id", "size"), cancellation_rate=("observed_cancelled", "mean"),
        average_adr=("adr", "mean"), mean_actual_waitlist_days=("days_in_waiting_list", "mean"),
    )
    historical["cancellation_rate_pct"] = (historical.pop("cancellation_rate") * 100).round(1)
    historical.to_csv(OUTPUT / "historical_monthly_summary.csv", index=False)

    report = [
        "HOTEL BOOKING DEMAND — STRATEGY SIMULATION",
        "=" * 48,
        f"Source rows: {len(bookings):,}",
        f"Scenario windows: {len(windows):,}",
        f"Hotels: {', '.join(sorted(bookings.hotel.unique()))}",
        "Capacity: 70% of observed reservations in each date/room-type window (inventory not published).",
        "Modeled payment success: 98%; overbooking: 0%; random seed: 42.",
        "",
        "Overall strategy comparison:",
        overall.assign(strategy=overall.strategy.map(LABELS)).to_string(index=False),
        "",
        "Historical and simulated outputs are separate. See data/README.md for source and attribution.",
    ]
    (OUTPUT / "analysis_report.txt").write_text("\n".join(report), encoding="utf-8")
    print(f"Wrote scenario summaries and report to {OUTPUT.resolve()}")


if __name__ == "__main__":
    main()
