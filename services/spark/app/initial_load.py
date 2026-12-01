"""
Initial load of CSVs on HDFS -> Avro on HDFS.

Only the files which are listed in the initial-load.yaml env are ingested:
    ORDER_FILES - The restaurant orders
    WEATHER_FILE - The file for the weather.

Output paths come from the spark-integration ConfigMap.


Every file goes through the same pipeline:
    Read CSV -> parse date -> write Avro -> Compare row counts.
"""

import os
from collections.abc import Callable
from dataclasses import dataclass
from fnmatch import fnmatchcase

from pyspark.sql import DataFrame, SparkSession
from pyspark.sql import functions as F
from pyspark.sql.types import (
    DoubleType,
    IntegerType,
    StringType,
    StructField,
    StructType,
)

ORDERS_SCHEMA = StructType(
    [
        StructField("order_number", IntegerType(), False),
        StructField("order_date_raw", StringType(), False),
        StructField("item_name", StringType(), True),
        StructField("quantity", IntegerType(), True),
        StructField("product_price", DoubleType(), True),
        StructField("total_products", IntegerType(), True),
    ]
)
ORDER_DATE_FORMAT = "dd/MM/yyyy HH:mm"


def parse_order_date(df):
    df = df.withColumn(
        "order_date", F.to_timestamp("order_date_raw", ORDER_DATE_FORMAT)
    ).drop("order_date_raw")
    bad = df.filter(F.col("order_date").isNull()).count()
    if bad:
        raise ValueError(
            f"{bad} rows with unparseable order dates, check ORDER_DATE_FORMAT"
        )
    return df


WEATHER_SCHEMA = StructType(
    [
        StructField("date_raw", StringType(), False),  # "19790101"
        StructField("cloud_cover", DoubleType(), True),
        StructField("sunshine", DoubleType(), True),
        StructField("global_radiation", DoubleType(), True),
        StructField("max_temp", DoubleType(), True),
        StructField("mean_temp", DoubleType(), True),
        StructField("min_temp", DoubleType(), True),
        StructField("precipitation", DoubleType(), True),
        StructField("pressure", DoubleType(), True),
        StructField("snow_depth", DoubleType(), True),
    ]
)
WEATHER_DATE_FORMAT = "yyyyMMdd"


def parse_weather_date(df):
    df = df.withColumn("date", F.to_date("date_raw", WEATHER_DATE_FORMAT)).drop(
        "date_raw"
    )
    bad = df.filter(F.col("date").isNull()).count()
    if bad:
        raise ValueError(
            f"{bad} rows with unparseable weather dates, check WEATHER_DATE_FORMAT"
        )
    return df.select("date", *[c for c in df.columns if c != "date"])

HOLIDAYS_SCHEMA = StructType(
    [
        StructField("date_raw", StringType(), False),
        StructField("name", StringType(), True),
    ]
)


def holiday_transform(area):
    def transform(df):
        df = df.withColumn("date", F.to_date("date_raw", "yyyy-MM-dd"))
        if df.filter(F.col("date").isNull()).count():
            raise ValueError("unparseable holiday dates")
        return df.select(F.lit(area).alias("holiday_area"), "date", "name")

    return transform

@dataclass
class Dataset:
    name: str  # label in the logs
    src: str  # CSV path on HDFS (without hdfs://host)
    dst: str  # output dir on HDFS (without hdfs://host)
    schema: StructType
    transform: Callable[[DataFrame], DataFrame]


def required_env(key):
    value = os.environ.get(key, "").strip()
    if not value:
        raise SystemExit(f"{key} is not set")
    return value


def orders_datasets():
    entries = os.environ.get("ORDERS_FILES", "").split()
    if not entries:
        return []
    base, pattern = os.path.split(required_env("ORDERS_PATH"))
    datasets = {}
    for entry in entries:
        restaurant, _, src = entry.partition("=")
        if not restaurant or not src.startswith("/"):
            raise SystemExit(
                f"ORDERS_FILES: expected <restaurant>=/path.csv, got '{entry}'"
            )
        # other jobs read ORDERS_PATH, so the output folder has to match it
        if "/" in restaurant or not fnmatchcase(restaurant, pattern):
            raise SystemExit(
                f"ORDERS_FILES: '{restaurant}' does not match '{pattern}' in ORDERS_PATH"
            )
        # two entries with one name would overwrite each other
        if restaurant in datasets:
            raise SystemExit(f"ORDERS_FILES: '{restaurant}' is listed twice")
        datasets[restaurant] = Dataset(
            f"{restaurant}/orders",
            src,
            f"{base}/{restaurant}",
            ORDERS_SCHEMA,
            parse_order_date,
        )
    return list(datasets.values())


def weather_datasets():
    src = os.environ.get("WEATHER_FILE", "").strip()
    if not src:
        return []
    if not src.startswith("/"):
        raise SystemExit(f"WEATHER_FILE: expected a full path, got '{src}'")
    dst = required_env("WEATHER_HISTORICAL_PATH")
    return [Dataset("weather", src, dst, WEATHER_SCHEMA, parse_weather_date)]

def holidays_datasets():
    entries = os.environ.get("HOLIDAYS_FILES", "").split()
    if not entries:
        return []
    base = required_env("HOLIDAYS_PATH").rstrip("/")
    datasets = {}
    for entry in entries:
        area, _, src = entry.partition("=")
        if not area or "/" in area or not src.startswith("/"):
            raise SystemExit(f"HOLIDAYS_FILES: expected <area>=/path.csv, got '{entry}'")
        if area in datasets:
            raise SystemExit(f"HOLIDAYS_FILES: '{area}' is listed twice")
        datasets[area] = Dataset(
            f"holidays/{area}", src, f"{base}/{area}", HOLIDAYS_SCHEMA, holiday_transform(area)
        )
    return list(datasets.values())


# ---------------------------------------------------------------- shared pipeline
def load(spark, hdfs, ds):
    src, out = hdfs + ds.src, hdfs + ds.dst
    print(f"--- {ds.name}: {src} -> {out}")
    df = (
        spark.read.option("header", True)
        .option("mode", "FAILFAST")
        .schema(ds.schema)
        .csv(src)
    )
    df = ds.transform(df)
    expected = df.count()
    df.printSchema()
    (
        df.coalesce(1)
        .write.format("avro")
        .mode("overwrite")
        .option("compression", "snappy")
        .save(out)
    )
    got = spark.read.format("avro").load(out).count()
    if got != expected:
        raise ValueError(f"row count mismatch: csv={expected} avro={got}")
    return expected


def main():
    hdfs = required_env("HDFS_URL")
    datasets = orders_datasets() + weather_datasets() + holidays_datasets()
    if not datasets:
        raise SystemExit("nothing to load: set ORDERS_FILES and/or WEATHER_FILE")

    spark = SparkSession.builder.appName("initial-load").getOrCreate()
    results = {}
    for ds in datasets:
        try:
            results[ds.name] = f"OK ({load(spark, hdfs, ds)} rows)"
        except Exception as e:
            results[ds.name] = f"FAILED: {str(e).splitlines()[0][:200]}"

    print("\n===== SUMMARY =====")
    for name, status in results.items():
        print(f"{name:45s} {status}")

    spark.stop()
    raise SystemExit(0 if all(s.startswith("OK") for s in results.values()) else 1)


if __name__ == "__main__":
    main()
