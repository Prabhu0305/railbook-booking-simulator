"""Interactive train booking strategy simulator dashboard."""
from pathlib import Path
import sys

import numpy as np
import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
import streamlit as st

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from strategy_simulator import STRATEGIES, STRATEGY_LABELS, compare_strategies
from train_trace_loader import load_booking_requests
DATA_PATH = ROOT / "data" / "irctc_peak_2hr_booking_traces_2lakh.csv"

st.set_page_config(page_title="RailSim | Booking Strategy Lab", page_icon="ðŸš†", layout="wide")

st.markdown("""
<style>
@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap');
html, body, [class*="css"] { font-family: 'DM Sans', sans-serif; }
.stApp { background: #f4f6fa; }
h1, h2, h3 { font-family: 'Space Grotesk', sans-serif; color: #12233f; }
.hero { background: linear-gradient(115deg,#102c52,#155c73); color:white; padding:26px 32px; border-radius:18px; margin: 4px 0 22px; }
.hero h1 { color:white; margin:0; font-size:32px; }
.hero p { color:#d6e6ed; margin:8px 0 0; font-size:15px; }
div[data-testid="stMetric"] { background:white; border:1px solid #e3e9f1; padding:14px 16px; border-radius:14px; box-shadow:0 2px 8px #173b5b0b; }
.section-label { color:#60738a; font-size:12px; letter-spacing:.12em; font-weight:700; text-transform:uppercase; margin:22px 0 8px; }
</style>
<div class="hero"><h1>ðŸš† RailSim Booking Strategy Lab</h1><p>Replay a train, travel class and booking window, then compare how allocation policies change outcomes.</p></div>
""", unsafe_allow_html=True)


@st.cache_data(show_spinner="Reading the booking trace dataset…")
def load_requests(path: str, modified: float = 0.0, uploaded_bytes: bytes | None = None) -> pd.DataFrame:
    return load_booking_requests(uploaded_bytes if uploaded_bytes is not None else path)


if not DATA_PATH.exists():
    st.error(f"Trace data not found: {DATA_PATH}")
    st.info("Put the supplied trace CSV at data/irctc_peak_2hr_booking_traces_2lakh.csv, or upload a compatible CSV in the sidebar.")
    st.stop()

try:
    data = load_requests(str(DATA_PATH), DATA_PATH.stat().st_mtime)
except Exception as exc:
    st.error(f"Could not load the trace dataset: {exc}")
    st.stop()

with st.sidebar:
    st.header("Simulation setup")
    uploaded = st.file_uploader("Use another trace CSV", type=["csv"], help="Compatible files require trace_id, timestamp_ist, train_no, train_name, travel_class, quota, passenger_count, seats_remaining_before and booking_outcome.")
    if uploaded:
        try:
            data = load_requests(str(DATA_PATH), uploaded_bytes=uploaded.getvalue())
            st.caption(f"Using uploaded trace: {uploaded.name}")
        except Exception as exc:
            st.error(f"Uploaded trace could not be read: {exc}")
            st.stop()
    else:
        st.caption("Using supplied trace dataset")
    train_options = data[["train_id", "train_name"]].drop_duplicates().sort_values("train_id")
    train_key = st.selectbox("Train", train_options["train_id"].tolist(), format_func=lambda n: f"{n} Â· {train_options.loc[train_options.train_id.eq(n), 'train_name'].iloc[0]}")
    train_data = data[data["train_id"].eq(train_key)]
    selected_date = st.selectbox("Trace date", sorted(train_data["date"].unique()))
    date_data = train_data[train_data["date"].eq(selected_date)]
    selected_hour = st.selectbox("Booking window start", sorted(date_data["hour"].unique()), format_func=lambda h: f"{int(h):02d}:00â€“{int(h)+1:02d}:00")
    hour_data = date_data[date_data["hour"].eq(selected_hour)]
    classes = sorted(hour_data["travel_class"].dropna().astype(str).unique())
    selected_class = st.selectbox("Travel class", classes)
    class_data = hour_data[hour_data["travel_class"].astype(str).eq(selected_class)]
    quotas = sorted(class_data["quota"].dropna().astype(str).unique())
    selected_quota = st.selectbox("Quota", ["All quotas", *quotas], index=0)
    requests = class_data.copy() if selected_quota == "All quotas" else class_data[class_data["quota"].astype(str).eq(selected_quota)].copy()
    requests["arrival_minute"] = (requests["departure"] - requests["departure"].min()).dt.total_seconds() / 60 if not requests.empty else 0
    if not requests.empty:
        capacity_hint = int(max(1, min(1000, requests["seats_remaining_before"].max() + requests["passenger_count"].max())))
    else:
        capacity_hint = 40
    capacity = st.number_input("Seats available for this simulation", min_value=1, max_value=10000, value=capacity_hint, step=1)
    payment_rate = st.slider("Payment success rate", 0, 100, 94, 1, format="%d%%") / 100
    service_seconds = st.number_input("Booking service time (seconds)", min_value=0.1, max_value=300.0, value=8.0, step=1.0)
    fare = st.number_input("Fare per passenger (â‚¹)", min_value=0.0, max_value=100000.0, value=250.0, step=50.0)
    seed = st.number_input("Random seed", min_value=0, max_value=999999, value=42, step=1)
    selected_strategies = st.multiselect("Strategies to compare", STRATEGIES, default=list(STRATEGIES), format_func=lambda s: STRATEGY_LABELS[s])
    run = st.button("â–¶ Run simulation", type="primary", use_container_width=True)

