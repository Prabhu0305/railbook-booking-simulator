"""Interactive hotel room booking simulator using public PMS booking records."""
from pathlib import Path
import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
import streamlit as st
from hotel_simulator import LABELS, STRATEGIES, compare_hotel_strategies, load_hotel_bookings

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data" / "hotel_bookings.csv"
st.set_page_config(page_title="Hotel Booking Strategy Lab", page_icon="🏨", layout="wide")
st.markdown("""
<style>
@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap');
html, body, [class*="css"] { font-family:'DM Sans',sans-serif; }
.stApp { background:#f4f6fa; } h1,h2,h3 { font-family:'Space Grotesk',sans-serif; color:#152943; }
.hero { background:linear-gradient(115deg,#17364c,#24785e); color:white; padding:25px 30px; border-radius:18px; margin:4px 0 20px; }
.hero h1 { color:white; margin:0; font-size:31px; } .hero p { color:#d8ebe4; margin:8px 0 0; }
div[data-testid="stMetric"] { background:white; border:1px solid #e3e9f1; padding:13px 15px; border-radius:14px; }
.section-label { color:#60738a; font-size:12px; letter-spacing:.12em; font-weight:700; text-transform:uppercase; margin:20px 0 8px; }
</style>
<div class="hero"><h1>Hotel Booking Strategy Lab</h1><p>Replay real hotel reservation demand and compare room allocation policies against recorded cancellations and no-shows.</p></div>
""", unsafe_allow_html=True)

@st.cache_data(show_spinner="Loading the 119,390 reservation records…")
def load_data(path: str, modified: float) -> pd.DataFrame:
    return load_hotel_bookings(path)

if not DATA.exists():
    st.error(f"Dataset is missing: {DATA}")
    st.stop()
try:
    df = load_data(str(DATA), DATA.stat().st_mtime)
except Exception as exc:
    st.error(f"Could not load dataset: {exc}")
    st.stop()

with st.sidebar:
    st.header("Historical booking window")
    hotel = st.selectbox("Hotel", sorted(df.hotel.dropna().unique()))
    hotel_data = df[df.hotel.eq(hotel)]
    years = sorted(hotel_data.arrival_date.dt.year.unique())
    year = st.selectbox("Arrival year", years)
    year_data = hotel_data[hotel_data.arrival_date.dt.year.eq(year)]
    months = sorted(year_data.arrival_date.dt.month.unique())
    month = st.selectbox("Arrival month", months, format_func=lambda m: pd.Timestamp(2000, int(m), 1).strftime("%B"))
    month_data = year_data[year_data.arrival_date.dt.month.eq(month)]
    dates = sorted(month_data.arrival_date.dt.date.unique())
    arrival_day = st.selectbox("Arrival date", dates, format_func=lambda d: pd.Timestamp(d).strftime("%a, %d %b %Y"))
    date_data = month_data[month_data.arrival_date.dt.date.eq(arrival_day)]
    room_types = sorted(date_data.reserved_room_type.dropna().astype(str).unique())
    room_type = st.selectbox("Reserved room type", room_types)
    requests = date_data[date_data.reserved_room_type.astype(str).eq(room_type)].copy()
    capacity_default = max(1, min(1000, int(round(len(requests) * 0.70))))
    capacity = st.number_input("Available rooms", min_value=1, max_value=10000, value=capacity_default, step=1)
    payment_rate = st.slider("Modeled payment success", 50, 100, 98, format="%d%%") / 100
    overbooking_pct = st.slider("Overbooking allowance", 0, 30, 0, format="%d%%")
    queue_rate = st.number_input("Estimated waitlist service (days/request)", min_value=0.0, max_value=30.0, value=0.25, step=0.25)
    seed = st.number_input("Random seed", min_value=0, max_value=999999, value=42, step=1)
    strategies = st.multiselect("Strategies", STRATEGIES, default=list(STRATEGIES), format_func=lambda s: LABELS[s])
    run = st.button("Run comparison", type="primary", use_container_width=True)

