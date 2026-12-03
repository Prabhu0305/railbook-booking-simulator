"""
Configuration parameters retained for the legacy trace analysis reports.
The interactive train simulator takes train, time, capacity and payment settings
from the dashboard; allocation logic lives in strategy_simulator.py.
"""

# ============================================================
# Legacy report defaults (the current dashboard uses train trace values)
# ============================================================
TOTAL_SEATS = 40                  # Fallback capacity for legacy reports
LIBRARY_OPEN_HOUR = 8             # Legacy chart-axis lower bound
LIBRARY_CLOSE_HOUR = 22           # Legacy chart-axis upper bound
SLOT_DURATION_MINUTES = 60        # Legacy report slot size

# ============================================================
# Simulation Duration
# ============================================================
SIMULATION_DAYS = 30              # Simulate 30 days of booking activity
RANDOM_SEED = 42                  # For reproducibility

# ============================================================
# User / Student Pool
# ============================================================
TOTAL_USERS = 500                 # Total registered students
REPEAT_USER_PROBABILITY = 0.6    # 60% of bookings come from repeat users

# ============================================================
# Arrival Rate Parameters (Poisson-based)
# ============================================================
# Average booking requests per hour (lambda) by hour-of-day
# Legacy hourly arrival assumptions; the train dashboard replays supplied timestamps
HOURLY_ARRIVAL_RATES = {
    8:  8,    # Early morning — light
    9:  15,   # Morning pickup
    10: 25,   # Mid-morning peak
    11: 30,   # Late morning peak
    12: 18,   # Lunch dip
    13: 15,   # Early afternoon
    14: 22,   # Afternoon study
    15: 28,   # Mid-afternoon peak
    16: 32,   # Pre-evening peak (highest)
    17: 35,   # Evening rush (exam season peak)
    18: 30,   # Evening study
    19: 25,   # Late evening
    20: 18,   # Winding down
    21: 10,   # Last hour — sparse
}

# ============================================================
# Booking Behaviour Parameters
# ============================================================
# How many slots a user typically books (1-3 hours)
SESSION_LENGTH_WEIGHTS = {1: 0.30, 2: 0.45, 3: 0.25}

# Probability that a user cancels a confirmed booking
CANCELLATION_PROBABILITY = 0.08

# Probability that a user doesn't show up (no-show)
NO_SHOW_PROBABILITY = 0.05

# ============================================================
# Payment Simulation Parameters
# ============================================================
PAYMENT_ENABLED = True
PAYMENT_AMOUNT_PER_SLOT = 10.0    # ₹10 per slot
PAYMENT_SUCCESS_RATE = 0.92       # 92% of payments succeed
PAYMENT_TIMEOUT_SECONDS = 30      # Max time for payment processing
PAYMENT_RETRY_LIMIT = 2           # Number of retries on failure

# ============================================================
# Queue Parameters
# ============================================================
MAX_QUEUE_LENGTH = 50             # Maximum waiting queue size
QUEUE_TIMEOUT_MINUTES = 15        # User leaves queue after 15 minutes
QUEUE_PRIORITY_ENABLED = True     # Enable priority queueing

# Priority weights (higher = served first)
PRIORITY_LEVELS = {
    "faculty": 3,
    "research_scholar": 2,
    "student": 1,
}

# ============================================================
# Booking Strategies to Compare
# ============================================================
STRATEGIES = [
    "fcfs",           # First-Come, First-Served
    "priority",       # Priority-based (faculty > scholar > student)
    "round_robin",    # Round-robin seat allocation
    "lottery",        # Random lottery when demand > supply
]

# ============================================================
# Day-of-Week Demand Multipliers
# ============================================================
# Monday=0, Sunday=6. Exam weeks are modeled separately.
DAY_OF_WEEK_MULTIPLIERS = {
    0: 1.0,   # Monday
    1: 1.05,  # Tuesday
    2: 1.1,   # Wednesday
    3: 1.0,   # Thursday
    4: 0.9,   # Friday
    5: 0.7,   # Saturday
    6: 0.5,   # Sunday
}

# Exam period: days 20-27 get a demand surge
EXAM_PERIOD_START_DAY = 20
EXAM_PERIOD_END_DAY = 27
EXAM_DEMAND_MULTIPLIER = 1.8

# ============================================================
# Output Paths
# ============================================================
TRACES_OUTPUT_DIR = "traces"
ANALYSIS_OUTPUT_DIR = "analysis"
PLOTS_OUTPUT_DIR = "analysis/plots"
