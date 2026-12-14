import os
from pyspark.sql import SparkSession, functions as F
from orders_data import load_daily_orders

HDFS = os.environ["HDFS_URL"].rstrip("/")
ORDERS_PATH = ";".join(HDFS + p.strip() for p in (os.environ["ORDERS_PATH"], os.environ.get("ORDERS_LIVE_PATH", "")) if p.strip())
spark = SparkSession.builder.appName("debug-accuracy").getOrCreate()

preds = spark.read.parquet(HDFS + os.environ["PREDICTIONS_LOG"])
preds = preds.withColumn("pdate", F.to_date("date")).withColumn("pts", F.to_timestamp("predicted_at"))
actual = load_daily_orders(spark, "avro", ORDERS_PATH).select("restaurant_id", "date", "orders")

print("preds rows:", preds.count(), " actual rows:", actual.count())
preds.agg(F.min("pdate"), F.max("pdate"), F.min("pts"), F.max("pts")).show(truncate=False)
actual.agg(F.min("date"), F.max("date")).show()
preds.select("restaurant_id").distinct().show(5)
actual.select("restaurant_id").distinct().show(5)
preds.printSchema(); actual.printSchema()

# Join without any time cutoff
j = preds.join(actual, (preds.restaurant_id == actual.restaurant_id) & (preds.pdate == actual.date))
print("joined rows without horizon filter:", j.count())
spark.stop()