st.caption("Dataset: supplied IRCTC-style trace spans. The simulator collapses spans into booking requests; allocation, payment success and fares are scenario inputs. No personal passenger identifiers are present.")
if requests.empty:
    st.warning("No requests match this train, time, class and quota. Choose another filter combination.")
    st.stop()

if "simulation" not in st.session_state:
    st.session_state.simulation = None
scenario_key = (str(train_key), str(selected_date), int(selected_hour), str(selected_class), str(selected_quota), int(capacity), float(payment_rate), float(fare), float(service_seconds), int(seed), tuple(selected_strategies))
if run and selected_strategies:
    result_frames, summary = compare_strategies(requests, int(capacity), selected_strategies, int(seed), payment_rate, fare, service_seconds)
    st.session_state.simulation = (result_frames, summary, requests.copy(), int(capacity), selected_strategies.copy(), scenario_key)
elif run and not selected_strategies:
    st.warning("Choose at least one strategy.")

stored = st.session_state.simulation
if stored is not None and stored[5] != scenario_key:
    stored = None
    st.info("Simulation settings changed. Run the simulation again to refresh the comparison.")
if stored is None:
    st.markdown("### Selected trace window")
    c1, c2, c3 = st.columns(3)
    c1.metric("Booking requests", f"{len(requests):,}")
    c2.metric("Passenger demand", f"{int(requests.passenger_count.sum()):,}")
    c3.metric("Observed final confirmations", f"{requests.observed_status.eq('CONFIRMED_CNF').sum():,}")
    st.info("Adjust the simulation controls and click **Run simulation** to see allocation, payment, queue and fairness results for every selected strategy.")
    st.stop()

results, summary, simulated_requests, sim_capacity, sim_strategies, _ = stored
title = train_options.loc[train_options.train_id.eq(train_key), "train_name"].iloc[0]
st.markdown(f"### {train_key} Â· {title}  <span style='color:#687c94;font-size:16px'>| {selected_date} Â· {int(selected_hour):02d}:00 Â· {selected_class} Â· {selected_quota}</span>", unsafe_allow_html=True)
summary = summary.copy()
summary["policy"] = summary["strategy"].map(STRATEGY_LABELS)
best = summary.sort_values("confirmation_rate", ascending=False).iloc[0]
a,b,c,d,e = st.columns(5)
a.metric("Requests", f"{int(summary.requests.iloc[0]):,}")
b.metric("Passengers", f"{int(summary.passengers.iloc[0]):,}")
c.metric("Best confirmation rate", f"{best.confirmation_rate:.1f}%", best.policy)
d.metric("Seats filled", f"{best.confirmed_passengers:,} / {sim_capacity:,}")
e.metric("Best simulated revenue", f"â‚¹{best.revenue:,.0f}")

left, right = st.columns([1.2, 1])
with left:
    st.markdown("<div class='section-label'>Strategy outcome comparison</div>", unsafe_allow_html=True)
    fig = go.Figure()
    for col, label, color in [("confirmed_passengers", "Confirmed passengers", "#1b8a77"), ("waitlisted", "Waitlisted requests", "#ef9d39"), ("payment_failed", "Payment failures", "#d75c5c")]:
        fig.add_trace(go.Bar(name=label, x=summary.policy, y=summary[col], marker_color=color))
    fig.update_layout(barmode="group", height=360, margin=dict(l=10,r=10,t=20,b=10), legend=dict(orientation="h",y=1.12), plot_bgcolor="white", paper_bgcolor="white", yaxis_title="Count", xaxis_title="")
    st.plotly_chart(fig, use_container_width=True)