st.caption("Public historical PMS data: two hotels in Portugal, 2015–2017. Each row is one reservation. A room request is modeled as one room because the source does not expose rooms-per-booking.")
if requests.empty:
    st.warning("No bookings match this date and room type. Select another window.")
    st.stop()

scenario = (hotel, int(year), int(month), str(arrival_day), room_type, int(capacity), float(payment_rate), int(overbooking_pct), float(queue_rate), int(seed), tuple(strategies))
if "hotel_simulation" not in st.session_state:
    st.session_state.hotel_simulation = None
if run and strategies:
    result, summary = compare_hotel_strategies(requests, int(capacity), strategies, int(seed), payment_rate, overbooking_pct, queue_rate)
    st.session_state.hotel_simulation = (result, summary, scenario)
elif run:
    st.warning("Choose at least one strategy.")
stored = st.session_state.hotel_simulation
if stored is None or stored[2] != scenario:
    if stored is not None and stored[2] != scenario:
        st.info("Settings changed. Run the comparison again to refresh the results.")
    left, mid, right = st.columns(3)
    left.metric("Reservations in this window", f"{len(requests):,}")
    mid.metric("Observed cancellation rate", f"{requests.observed_cancelled.mean() * 100:.1f}%")
    right.metric("Recorded waiting-list days", f"{requests.days_in_waiting_list.mean():.2f} avg")
    st.info("Set inventory and scenario assumptions, then click **Run comparison** to see how each strategy performs.")
    st.stop()

results, summary, _ = stored
arrival_label = pd.Timestamp(arrival_day).strftime("%A, %d %B %Y")
st.markdown(f"### {hotel} · room type {room_type} <span style='color:#687c94;font-size:16px'>| {arrival_label}</span>", unsafe_allow_html=True)
best = summary.sort_values("confirmed", ascending=False).iloc[0]
a, b, c, d, e = st.columns(5)
a.metric("Reservations", f"{len(requests):,}")
b.metric("Capacity", f"{capacity:,} rooms")
c.metric("Best confirmations", f"{best.confirmed:,}", LABELS[best.strategy])
d.metric("Observed cancellations", f"{requests.observed_cancelled.mean() * 100:.1f}%")
e.metric("Estimated realized revenue", f"{best.revenue:,.0f} ADR units")

left, right = st.columns([1.2, 1])
with left:
    st.markdown("<div class='section-label'>Reservation outcomes by strategy</div>", unsafe_allow_html=True)
    columns = ["confirmed", "cancelled", "no_show", "walked", "waitlisted", "payment_failed"]
    labels = {"confirmed":"Room used", "cancelled":"Observed cancellation", "no_show":"Observed no-show", "walked":"Walked due to overbooking", "waitlisted":"Waitlist", "payment_failed":"Modeled payment failure"}
    colors = {"confirmed":"#21866e", "cancelled":"#e3a340", "no_show":"#d65c5c", "walked":"#9b4d5c", "waitlisted":"#6688b4", "payment_failed":"#8170ad"}
    fig = go.Figure()
    for col in columns:
        fig.add_trace(go.Bar(name=labels[col], x=[LABELS[x] for x in summary.strategy], y=summary[col], marker_color=colors[col]))
    fig.update_layout(barmode="stack", height=370, margin=dict(l=5,r=5,t=18,b=5), legend=dict(orientation="h",y=1.18), plot_bgcolor="white", paper_bgcolor="white", yaxis_title="Reservations", xaxis_title="")
    st.plotly_chart(fig, use_container_width=True)
