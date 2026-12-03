"""Hotel room allocation simulation grounded in the public Hotel Booking Demand data."""
from __future__ import annotations

import numpy as np
import pandas as pd

STRATEGIES = ("fcfs", "priority", "round_robin", "lottery")
LABELS = {
    "fcfs": "First come, first served",
    "priority": "Contract/group priority",
    "round_robin": "Channel round robin",
    "lottery": "Random lottery",
}

MONTHS = {m: i for i, m in enumerate(
    ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"], 1)}


def load_hotel_bookings(path) -> pd.DataFrame:
    df = pd.read_csv(path)
    df["arrival_date"] = pd.to_datetime({
        "year": pd.to_numeric(df["arrival_date_year"], errors="coerce"),
        "month": df["arrival_date_month"].map(MONTHS),
        "day": pd.to_numeric(df["arrival_date_day_of_month"], errors="coerce"),
    }, errors="coerce")
    numeric = ["lead_time", "adults", "children", "babies", "stays_in_weekend_nights", "stays_in_week_nights", "days_in_waiting_list", "adr", "is_canceled"]
    for col in numeric:
        df[col] = pd.to_numeric(df[col], errors="coerce").fillna(0)
    df["stay_nights"] = df["stays_in_weekend_nights"] + df["stays_in_week_nights"]
    df["guest_count"] = df["adults"] + df["children"] + df["babies"]
    df["booking_date_est"] = df["arrival_date"] - pd.to_timedelta(df["lead_time"], unit="D")
    df["request_id"] = np.arange(1, len(df) + 1)
    df["observed_no_show"] = df["reservation_status"].astype(str).eq("No-Show")
    df["observed_cancelled"] = df["is_canceled"].astype(bool) & ~df["observed_no_show"]
    return df.dropna(subset=["arrival_date"])


def _order_requests(requests: pd.DataFrame, strategy: str, seed: int) -> list[int]:
    # Booking date is reconstructed from arrival date minus the recorded lead time.
    # Equal-day order has no timestamp in the source; request_id breaks ties reproducibly.
    base = requests.sort_values(["booking_date_est", "request_id"])
    if strategy == "fcfs":
        return base.index.tolist()
    if strategy == "priority":
        rank = requests["customer_type"].map({"Contract": 3, "Group": 2, "Transient-party": 1, "Transient": 1}).fillna(1)
        return requests.assign(_rank=rank).sort_values(["_rank", "booking_date_est", "request_id"], ascending=[False, True, True]).index.tolist()
    if strategy == "lottery":
        return np.random.default_rng(seed).permutation(requests.index.to_numpy()).tolist()
    if strategy == "round_robin":
        # Interleave reservation channels in arrival order to reduce a single channel's burst dominance.
        channels: dict[str, list[int]] = {}
        for idx, row in base.iterrows():
            channels.setdefault(str(row["distribution_channel"]), []).append(idx)
        order: list[int] = []
        while any(channels.values()):
            for channel in sorted(channels):
                if channels[channel]:
                    order.append(channels[channel].pop(0))
        return order
    raise ValueError(f"Unknown strategy: {strategy}")


def simulate_hotel_strategy(requests: pd.DataFrame, capacity: int, strategy: str, seed: int = 42,
                            payment_success_rate: float = 1.0, overbooking_pct: float = 0.0,
                            queue_days_per_booking: float = 0.25) -> pd.DataFrame:
    """Allocate room requests for one hotel/date/room type and use recorded outcomes."""
    if strategy not in STRATEGIES:
        raise ValueError(f"Unknown strategy: {strategy}")
    if capacity < 1 or not 0 <= payment_success_rate <= 1 or not 0 <= overbooking_pct <= 50:
        raise ValueError("Capacity, payment rate, or overbooking percentage is out of range")
    df = requests.copy().reset_index(drop=True)
    if df.empty:
        return df
    order = _order_requests(df, strategy, seed)
    # Shared payment draws keep strategy comparisons on the same scenario.
    rng = np.random.default_rng(seed + 1009)
    pay_draw = {i: rng.random() < payment_success_rate for i in range(len(df))}
    bookable = max(1, int(round(capacity * (1 + overbooking_pct / 100))))
    status: dict[int, str] = {}
    waiting: list[int] = []
    accepted: list[int] = []
    for idx in order:
        if not pay_draw[idx]:
            status[idx] = "payment_failed"
        elif len(accepted) < bookable:
            status[idx] = "accepted"
            accepted.append(idx)
        else:
            status[idx] = "waitlisted"
            waiting.append(idx)

    # Historical cancellations/no-shows release rooms; promote eligible waitlisted requests.
    active = [i for i in accepted if not bool(df.loc[i, "observed_cancelled"])
              and str(df.loc[i, "reservation_status"]) != "No-Show"]
    if len(active) > capacity:
        # When the optional overbooking policy exceeds actual rooms, the tail of
        # the selected allocation order represents guests the hotel must walk.
        for idx in active[capacity:]:
            status[idx] = "walked"
        available = 0
    else:
        available = capacity - len(active)
    for idx in waiting:
        if bool(df.loc[idx, "observed_cancelled"]):
            status[idx] = "cancelled"
        elif str(df.loc[idx, "reservation_status"]) == "No-Show":
            status[idx] = "no_show"
    for idx in waiting:
        if available <= 0:
            break
        if status[idx] == "waitlisted":
            status[idx] = "promoted"
            available -= 1

    rows = []
    queue_positions = {idx: i + 1 for i, idx in enumerate(i for i in waiting if status[i] == "waitlisted")}
    for idx in range(len(df)):
        row = df.loc[idx]
        outcome = status.get(idx, "waitlisted")
        if outcome == "accepted":
            if bool(row["observed_cancelled"]):
                outcome = "cancelled"
            elif str(row["reservation_status"]) == "No-Show":
                outcome = "no_show"
            else:
                outcome = "confirmed"
        wait_pos = queue_positions.get(idx, 0)
        is_confirmed = outcome in ("confirmed", "promoted")
        nights = max(0, float(row["stay_nights"]))
        revenue = max(0.0, float(row["adr"])) * nights if is_confirmed else 0.0
        actual_wait = float(row["days_in_waiting_list"])
        simulated_wait = (wait_pos * queue_days_per_booking) if outcome == "waitlisted" else actual_wait if outcome == "promoted" else 0.0
        rows.append({
            "sim_strategy": strategy, "sim_status": outcome,
            "payment_status": "success" if pay_draw[idx] else "failed",
            "queue_position": wait_pos if outcome == "waitlisted" else 0,
            "observed_wait_days": actual_wait, "sim_wait_days": round(simulated_wait, 2),
            "sim_revenue": round(revenue, 2), "bookable_inventory": bookable,
        })
    return pd.concat([df.reset_index(drop=True), pd.DataFrame(rows)], axis=1)


def compare_hotel_strategies(requests: pd.DataFrame, capacity: int, strategies=None, seed: int = 42,
                             payment_success_rate: float = 1.0, overbooking_pct: float = 0.0,
                             queue_days_per_booking: float = 0.25):
    strategies = strategies or STRATEGIES
    results = {name: simulate_hotel_strategy(requests, capacity, name, seed, payment_success_rate,
                                             overbooking_pct, queue_days_per_booking) for name in strategies}
    total = len(requests)
    rows = []
    for name, frame in results.items():
        confirmed = frame["sim_status"].isin(["confirmed", "promoted"])
        rows.append({
            "strategy": name, "requests": total, "confirmed": int(confirmed.sum()),
            "cancelled": int(frame["sim_status"].eq("cancelled").sum()),
            "no_show": int(frame["sim_status"].eq("no_show").sum()),
            "walked": int(frame["sim_status"].eq("walked").sum()),
            "waitlisted": int(frame["sim_status"].eq("waitlisted").sum()),
            "payment_failed": int(frame["sim_status"].eq("payment_failed").sum()),
            "confirmation_rate": round(float(confirmed.mean() * 100) if total else 0, 1),
            "avg_observed_wait_days": round(float(frame["observed_wait_days"].mean()) if total else 0, 2),
            "avg_sim_wait_days": round(float(frame.loc[frame["sim_status"].eq("waitlisted"), "sim_wait_days"].mean()) if frame["sim_status"].eq("waitlisted").any() else 0, 2),
            "revenue": round(float(frame["sim_revenue"].sum()), 2),
            "utilization": round(float(confirmed.sum() / capacity * 100), 1),
        })
    return results, pd.DataFrame(rows)
