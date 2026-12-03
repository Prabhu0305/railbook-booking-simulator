"""Reproducible batch pipeline for the supplied train booking trace dataset."""
from pathlib import Path
import pandas as pd

from strategy_simulator import STRATEGIES, compare_strategies
from train_trace_loader import DEFAULT_TRACE_PATH, load_booking_requests


def main():
    source = DEFAULT_TRACE_PATH
    output = Path("traces")
    output.mkdir(parents=True, exist_ok=True)
    print(f"Loading multi-span train traces from {source}")
    requests = load_booking_requests(source)
    requests.to_csv(output / "booking_requests.csv", index=False)
    print(f"Collapsed {len(pd.read_csv(source)):,} spans into {len(requests):,} requests.")

    group_cols = ["train_id", "date", "hour", "travel_class", "quota"]
    strategy_frames = {name: [] for name in STRATEGIES}
    summaries = []
    groups = list(requests.groupby(group_cols, sort=False, dropna=False))
    print(f"Comparing {len(groups):,} train/time/class/quota windows.")
    for key, batch in groups:
        batch = batch.sort_values(["arrival_minute", "request_id"]).copy()
        batch["arrival_minute"] -= batch["arrival_minute"].min()
        # The trace's first observed remaining-seat count is the reproducible
        # starting supply for this booking window.
        capacity = max(1, int(batch.iloc[0]["seats_remaining_before"]) + int(batch.iloc[0]["passenger_count"]))
        results, summary = compare_strategies(batch, capacity, seed=42)
        for name, frame in results.items():
            strategy_frames[name].append(frame)
        for _, row in summary.iterrows():
            entry = dict(zip(group_cols, key))
            entry.update(row.to_dict())
            entry["capacity"] = capacity
            summaries.append(entry)

    combined = []
    for strategy, frames in strategy_frames.items():
        frame = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
        frame.to_csv(output / f"strategy_{strategy}.csv", index=False)
        combined.append(frame)
    pd.concat(combined, ignore_index=True).to_csv(output / "all_strategies_combined.csv", index=False)
    summary_df = pd.DataFrame(summaries)
    summary_df.to_csv(output / "strategy_window_summary.csv", index=False)

    overall = summary_df.groupby("strategy").agg(
        windows=("strategy", "count"), requests=("requests", "sum"), passengers=("passengers", "sum"),
        confirmed_passengers=("confirmed_passengers", "sum"), waitlisted=("waitlisted", "sum"),
        payment_failed=("payment_failed", "sum"), revenue=("revenue", "sum"),
    )
    overall["confirmation_rate_pct"] = (overall.confirmed_passengers / overall.passengers * 100).round(1)
    overall.to_csv(output / "strategy_overall_summary.csv")
    report = ["TRAIN BOOKING TRACE ANALYSIS", "=" * 32,
              f"Source: {source}", f"Trace spans: {len(pd.read_csv(source)):,}",
              f"Booking requests: {len(requests):,}", f"Train/time/class/quota windows: {len(groups):,}",
              "", "Overall simulated strategy results:", overall.to_string(),
              "", "Source note: input is a supplied IRCTC-style trace file. Its official provenance is not established by this project.",
              "Simulation note: payment rate (94%), fare (₹250), and service time are scenario defaults; capacity is derived from the first remaining-seat observation in each window."]
    (output / "analysis_report.txt").write_text("\n".join(report), encoding="utf-8")
    print(f"Complete. Normalized requests and strategy analyses are in {output.resolve()}")


if __name__ == "__main__":
    main()