with right:
    st.markdown("<div class='section-label'>Room inventory utilization</div>", unsafe_allow_html=True)
    fig = go.Figure(go.Bar(x=[LABELS[x] for x in summary.strategy], y=summary.utilization, text=[f"{x:.1f}%" for x in summary.utilization], textposition="outside", marker_color="#27826f"))
    fig.update_layout(height=370, margin=dict(l=5,r=5,t=18,b=5), yaxis=dict(title="Capacity used (%)", range=[0,max(110,float(summary.utilization.max())*1.15)]), plot_bgcolor="white", paper_bgcolor="white", xaxis_title="")
    st.plotly_chart(fig, use_container_width=True)

st.markdown("<div class='section-label'>Strategy metrics</div>", unsafe_allow_html=True)
table = summary.copy()
table["strategy"] = table.strategy.map(LABELS)
table = table.rename(columns={"strategy":"Strategy", "requests":"Requests", "confirmed":"Rooms occupied", "cancelled":"Observed cancellations", "no_show":"Observed no-shows", "walked":"Walked due to overbooking", "waitlisted":"Waitlisted", "payment_failed":"Modeled payment failures", "confirmation_rate":"Confirmation rate %", "avg_observed_wait_days":"Actual avg waitlist days", "avg_sim_wait_days":"Estimated waitlist days", "revenue":"Estimated revenue (ADR units)", "utilization":"Inventory utilization %"})
st.dataframe(table, use_container_width=True, hide_index=True)

st.markdown("<div class='section-label'>Fairness by customer type</div>", unsafe_allow_html=True)
fairness_rows = []
for name, frame in results.items():
    grouped = frame.groupby("customer_type", dropna=False).sim_status.apply(lambda s: s.isin(["confirmed", "promoted"]).mean() * 100)
    for group_name, rate in grouped.items():
        fairness_rows.append({"Strategy": LABELS[name], "Customer type": str(group_name), "Confirmation rate %": rate})
fairness = pd.DataFrame(fairness_rows)
fig = px.bar(fairness, x="Strategy", y="Confirmation rate %", color="Customer type", barmode="group", height=330, color_discrete_sequence=["#27826f", "#e3a340", "#6688b4", "#8170ad"])
fig.update_layout(margin=dict(l=5,r=5,t=15,b=5), plot_bgcolor="white", paper_bgcolor="white")
st.plotly_chart(fig, use_container_width=True)

with st.expander("Inspect and download reservation outcomes"):
    chosen = st.selectbox("Strategy", strategies, format_func=lambda s: LABELS[s])
    frame = results[chosen]
    detail_cols = ["request_id", "booking_date_est", "arrival_date", "lead_time", "customer_type", "distribution_channel", "reserved_room_type", "deposit_type", "reservation_status", "sim_status", "queue_position", "observed_wait_days", "sim_wait_days", "adr", "stay_nights", "sim_revenue"]
    st.dataframe(frame[detail_cols], use_container_width=True, hide_index=True)
    st.download_button("Download selected strategy CSV", frame.to_csv(index=False).encode("utf-8"), f"hotel_{year}_{month:02d}_{arrival_day}_{chosen}.csv", "text/csv")
    st.download_button("Download comparison summary", summary.to_csv(index=False).encode("utf-8"), f"hotel_{year}_{month:02d}_{arrival_day}_summary.csv", "text/csv")

with st.expander("Data and simulation assumptions"):
    st.markdown("""
    - Observed fields include reservation lead time, room type, deposit category, cancellations, no-shows, nightly rate and historical waiting-list days.
    - The source has no exact booking timestamp. Booking order is estimated from arrival date minus recorded lead time; ties use stable row order.
    - Customer-type priority and reservation-channel round robin are policy scenarios. The source does not identify individual guests.
    - Payment success is not reported as transaction outcomes. The slider injects a modeled failure rate, held constant across strategies with shared random draws. Deposit type is not treated as proof of payment success.
    - Capacity, overbooking percentage and queue service rate are editable scenario assumptions. Historical cancellation and no-show outcomes determine room use; released rooms are offered to the simulated waitlist.
    - Revenue is estimated from recorded ADR × booked nights for simulated room-using reservations; the source does not define currency here, and ADR is not an audited profit field.
    """)
