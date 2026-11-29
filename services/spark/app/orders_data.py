from functools import reduce
from pyspark.sql import functions as F
from pyspark.sql.types import StructType
from weather_sources import snake, expect


def _read(spark, fmt, path):
    raw = snake(spark.read.format(fmt).load(path))

    if "record" in raw.columns:
        rec_type = raw.schema["record"].dataType
        rec_fields = rec_type.fieldNames() if isinstance(rec_type, StructType) else []
        order_num = (
            F.col("record.order_number")
            if "order_number" in rec_fields
            else F.col("record.order_id")
        )
        src_col = F.col("source").cast("string") if "source" in raw.columns else F.lit("")
        rid_from_source = F.regexp_extract(src_col, r"restaurant-([^/]+)", 1)
        rid_from_path = F.regexp_extract(F.input_file_name(), r"restaurant-([^/]+)", 1)
        rid = (
            F.col("restaurant_id").cast("string")
            if "restaurant_id" in raw.columns
            else F.when(rid_from_source != "", rid_from_source).otherwise(rid_from_path)
        )
        raw = raw.select(
            rid.alias("restaurant_id"),
            order_num.cast("string").alias("order_number"),
            F.col("record.order_date").alias("order_date"),
            F.col("record.quantity").alias("quantity"),
            F.col("record.product_price").alias("product_price"),
        )
    else:
        rid = (
            F.col("restaurant_id").cast("string")
            if "restaurant_id" in raw.columns
            else F.regexp_extract(F.input_file_name(), r"restaurant-([^/]+)", 1)
        )
        raw = raw.withColumn("restaurant_id", rid)

    expect(raw, ["order_number", "order_date", "quantity", "product_price"], f"orders ({path})")

    s = F.col("order_date").cast("string")
    ts = F.when(s.rlike(r"^\d{2}/\d{2}/\d{4}"), F.to_timestamp(s, "dd/MM/yyyy HH:mm")).otherwise(F.to_timestamp(s))
    return raw.select(
        F.col("restaurant_id").cast("string").alias("restaurant_id"),
        F.col("order_number").cast("string").alias("order_id"),
        ts.alias("ts"),
        F.col("quantity").cast("double").alias("quantity"),
        F.col("product_price").cast("double").alias("price"),
    )


def load_daily_orders(spark, fmt, paths):
    """Order lines (Avro in HDFS) from one or more locations separated by ';' (historic + live) ->
    one row per restaurant and day: orders, revenue. Orders present in both locations are counted once."""
    orders = reduce(
        lambda a, b: a.unionByName(b),
        [_read(spark, fmt, p.strip()) for p in paths.split(";") if p.strip()],
    ).withColumn("date", F.to_date("ts"))
    print("ORDER LINES:", orders.count(), "| unparsable dates:", orders.where(F.col("date").isNull()).count())
    return (
        orders.where(F.col("date").isNotNull())
        .groupBy("restaurant_id", "date")
        .agg(
            F.countDistinct("order_id").alias("orders"),
            F.sum(F.col("quantity") * F.col("price")).alias("revenue"),
        )
    )