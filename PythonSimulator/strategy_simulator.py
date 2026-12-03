"""Deterministic train seat allocation strategies and comparison metrics."""
from __future__ import annotations

import numpy as np
import pandas as pd

STRATEGIES = ("fcfs", "priority", "round_robin", "lottery")
STRATEGY_LABELS = {
    "fcfs": "First come, first served",
    "priority": "Priority boarding",
    "round_robin": "Passenger round robin",
    "lottery": "Random lottery",
}


def simulate_strategy(requests: pd.DataFrame, capacity: int, strategy: str, seed: int = 42,
                      payment_success_rate: float = 0.94, fare: float = 250.0,
                      service_seconds: float = 8.0) -> pd.DataFrame:
    """Simulate one train departure; each row is a party requesting seats."""
    if strategy not in STRATEGIES:
        raise ValueError(f"Unknown strategy: {strategy}")
    if capacity < 1:
        raise ValueError("Capacity must be at least 1")
    if not 0 <= payment_success_rate <= 1:
        raise ValueError("Payment success rate must be between 0 and 1")
    df = requests.copy().reset_index(drop=True)
    if "request_id" not in df:
        df["request_id"] = [f"REQ-{i + 1:06d}" for i in range(len(df))]
    if "priority" not in df:
        df["priority"] = 1
    if "arrival_minute" not in df:
        df["arrival_minute"] = np.arange(len(df), dtype=float)
    if "passenger_count" not in df:
        df["passenger_count"] = 1
    df["passenger_count"] = pd.to_numeric(df["passenger_count"], errors="coerce").fillna(1).clip(1, capacity).astype(int)

    arrival = df["arrival_minute"].astype(float)
    if strategy == "priority":
        order = df.assign(_arrival=arrival).sort_values(
            ["priority", "_arrival", "request_id"], ascending=[False, True, True]).index.tolist()
    elif strategy == "lottery":
        order = np.random.default_rng(seed).permutation(len(df)).tolist()
    elif strategy == "round_robin" and "user_id" in df:
        users: dict[str, list[int]] = {}
        for i, row in df.assign(_arrival=arrival).sort_values(["_arrival", "request_id"]).iterrows():
            users.setdefault(str(row["user_id"]), []).append(i)
        order = []
        while any(users.values()):
            for user in sorted(users):
                if users[user]:
                    order.append(users[user].pop(0))
    else:
        order = df.assign(_arrival=arrival).sort_values(["_arrival", "request_id"]).index.tolist()

    # Payment outcomes are fixed per request across strategies, so comparisons are fair.
    payment_rng = np.random.default_rng(seed + 104729)
    request_payment = {i: payment_rng.random() < payment_success_rate for i in range(len(df))}
    results: list[dict | None] = [None] * len(df)
    seats_used, confirmed_party, confirmed_requests = 0, 0, 0
    queue_pos = 0
    for idx in order:
        row = df.loc[idx]
        minute = float(row["arrival_minute"])
        party = int(row["passenger_count"])
        payment_ok = request_payment[idx]
        if not payment_ok:
            status, seat, wait, position = "payment_failed", "", 0.0, 0
        elif seats_used + party <= capacity:
            status, seat = "confirmed", f"{seats_used + 1:02d}" if party == 1 else f"{seats_used + 1:02d}-{seats_used + party:02d}"
            wait, position = max(0.0, (confirmed_requests * service_seconds / 60.0) - minute), 0
            seats_used += party
            confirmed_party += party
            confirmed_requests += 1
        else:
            status, seat = "waitlisted", ""
            queue_pos += 1
            position = queue_pos
            wait = max(0.0, ((confirmed_requests + queue_pos - 1) * service_seconds / 60.0) - minute)
        results[idx] = {
            "strategy": strategy, "sim_status": status, "sim_seat": seat,
            "payment_status": "success" if payment_ok else "failed",
            "wait_minutes": round(wait, 2), "queue_position": position,
            "party_size": party, "fare": round(fare * party, 2) if status == "confirmed" else 0.0,
        }
    annotated = pd.DataFrame(results)
    return pd.concat([df, annotated], axis=1)


def compare_strategies(requests: pd.DataFrame, capacity: int, strategies=None, seed: int = 42,
                       payment_success_rate: float = 0.94, fare: float = 250.0,
                       service_seconds: float = 8.0):
    strategies = strategies or STRATEGIES
    results = {name: simulate_strategy(requests, capacity, name, seed, payment_success_rate, fare, service_seconds) for name in strategies}
    rows = []
    total_demand = int(pd.to_numeric(requests.get("passenger_count", 1), errors="coerce").fillna(1).sum()) if len(requests) else 0
    for name, result in results.items():
        confirmed = result["sim_status"].eq("confirmed")
        confirmed_passengers = int(result.loc[confirmed, "party_size"].sum())
        rows.append({"strategy": name, "requests": len(result), "passengers": total_demand,
                     "confirmed": int(confirmed.sum()), "confirmed_passengers": confirmed_passengers,
                     "waitlisted": int(result["sim_status"].eq("waitlisted").sum()),
                     "payment_failed": int(result["sim_status"].eq("payment_failed").sum()),
                     "confirmation_rate": round(float(confirmed_passengers / total_demand * 100) if total_demand else 0, 1),
                     "avg_wait_minutes": round(float(result["wait_minutes"].mean()) if len(result) else 0, 2),
                     "revenue": round(float(result["fare"].sum()), 2),
                     "utilization": round(float(confirmed_passengers / capacity * 100), 1)})
    return results, pd.DataFrame(rows)


class StrategySimulator:
    """Compatibility wrapper for the batch pipeline."""
    def __init__(self, traces_df, seed=42):
        self.original_df, self.seed = traces_df.copy(), seed

    def run_all_strategies(self):
        output = {}
        group_cols = [c for c in ("train_id", "departure") if c in self.original_df]
        batches = self.original_df.groupby(group_cols, sort=False) if group_cols else [(None, self.original_df)]
        for strategy in STRATEGIES:
            chunks = []
            for _, batch in batches:
                capacity = int(batch["capacity"].iloc[0]) if "capacity" in batch else 40
                chunks.append(simulate_strategy(batch, capacity, strategy, self.seed))
            output[strategy] = pd.concat(chunks, ignore_index=True) if chunks else pd.DataFrame()
        return output

    def save_results(self, results, output_dir="traces"):
        from pathlib import Path
        path = Path(output_dir); path.mkdir(parents=True, exist_ok=True)
        for name, df in results.items():
            df.to_csv(path / f"strategy_{name}.csv", index=False)
        combined = pd.concat(results.values(), ignore_index=True) if results else pd.DataFrame()
        combined.to_csv(path / "all_strategies_combined.csv", index=False)
        return combined
