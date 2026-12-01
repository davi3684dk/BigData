"""
Split the full CSVs into a historical and a streaming portion.

Input:  ./full/{orders,weather,holidays}/
Holidays are not split between historical and streaming, but are included for ease of use.
"""

import glob
import os
import shutil
import sys

import pandas as pd

HISTORICAL_FRAC = 0.25
ORDER_DATE_FORMAT = "%d/%m/%Y %H:%M"
WEATHER_DATE_FORMAT = "%Y%m%d"
WEATHER_FILE = "./full/weather/london_weather.csv"

order_files = sorted(glob.glob("./full/orders/restaurant-*-orders.csv"))
if not order_files:
    sys.exit("No ./full/orders/restaurant-*-orders.csv files found")


holiday_files = sorted(glob.glob("./full/holidays/*.csv"))
if not holiday_files:
    sys.exit("No ./full/holidays/*.csv files found")


if not os.path.isfile(WEATHER_FILE):
    sys.exit(f"{WEATHER_FILE} not found")

for folder in (
    "historical/orders",
    "historical/weather",
    "historical/holidays",
    "streaming/orders",
    "streaming/weather",
):
    os.makedirs(f"./{folder}", exist_ok=True)

hist_ends, stream_ends = [], []

for path in order_files:
    name = os.path.basename(path)

    df = pd.read_csv(path)
    order_col, date_col = df.columns[0], df.columns[1]
    parsed = pd.to_datetime(df[date_col], format=ORDER_DATE_FORMAT)

    first_seen = parsed.groupby(df[order_col]).min().sort_values(kind="stable")
    cut = int(len(first_seen) * HISTORICAL_FRAC)
    historical_ids = set(first_seen.index[:cut])

    is_hist = df[order_col].isin(historical_ids)
    df[is_hist].to_csv(f"./historical/orders/{name}", index=False)
    df[~is_hist].to_csv(f"./streaming/orders/{name}", index=False)

    hist_ends.append(parsed[is_hist].max())
    stream_ends.append(parsed[~is_hist].max())
    print(
        f"{name}: {is_hist.sum()} rows historical ({parsed[is_hist].min():%Y-%m-%d} to "
        f"{parsed[is_hist].max():%Y-%m-%d}), {(~is_hist).sum()} rows streaming "
        f"({parsed[~is_hist].min():%Y-%m-%d} to {parsed[~is_hist].max():%Y-%m-%d})"
    )

hist_end = max(hist_ends).normalize()
stream_end = max(stream_ends).normalize()

weather = pd.read_csv(WEATHER_FILE)
wdate = pd.to_datetime(weather["date"].astype(str), format=WEATHER_DATE_FORMAT)

is_hist = wdate <= hist_end
is_stream = (wdate > hist_end) & (wdate <= stream_end)

wname = os.path.basename(WEATHER_FILE)
weather[is_hist].to_csv(f"./historical/weather/{wname}", index=False)
weather[is_stream].to_csv(f"./streaming/weather/{wname}", index=False)

print(
    f"\n{wname}: {is_hist.sum()} days historical (up to {hist_end:%Y-%m-%d}), "
    f"{is_stream.sum()} days streaming ({hist_end + pd.Timedelta(days=1):%Y-%m-%d} to {stream_end:%Y-%m-%d}), "
    f"{(~is_hist & ~is_stream).sum()} days after the last order dropped"
)

if wdate.max() < stream_end:
    print(
        f"WARNING: weather ends {wdate.max():%Y-%m-%d}, before the last order day {stream_end:%Y-%m-%d}"
    )

print()
for path in holiday_files:
    name = os.path.basename(path)
    shutil.copyfile(path, f"./historical/holidays/{name}")
    print(f"{name}: copied to historical")