with right:
    st.markdown("<div class='section-label'>Seat occupancy</div>", unsafe_allow_html=True)
    fig = go.Figure(go.Bar(x=summary.policy, y=summary.utilization, marker_color=["#2d8291" if x < 100 else "#1b8a77" for x in summary.utilization], text=[f"{v:.1f}%" for v in summary.utilization], textposition="outside"))
    fig.update_layout(height=360, margin=dict(l=10,r=10,t=20,b=10), yaxis=dict(title="Capacity used (%)", range=[0, max(110, float(summary.utilization.max()) * 1.15)]), plot_bgcolor="white", paper_bgcolor="white", xaxis_title="")
    st.plotly_chart(fig, use_container_width=True)

st.markdown("<div class='section-label'>Policy metrics</div>", unsafe_allow_html=True)
metric_cols = ["policy", "requests", "passengers", "confirmed", "confirmed_passengers", "waitlisted", "payment_failed", "confirmation_rate", "avg_wait_minutes", "utilization", "revenue"]
display = summary[metric_cols].rename(columns={"policy":"Strategy", "requests":"Requests", "passengers":"Passenger demand", "confirmed":"Confirmed requests", "confirmed_passengers":"Passengers confirmed", "waitlisted":"Waitlist", "payment_failed":"Payment failed", "confirmation_rate":"Passenger confirmation %", "avg_wait_minutes":"Avg simulated wait (min)", "utilization":"Seat utilization %", "revenue":"Revenue (â‚¹)"})
st.dataframe(display, use_container_width=True, hide_index=True)

st.markdown("<div class='section-label'>Fairness and payment</div>", unsafe_allow_html=True)
fair, pay = st.columns(2)
with fair:
    fair_rows = []
    for policy, frame in results.items():
        by_quota = frame.groupby("quota", dropna=False).apply(lambda g: g.loc[g.sim_status.eq("confirmed"), "party_size"].sum() / max(1, g.party_size.sum()) * 100, include_groups=False)
        for quota, rate in by_quota.items():
            fair_rows.append({"Strategy": STRATEGY_LABELS[policy], "Quota": str(quota), "Passenger confirmation %": rate})
    fairness = pd.DataFrame(fair_rows)
    fig = px.bar(fairness, x="Strategy", y="Passenger confirmation %", color="Quota", barmode="group", height=320, color_discrete_sequence=["#287b8e", "#e3a445", "#7868a6"])
    fig.update_layout(margin=dict(l=5,r=5,t=15,b=5),plot_bgcolor="white",paper_bgcolor="white")
    st.plotly_chart(fig, use_container_width=True)
with pay:
    pay_rows = []
    for policy, frame in results.items():
        pay_rows.extend([{"Strategy": STRATEGY_LABELS[policy], "Outcome": "Successful", "Requests": int(frame.payment_status.eq("success").sum())}, {"Strategy": STRATEGY_LABELS[policy], "Outcome": "Failed", "Requests": int(frame.payment_status.eq("failed").sum())}])
    fig = px.bar(pd.DataFrame(pay_rows), x="Strategy", y="Requests", color="Outcome", barmode="group", height=320, color_discrete_map={"Successful":"#1b8a77","Failed":"#d75c5c"})
    fig.update_layout(margin=dict(l=5,r=5,t=15,b=5),plot_bgcolor="white",paper_bgcolor="white")
    st.plotly_chart(fig, use_container_width=True)

with st.expander("Inspect request-level simulation results"):
    chosen = st.selectbox("Show strategy", sim_strategies, format_func=lambda s: STRATEGY_LABELS[s], key="inspect_strategy")
    view = results[chosen].copy()
    cols = [c for c in ["request_id", "departure", "passenger_count", "quota", "observed_status", "payment_status", "sim_status", "sim_seat", "queue_position", "wait_minutes", "fare"] if c in view]
    st.dataframe(view[cols], use_container_width=True, hide_index=True)
    st.download_button("Download this strategy CSV", view.to_csv(index=False).encode("utf-8"), f"{train_key}_{selected_date}_{chosen}.csv", "text/csv")

with st.expander("Method and trace notes"):
    st.markdown("""
    - Each `trace_id` is treated as one booking request; its service spans are collapsed to the earliest timestamp and terminal non-stage outcome.
    - The input CSV contains trace telemetry, not an identified official passenger register. Treat its values as a supplied benchmark trace until its provenance is verified.
    - Seats available, payment success, fare and random seed are scenario controls. The four policies allocate the same requests and use a shared per-request payment draw.
    - Priority boarding uses quota rank (Premium Tatkal, Tatkal, then other quotas) as a configurable proxy because the trace has no passenger role or explicit priority field.
    - Queue position counts requests that could not be seated after the capacity is reached. Wait time is a simplified service-rate estimate, not an observed railway queue duration.
    """)



