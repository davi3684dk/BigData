import os
from pyspark.sql import SparkSession, functions as F
from pyspark.ml import PipelineModel
from pyspark.ml.regression import GBTRegressionModel

HDFS = os.environ["HDFS_URL"].rstrip("/")
MODEL_DIR = HDFS + os.environ.get("MODEL_DIR", "/models")
spark = SparkSession.builder.appName("export-report-metrics").getOrCreate()

# 1. Metrics saved at training time (authoritative numbers)
cur = spark.read.parquet(f"{MODEL_DIR}/current/metrics")
cur.show(truncate=False)
try:
    spark.read.parquet(f"{MODEL_DIR}/archive/*/metrics").orderBy("run_id").show(truncate=False)
except Exception as e:
    print("no archived runs:", str(e)[:80])
cutoff = cur.first()["cutoff"]

# 2. Model vs weekday baseline on the test period, per restaurant (rollup row = all)
data = spark.read.parquet(HDFS + "/curated/daily")
train, test = data.filter(F.col("date") < cutoff), data.filter(F.col("date") >= cutoff)
model = PipelineModel.load(f"{MODEL_DIR}/current/pipeline")
mean_all = train.agg(F.avg("orders")).first()[0]
base = train.groupBy("restaurant_id", "dow").agg(F.avg("orders").alias("baseline"))
t = (model.transform(test).join(base, ["restaurant_id", "dow"], "left")
     .withColumn("baseline", F.coalesce("baseline", F.lit(mean_all)))
     .withColumn("em", F.col("prediction") - F.col("orders"))
     .withColumn("eb", F.col("baseline") - F.col("orders")))
(t.rollup("restaurant_id").agg(
    F.count("*").alias("days"), F.round(F.avg("orders"), 1).alias("mean_orders"),
    F.round(F.sqrt(F.avg(F.col("em") ** 2)), 2).alias("rmse_model"),
    F.round(F.sqrt(F.avg(F.col("eb") ** 2)), 2).alias("rmse_base"),
    F.round(F.avg(F.abs("em")), 2).alias("mae_model"),
    F.round(F.avg(F.abs("eb")), 2).alias("mae_base"))
 .orderBy("restaurant_id").show(truncate=False))

# 3. Feature importances, grouped
gbt = next(s for s in model.stages if isinstance(s, GBTRegressionModel))
attrs = model.transform(test).schema["features"].metadata["ml_attr"]["attrs"]
names = {a["idx"]: a["name"] for grp in attrs.values() for a in grp}
ranked = sorted(((names.get(i, f"f{i}"), float(v)) for i, v in enumerate(gbt.featureImportances.toArray())),
                key=lambda x: -x[1])
grouped = {}
for n, v in ranked:
    g = "weather" if n.endswith("_imp") else "calendar" if n in ("dow", "month", "is_weekend", "is_friday", "is_holiday") else "restaurant"
    grouped[g] = grouped.get(g, 0) + v
for n, v in ranked: print(f"{n:25s} {v:.3f}")
print({k: round(v, 3) for k, v in grouped.items()})

# 4. Live accuracy, held-out vs in-sample (run after re-running evaluate-predictions)
acc = (spark.read.parquet(HDFS + "/accuracy/daily")
       .withColumn("in_test", F.col("date") >= F.lit(cutoff).cast("date")))
(acc.groupBy("horizon", "in_test", "restaurant_id").agg(
    F.count("*").alias("days"), F.min("date").alias("from"), F.max("date").alias("to"),
    F.round(F.avg("abs_error"), 2).alias("mae"),
    F.round(F.sqrt(F.avg(F.col("error") ** 2)), 2).alias("rmse"),
    F.round(F.avg("error"), 2).alias("bias"))
 .orderBy("horizon", "in_test", "restaurant_id").show(100, truncate=False))
spark.stop()