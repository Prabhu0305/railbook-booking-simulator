"""Convert supplied multi-span train telemetry into one row per booking request."""
from pathlib import Path
from io import BytesIO
import numpy as np
import pandas as pd

DEFAULT_TRACE_PATH = Path(__file__).resolve().parent / "data" / "irctc_peak_2hr_booking_traces_2lakh.csv"
REQUIRED_COLUMNS = {
    "trace_id", "timestamp_ist", "train_no", "train_name", "travel_class", "quota",
    "passenger_count", "seats_remaining_before", "booking_outcome",
}


def load_booking_requests(path=DEFAULT_TRACE_PATH) -> pd.DataFrame:
    """Collapse service spans by trace ID while retaining arrival and terminal outcome."""
    raw = pd.read_csv(BytesIO(path)) if isinstance(path, bytes) else pd.read_csv(path)
    missing = REQUIRED_COLUMNS - set(raw.columns)
    if missing:
        raise ValueError("Trace dataset is missing columns: " + ", ".join(sorted(missing)))
    raw["timestamp"] = pd.to_datetime(raw["timestamp_ist"], errors="coerce", format="mixed")
    raw = raw.dropna(subset=["timestamp"]).sort_values(["trace_id", "timestamp"])
    raw["passenger_count"] = pd.to_numeric(raw["passenger_count"], errors="coerce").fillna(1).clip(lower=1).astype(int)
    raw["seats_remaining_before"] = pd.to_numeric(raw["seats_remaining_before"], errors="coerce").fillna(0).clip(lower=0)
    first = raw.drop_duplicates("trace_id", keep="first").set_index("trace_id")
    terminal = raw[~raw["booking_outcome"].eq("STAGE_OK")].drop_duplicates("trace_id", keep="last").set_index("trace_id")
    requests = first.copy()
    requests["booking_outcome"] = terminal["booking_outcome"].reindex(requests.index).combine_first(requests["booking_outcome"])
    requests = requests.reset_index().rename(columns={
        "trace_id": "request_id", "train_no": "train_id", "timestamp": "departure",
    })
    requests["user_id"] = requests["request_id"]
    requests["arrival_minute"] = (requests["departure"] - requests["departure"].min()).dt.total_seconds() / 60
    quota = requests["quota"].astype(str).str.upper()
    requests["priority"] = np.select([quota.str.contains("PREMIUM"), quota.str.contains("TQ|TATKAL")], [3, 2], default=1)
    requests["observed_status"] = requests["booking_outcome"].astype(str)
    requests["date"] = requests["departure"].dt.strftime("%Y-%m-%d")
    requests["hour"] = requests["departure"].dt.hour
    return requests
