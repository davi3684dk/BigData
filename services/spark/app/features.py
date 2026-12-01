from pyspark.sql import functions as F

WEATHER = [
    "mean_temp",
    "max_temp",
    "min_temp",
    "precipitation",
    "sunshine",
    "cloud_cover",
]

HOLIDAY_FEATURES = ["is_holiday", "is_holiday_eve"]
DEFAULT_HOLIDAY_AREA = "UK"  # This is a temporary meassure, we can remove if orders start carrying are themselves.


def load_holidays(spark, path):
    h = spark.read.format("avro").load(f"{path}/*")
    if h.where(F.col("holiday_area") == DEFAULT_HOLIDAY_AREA).isEmpty():
        raise ValueError(f"no holidays for area '{DEFAULT_HOLIDAY_AREA}' in {path}")
    days = h.select(
        "holiday_area",
        "date",
        F.lit(1).alias("is_holiday"),
        F.lit(0).alias("is_holiday_eve"),
    )
    eves = h.select(
        "holiday_area",
        F.date_sub("date", 1).alias("date"),
        F.lit(0).alias("is_holiday"),
        F.lit(1).alias("is_holiday_eve"),
    )
    return (
        days.unionByName(eves)
        .groupBy("holiday_area", "date")
        .agg(*[F.max(c).alias(c) for c in HOLIDAY_FEATURES])
    )


def add_calendar_features(df, holidays, date_col="date"):
    """Shared by training and streaming so features are identical in both."""
    df = df.join(
        F.broadcast(holidays.withColumnRenamed("date", date_col)),
        ["holiday_area", date_col],
        "left",
    )
    df = df.fillna(0, subset=HOLIDAY_FEATURES)
    return (
        df.withColumn("dow", F.dayofweek(date_col))  # 1=Sun ... 7=Sat
        .withColumn("month", F.month(date_col))
        .withColumn("is_weekend", F.col("dow").isin(1, 7).cast("int"))
        .withColumn("is_friday", (F.col("dow") == 6).cast("int"))
    )
