"""
Trace Analyser for the Booking Simulator.

Performs comprehensive analysis of booking traces and strategy results:
  1. Booking request distribution (hourly, daily, weekly)
  2. Queue length and wait-time analysis
  3. Seat utilisation / occupancy metrics
  4. Payment outcome analysis
  5. Strategy comparison (confirmation rate, fairness, wait times)
  6. User behaviour analysis (repeat users, no-shows, cancellations)

Generates publication-quality plots and a summary report.
"""

import os
import warnings

import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
import matplotlib.ticker as mticker
import seaborn as sns
from scipy import stats

import config

warnings.filterwarnings("ignore", category=FutureWarning)
sns.set_theme(style="whitegrid", palette="muted", font_scale=1.1)
plt.rcParams["figure.dpi"] = 150
plt.rcParams["savefig.bbox"] = "tight"


class TraceAnalyser:
    """Comprehensive analyser for booking traces and strategy results."""

    def __init__(self, traces_df: pd.DataFrame,
                 strategy_results: dict[str, pd.DataFrame] | None = None):
        self.df = traces_df.copy()
        self.df["timestamp"] = pd.to_datetime(self.df["timestamp"])
        self.strategy_results = strategy_results
        self.plots_dir = config.PLOTS_OUTPUT_DIR
        self.analysis_dir = config.ANALYSIS_OUTPUT_DIR
        os.makedirs(self.plots_dir, exist_ok=True)
        os.makedirs(self.analysis_dir, exist_ok=True)
        self.report_lines: list[str] = []

    def _save_plot(self, fig, name: str):
        path = os.path.join(self.plots_dir, f"{name}.png")
        fig.savefig(path)
        plt.close(fig)
        print(f"  [Plot] {path}")
        return path

    def _add_report(self, title: str, content: str):
        self.report_lines.append(f"\n{'='*60}\n{title}\n{'='*60}")
        self.report_lines.append(content)

    # ----------------------------------------------------------------
    # 1. Booking Request Distribution
    # ----------------------------------------------------------------
    def analyse_request_distribution(self):
        """Analyse temporal distribution of booking requests."""
        print("\n📊 1. Booking Request Distribution")

        # Hourly distribution
        fig, axes = plt.subplots(1, 2, figsize=(14, 5))

        hourly = self.df.groupby("hour").size()
        axes[0].bar(hourly.index, hourly.values, color="steelblue", edgecolor="white")
        axes[0].set_xlabel("Hour of Day")
        axes[0].set_ylabel("Total Booking Requests")
        axes[0].set_title("Booking Requests by Hour of Day")
        axes[0].set_xticks(range(config.LIBRARY_OPEN_HOUR, config.LIBRARY_CLOSE_HOUR))

        # Daily distribution
        daily = self.df.groupby("date").size()
        axes[1].plot(range(len(daily)), daily.values, marker="o", markersize=3,
                     color="coral", linewidth=1.5)
        axes[1].set_xlabel("Simulation Day")
        axes[1].set_ylabel("Booking Requests")
        axes[1].set_title("Daily Booking Request Volume")
        # Mark exam period
        axes[1].axvspan(config.EXAM_PERIOD_START_DAY, config.EXAM_PERIOD_END_DAY,
                        alpha=0.15, color="red", label="Exam Period")
        axes[1].legend()

        fig.suptitle("Booking Request Distribution", fontsize=14, fontweight="bold")
        fig.tight_layout()
        self._save_plot(fig, "01_request_distribution")

        # Day-of-week distribution
        fig2, ax2 = plt.subplots(figsize=(8, 5))
        dow_order = ["Monday", "Tuesday", "Wednesday", "Thursday",
                     "Friday", "Saturday", "Sunday"]
        dow = self.df.groupby("day_of_week").size().reindex(dow_order)
        ax2.bar(dow.index, dow.values, color="mediumpurple", edgecolor="white")
        ax2.set_xlabel("Day of Week")
        ax2.set_ylabel("Total Booking Requests")
        ax2.set_title("Booking Requests by Day of Week")
        plt.xticks(rotation=45, ha="right")
        fig2.tight_layout()
        self._save_plot(fig2, "02_day_of_week_distribution")

        total = len(self.df)
        avg_daily = daily.mean()
        peak_hour = hourly.idxmax()
        self._add_report("1. REQUEST DISTRIBUTION", (
            f"Total requests:         {total}\n"
            f"Average daily requests: {avg_daily:.1f}\n"
            f"Peak hour:              {peak_hour}:00\n"
            f"Peak hour requests:     {hourly.max()}\n"
            f"Busiest day-of-week:    {dow.idxmax()} ({dow.max()} requests)\n"
        ))

    # ----------------------------------------------------------------
    # 2. Queue Length & Wait Time Analysis
    # ----------------------------------------------------------------
    def analyse_queue_and_wait_times(self):
        """Analyse queue lengths and user waiting times."""
        print("\n📊 2. Queue & Wait Time Analysis")

        queued = self.df[self.df["queue_position"] > 0]
        rejected = self.df[self.df["booking_status"].str.startswith("rejected")]

        fig, axes = plt.subplots(1, 2, figsize=(14, 5))

        # Queue position distribution
        if not queued.empty:
            axes[0].hist(queued["queue_position"], bins=30, color="teal",
                         edgecolor="white", alpha=0.8)
        axes[0].set_xlabel("Queue Position")
        axes[0].set_ylabel("Count")
        axes[0].set_title("Distribution of Queue Positions")

        # Wait time distribution
        waited = self.df[self.df["wait_time_minutes"] > 0]
        if not waited.empty:
            axes[1].hist(waited["wait_time_minutes"], bins=30, color="salmon",
                         edgecolor="white", alpha=0.8)
        axes[1].set_xlabel("Wait Time (minutes)")
        axes[1].set_ylabel("Count")
        axes[1].set_title("Distribution of Wait Times")

        fig.suptitle("Queue & Wait Time Analysis", fontsize=14, fontweight="bold")
        fig.tight_layout()
        self._save_plot(fig, "03_queue_wait_analysis")

        # Hourly queue length
        fig2, ax2 = plt.subplots(figsize=(10, 5))
        hourly_queue = self.df.groupby("hour")["queue_position"].mean()
        ax2.bar(hourly_queue.index, hourly_queue.values, color="darkorange",
                edgecolor="white")
        ax2.set_xlabel("Hour of Day")
        ax2.set_ylabel("Average Queue Position")
        ax2.set_title("Average Queue Length by Hour")
        ax2.set_xticks(range(config.LIBRARY_OPEN_HOUR, config.LIBRARY_CLOSE_HOUR))
        fig2.tight_layout()
        self._save_plot(fig2, "04_hourly_queue_length")

        avg_wait = waited["wait_time_minutes"].mean() if not waited.empty else 0
        max_wait = waited["wait_time_minutes"].max() if not waited.empty else 0
        self._add_report("2. QUEUE & WAIT TIME ANALYSIS", (
            f"Total queued requests:  {len(queued)}\n"
            f"Total rejected:         {len(rejected)}\n"
            f"Average wait time:      {avg_wait:.1f} min\n"
            f"Maximum wait time:      {max_wait:.1f} min\n"
            f"Avg queue position:     {queued['queue_position'].mean():.1f}\n"
            if not queued.empty else "No queued requests.\n"
        ))

    # ----------------------------------------------------------------
    # 3. Seat Utilisation / Occupancy
    # ----------------------------------------------------------------
    def analyse_seat_utilisation(self):
        """Analyse seat occupancy rates across time."""
        print("\n📊 3. Seat Utilisation Analysis")

        confirmed = self.df[self.df["booking_status"].str.startswith("confirmed")]

        # Hourly utilisation
        hours = range(config.LIBRARY_OPEN_HOUR, config.LIBRARY_CLOSE_HOUR)
        hourly_usage = []
        for h in hours:
            # Count unique seats booked in this hour across all days
            mask = (confirmed["slot_start_hour"] <= h) & (confirmed["slot_end_hour"] >= h)
            bookings_in_hour = confirmed[mask]
            avg_seats = bookings_in_hour.groupby("date").size().mean()
            utilisation = (avg_seats / config.TOTAL_SEATS) * 100 if not np.isnan(avg_seats) else 0
            hourly_usage.append(utilisation)

        fig, axes = plt.subplots(1, 2, figsize=(14, 5))

        axes[0].bar(list(hours), hourly_usage, color="forestgreen", edgecolor="white")
        axes[0].set_xlabel("Hour of Day")
        axes[0].set_ylabel("Avg Seat Utilisation (%)")
        axes[0].set_title("Average Seat Utilisation by Hour")
        axes[0].set_xticks(list(hours))
        axes[0].axhline(y=100, color="red", linestyle="--", alpha=0.5, label="Full capacity")
        axes[0].legend()

        # Daily occupancy
        daily_confirmed = confirmed.groupby("date").size()
        daily_util = (daily_confirmed / config.TOTAL_SEATS) * 100
        axes[1].plot(range(len(daily_util)), daily_util.values, marker="o",
                     markersize=3, color="darkgreen", linewidth=1.5)
        axes[1].set_xlabel("Simulation Day")
        axes[1].set_ylabel("Daily Bookings / Total Seats (%)")
        axes[1].set_title("Daily Occupancy Trend")
        axes[1].axvspan(config.EXAM_PERIOD_START_DAY, config.EXAM_PERIOD_END_DAY,
                        alpha=0.15, color="red", label="Exam Period")
        axes[1].legend()

        fig.suptitle("Seat Utilisation Analysis", fontsize=14, fontweight="bold")
        fig.tight_layout()
        self._save_plot(fig, "05_seat_utilisation")

        avg_util = np.mean(hourly_usage)
        peak_util_hour = list(hours)[np.argmax(hourly_usage)]
        self._add_report("3. SEAT UTILISATION", (
            f"Average hourly utilisation: {avg_util:.1f}%\n"
            f"Peak utilisation hour:      {peak_util_hour}:00 ({max(hourly_usage):.1f}%)\n"
            f"Total confirmed bookings:   {len(confirmed)}\n"
        ))

    # ----------------------------------------------------------------
    # 4. Payment Outcome Analysis
    # ----------------------------------------------------------------
    def analyse_payments(self):
        """Analyse payment processing outcomes."""
        print("\n📊 4. Payment Outcome Analysis")

        payment_attempted = self.df[self.df["payment_status"].isin(["success", "failed"])]

        if payment_attempted.empty:
            print("  No payment data available.")
            return

        fig, axes = plt.subplots(1, 3, figsize=(16, 5))

        # Payment status pie chart
        status_counts = payment_attempted["payment_status"].value_counts()
        colors = ["#4CAF50", "#f44336"]
        axes[0].pie(status_counts.values, labels=status_counts.index,
                    autopct="%1.1f%%", colors=colors, startangle=90)
        axes[0].set_title("Payment Success vs Failure")

        # Payment latency distribution
        axes[1].hist(payment_attempted["payment_latency_ms"], bins=40,
                     color="steelblue", edgecolor="white", alpha=0.8)
        axes[1].set_xlabel("Latency (ms)")
        axes[1].set_ylabel("Count")
        axes[1].set_title("Payment Processing Latency")

        # Payment retries
        retry_counts = payment_attempted["payment_retries"].value_counts().sort_index()
        axes[2].bar(retry_counts.index, retry_counts.values, color="goldenrod",
                    edgecolor="white")
        axes[2].set_xlabel("Number of Retries")
        axes[2].set_ylabel("Count")
        axes[2].set_title("Payment Retry Distribution")
        axes[2].xaxis.set_major_locator(mticker.MaxNLocator(integer=True))

        fig.suptitle("Payment Analysis", fontsize=14, fontweight="bold")
        fig.tight_layout()
        self._save_plot(fig, "06_payment_analysis")

        success_rate = (status_counts.get("success", 0) / len(payment_attempted)) * 100
        avg_latency = payment_attempted["payment_latency_ms"].mean()
        total_revenue = payment_attempted[
            payment_attempted["payment_status"] == "success"
        ]["payment_amount"].sum()

        self._add_report("4. PAYMENT ANALYSIS", (
            f"Total payment attempts:    {len(payment_attempted)}\n"
            f"Success rate:              {success_rate:.1f}%\n"
            f"Average latency:           {avg_latency:.0f} ms\n"
            f"Total revenue collected:   ₹{total_revenue:.2f}\n"
            f"Average retries:           {payment_attempted['payment_retries'].mean():.2f}\n"
        ))

    # ----------------------------------------------------------------
    # 5. Strategy Comparison
    # ----------------------------------------------------------------
    def analyse_strategies(self):
        """Compare booking strategies on key metrics."""
        print("\n📊 5. Strategy Comparison")

        if self.strategy_results is None:
            print("  No strategy results available. Run strategy_simulator.py first.")
            return

        combined = pd.concat(self.strategy_results.values(), ignore_index=True)

        # Confirmation rates
        fig, axes = plt.subplots(2, 2, figsize=(14, 10))

        # 5a. Confirmation rate by strategy
        confirm_rates = combined.groupby("strategy").apply(
            lambda g: (g["sim_status"].str.startswith("confirmed")).mean() * 100
        ).sort_values(ascending=False)

        axes[0, 0].barh(confirm_rates.index, confirm_rates.values,
                        color=["steelblue", "coral", "mediumpurple", "teal"])
        axes[0, 0].set_xlabel("Confirmation Rate (%)")
        axes[0, 0].set_title("Booking Confirmation Rate by Strategy")
        for i, v in enumerate(confirm_rates.values):
            axes[0, 0].text(v + 0.3, i, f"{v:.1f}%", va="center")

        # 5b. Average wait time by strategy
        avg_waits = combined.groupby("strategy")["sim_wait_time"].mean()
        axes[0, 1].barh(avg_waits.index, avg_waits.values,
                        color=["steelblue", "coral", "mediumpurple", "teal"])
        axes[0, 1].set_xlabel("Average Wait Time (min)")
        axes[0, 1].set_title("Average Wait Time by Strategy")

        # 5c. Fairness — confirmation rate by user role per strategy
        role_confirm = combined.groupby(["strategy", "user_role"]).apply(
            lambda g: (g["sim_status"].str.startswith("confirmed")).mean() * 100
        ).unstack(fill_value=0)

        role_confirm.plot(kind="bar", ax=axes[1, 0], edgecolor="white")
        axes[1, 0].set_xlabel("Strategy")
        axes[1, 0].set_ylabel("Confirmation Rate (%)")
        axes[1, 0].set_title("Fairness: Confirmation Rate by Role")
        axes[1, 0].legend(title="Role")
        axes[1, 0].tick_params(axis="x", rotation=0)

        # 5d. Hourly confirmation rate by strategy
        for strategy in config.STRATEGIES:
            s_df = combined[combined["strategy"] == strategy]
            hourly_rate = s_df.groupby("hour").apply(
                lambda g: (g["sim_status"].str.startswith("confirmed")).mean() * 100
            )
            axes[1, 1].plot(hourly_rate.index, hourly_rate.values,
                            marker="o", markersize=4, label=strategy.upper())
        axes[1, 1].set_xlabel("Hour of Day")
        axes[1, 1].set_ylabel("Confirmation Rate (%)")
        axes[1, 1].set_title("Hourly Confirmation Rate by Strategy")
        axes[1, 1].legend()
        axes[1, 1].set_xticks(range(config.LIBRARY_OPEN_HOUR, config.LIBRARY_CLOSE_HOUR))

        fig.suptitle("Strategy Comparison", fontsize=14, fontweight="bold")
        fig.tight_layout()
        self._save_plot(fig, "07_strategy_comparison")

        report = "Strategy Comparison:\n"
        for strat in config.STRATEGIES:
            s_df = combined[combined["strategy"] == strat]
            conf_rate = s_df["sim_status"].str.startswith("confirmed").mean() * 100
            avg_wt = s_df["sim_wait_time"].mean()
            report += f"  {strat.upper():.<20} Confirm: {conf_rate:.1f}% | Avg Wait: {avg_wt:.1f} min\n"

        self._add_report("5. STRATEGY COMPARISON", report)

    # ----------------------------------------------------------------
    # 6. User Behaviour Analysis
    # ----------------------------------------------------------------
    def analyse_user_behaviour(self):
        """Analyse user booking patterns, cancellations, and no-shows."""
        print("\n📊 6. User Behaviour Analysis")

        fig, axes = plt.subplots(1, 3, figsize=(16, 5))

        # Bookings per user (top 30)
        user_counts = self.df["user_id"].value_counts().head(30)
        axes[0].barh(user_counts.index[::-1], user_counts.values[::-1],
                     color="steelblue", edgecolor="white")
        axes[0].set_xlabel("Number of Booking Requests")
        axes[0].set_title("Top 30 Users by Booking Count")
        axes[0].tick_params(axis="y", labelsize=7)

        # Post-event distribution
        post_events = self.df["post_event"].value_counts()
        colors_pe = {"none": "#4CAF50", "cancelled": "#FF9800", "no_show": "#f44336"}
        pe_colors = [colors_pe.get(e, "grey") for e in post_events.index]
        axes[1].pie(post_events.values, labels=post_events.index,
                    autopct="%1.1f%%", colors=pe_colors, startangle=90)
        axes[1].set_title("Post-Booking Events")

        # Role distribution of requests
        role_counts = self.df["user_role"].value_counts()
        axes[2].bar(role_counts.index, role_counts.values,
                    color=["steelblue", "coral", "mediumpurple"])
        axes[2].set_xlabel("User Role")
        axes[2].set_ylabel("Booking Requests")
        axes[2].set_title("Requests by User Role")

        fig.suptitle("User Behaviour Analysis", fontsize=14, fontweight="bold")
        fig.tight_layout()
        self._save_plot(fig, "08_user_behaviour")

        unique_users = self.df["user_id"].nunique()
        cancellations = (self.df["post_event"] == "cancelled").sum()
        no_shows = (self.df["post_event"] == "no_show").sum()
        avg_bookings = len(self.df) / unique_users

        self._add_report("6. USER BEHAVIOUR", (
            f"Unique users:              {unique_users}\n"
            f"Average bookings/user:     {avg_bookings:.1f}\n"
            f"Cancellations:             {cancellations} ({cancellations/len(self.df)*100:.1f}%)\n"
            f"No-shows:                  {no_shows} ({no_shows/len(self.df)*100:.1f}%)\n"
        ))

    # ----------------------------------------------------------------
    # 7. Exam Period Impact
    # ----------------------------------------------------------------
    def analyse_exam_period_impact(self):
        """Compare metrics during exam vs normal periods."""
        print("\n📊 7. Exam Period Impact Analysis")

        exam = self.df[self.df["is_exam_period"] == True]
        normal = self.df[self.df["is_exam_period"] == False]

        fig, axes = plt.subplots(1, 2, figsize=(12, 5))

        # Request volume comparison
        labels = ["Normal Period", "Exam Period"]
        exam_days = config.EXAM_PERIOD_END_DAY - config.EXAM_PERIOD_START_DAY + 1
        normal_days = config.SIMULATION_DAYS - exam_days
        avg_requests = [len(normal) / max(normal_days, 1), len(exam) / max(exam_days, 1)]
        bars = axes[0].bar(labels, avg_requests, color=["steelblue", "crimson"],
                           edgecolor="white")
        axes[0].set_ylabel("Avg Daily Requests")
        axes[0].set_title("Average Daily Requests: Normal vs Exam")
        for bar, val in zip(bars, avg_requests):
            axes[0].text(bar.get_x() + bar.get_width()/2, bar.get_height() + 1,
                         f"{val:.0f}", ha="center")

        # Rejection rate comparison
        normal_rej = normal["booking_status"].str.startswith("rejected").mean() * 100
        exam_rej = exam["booking_status"].str.startswith("rejected").mean() * 100 if not exam.empty else 0
        bars2 = axes[1].bar(labels, [normal_rej, exam_rej],
                            color=["steelblue", "crimson"], edgecolor="white")
        axes[1].set_ylabel("Rejection Rate (%)")
        axes[1].set_title("Rejection Rate: Normal vs Exam")
        for bar, val in zip(bars2, [normal_rej, exam_rej]):
            axes[1].text(bar.get_x() + bar.get_width()/2, bar.get_height() + 0.3,
                         f"{val:.1f}%", ha="center")

        fig.suptitle("Exam Period Impact", fontsize=14, fontweight="bold")
        fig.tight_layout()
        self._save_plot(fig, "09_exam_period_impact")

        self._add_report("7. EXAM PERIOD IMPACT", (
            f"Normal period avg daily requests:  {avg_requests[0]:.0f}\n"
            f"Exam period avg daily requests:    {avg_requests[1]:.0f}\n"
            f"Normal period rejection rate:       {normal_rej:.1f}%\n"
            f"Exam period rejection rate:         {exam_rej:.1f}%\n"
            f"Demand increase during exams:       {((avg_requests[1]/max(avg_requests[0],1))-1)*100:.1f}%\n"
        ))

    # ----------------------------------------------------------------
    # 8. Heatmap — Demand by Hour × Day-of-Week
    # ----------------------------------------------------------------
    def plot_demand_heatmap(self):
        """Generate a heatmap of demand by hour and day-of-week."""
        print("\n📊 8. Demand Heatmap")

        dow_order = ["Monday", "Tuesday", "Wednesday", "Thursday",
                     "Friday", "Saturday", "Sunday"]
        pivot = self.df.groupby(["day_of_week", "hour"]).size().unstack(fill_value=0)
        pivot = pivot.reindex(dow_order)

        fig, ax = plt.subplots(figsize=(12, 5))
        sns.heatmap(pivot, cmap="YlOrRd", annot=True, fmt="d", linewidths=0.5,
                    ax=ax, cbar_kws={"label": "Total Requests"})
        ax.set_xlabel("Hour of Day")
        ax.set_ylabel("Day of Week")
        ax.set_title("Booking Demand Heatmap (Hour × Day of Week)")
        fig.tight_layout()
        self._save_plot(fig, "10_demand_heatmap")

    # ----------------------------------------------------------------
    # Generate Full Report
    # ----------------------------------------------------------------
    def generate_report(self) -> str:
        """Run all analyses and return the full text report."""
        self.analyse_request_distribution()
        self.analyse_queue_and_wait_times()
        self.analyse_seat_utilisation()
        self.analyse_payments()
        self.analyse_strategies()
        self.analyse_user_behaviour()
        self.analyse_exam_period_impact()
        self.plot_demand_heatmap()

        report = "\n".join(self.report_lines)
        report_path = os.path.join(self.analysis_dir, "analysis_report.txt")
        with open(report_path, "w") as f:
            f.write(report)
        print(f"\n[✓] Full analysis report saved to {report_path}")

        return report


# ============================================================
# Entry point
# ============================================================
if __name__ == "__main__":
    trace_path = os.path.join(config.TRACES_OUTPUT_DIR, "booking_traces.csv")
    if not os.path.exists(trace_path):
        print("ERROR: Run trace_generator.py first.")
        raise SystemExit(1)

    df = pd.read_csv(trace_path)
    print(f"Loaded {len(df)} booking traces.\n")

    # Load strategy results if available
    strategy_results = {}
    for strategy in config.STRATEGIES:
        path = os.path.join(config.TRACES_OUTPUT_DIR, f"strategy_{strategy}.csv")
        if os.path.exists(path):
            strategy_results[strategy] = pd.read_csv(path)

    if not strategy_results:
        print("No strategy results found. Run strategy_simulator.py first for full analysis.")
        strategy_results = None

    analyser = TraceAnalyser(df, strategy_results)
    report = analyser.generate_report()
    print("\n" + report)

