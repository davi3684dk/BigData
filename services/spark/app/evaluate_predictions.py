"""Accuracy after the fact. Joins every logged prediction (<PREDICTIONS_LOG>, written by host_model) with what actually happened
(orders in HDFS) and writes the comparison to <HDFS>/accuracy/daily and a per-model summary to <HDFS>/accuracy/summary.
Two views per restaurant and day (column `horizon`):
  day_ahead - last prediction made BEFORE the day started (what the owner could plan with)
  same_day  - last prediction made before the day ended (includes updates during the day)
Only completed days (before today) are evaluated."""
import os
from pyspark.sql import SparkSession, functions as F, Window
from orders_data import load_daily_orders

HDFS = os.environ["HDFS_URL"].rstrip("/")
FMT = os.environ.get("INPUT_FORMAT", "avro")
ORDERS_PATH = ";".join(HDFS + p.strip() for p in (os.environ.get("ORDERS_PATH", "/topics/restaurant-*"), os.environ.get("ORDERS_LIVE_PATH", "")) if p.strip())  # historic ; live
PRED_LOG = HDFS + os.environ.get("PREDICTIONS_LOG", "/predictions")
OUT = HDFS + "/accuracy"

spark = SparkSession.builder.appName("evaluate-predictions").getOrCreate()
try:
    preds = spark.read.parquet(PRED_LOG)
except Exception as e:
    raise SystemExit(f"No logged predictions yet in {PRED_LOG} ({str(e)[:100]})")
preds = preds.withColumn("pdate", F.to_date("date")).withColumn("pts", F.to_timestamp("predicted_at"))

actual = (load_daily_orders(spark, FMT, ORDERS_PATH).where(F.col("date") < F.current_date())
          .select("restaurant_id", "date", F.col("orders").alias("actual_orders"), F.col("revenue").alias("actual_revenue")))


def last_before(cutoff, label):
    w = Window.partitionBy("restaurant_id", "pdate").orderBy(F.col("pts").desc())
    return (preds.where(F.col("pts") < cutoff).withColumn("rn", F.row_number().over(w)).where("rn = 1")
            .drop("rn").withColumn("horizon", F.lit(label)))


def latest_per_day():
    w = Window.partitionBy("restaurant_id", "pdate").orderBy(F.col("pts").desc())
    return (preds.withColumn("rn", F.row_number().over(w)).where("rn = 1")
            .drop("rn").withColumn("horizon", F.lit("latest")))

chosen = (last_before(F.col("pdate").cast("timestamp"), "day_ahead")
          .unionByName(last_before(F.date_add("pdate", 1).cast("timestamp"), "same_day"))
          .unionByName(latest_per_day()))


acc = (chosen.select("restaurant_id", F.col("pdate").alias("date"), "horizon", "predicted_orders", "predicted_revenue",
                     "model_version", "predicted_at", F.col("mean_temp").alias("temperature"), "precipitation")
       .join(actual, ["restaurant_id", "date"])
       .withColumn("error", F.col("predicted_orders") - F.col("actual_orders"))
       .withColumn("abs_error", F.abs("error"))
       .withColumn("abs_pct_error", F.col("abs_error") / F.col("actual_orders"))
       .withColumn("revenue_error", F.col("predicted_revenue") - F.col("actual_revenue"))
       .withColumn("evaluated_at", F.current_timestamp()))
acc.write.mode("overwrite").parquet(f"{OUT}/daily")

summary = (acc.groupBy("restaurant_id", "model_version", "horizon")
           .agg(F.count("*").alias("days"), F.avg("abs_error").alias("mae"),
                F.sqrt(F.avg(F.col("error") ** 2)).alias("rmse"), F.avg("abs_pct_error").alias("mape"),
                F.avg("error").alias("bias")))  # bias > 0: we over-predict
summary.write.mode("overwrite").parquet(f"{OUT}/summary")
print("ACCURACY PER RESTAURANT / MODEL VERSION (days evaluated, MAE in orders, MAPE as fraction, bias = over/under-prediction)")
summary.orderBy("restaurant_id", "horizon", "model_version").show(100, truncate=False)
spark.stop()