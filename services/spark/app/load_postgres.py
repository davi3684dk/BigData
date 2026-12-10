# loads data (avro and parquet) from hdfs into various staging tables in postgres via JDBC. 
# Utilizes SQL functions to further convert and load the data from staging tables into final tables
# that the user can query from.
# keeps tabs on data staged via a staging table staging.load_state

import os, sys
sys.path.insert(0, "/tmp/pylibs")
import psycopg2
from pyspark.sql import SparkSession, functions as F
from pyspark.sql.types import StringType, IntegerType, LongType

HDFS = os.environ["HDFS_URL"].rstrip("/")
PGHOST, PGPASS = os.environ["PGHOST"], os.environ["PG_PASSWORD"]
JDBC = f"jdbc:postgresql://{PGHOST}:5432/bigdata"
HIST_ORDERS = os.environ.get("HIST_ORDERS", "/historic/orders")
HIST_WEATHER = os.environ.get("HIST_WEATHER", "/historic/weather")
TOPIC_ORDERS = os.environ.get("TOPIC_ORDERS", "/topics/restaurant-orders")
TOPIC_WEATHER = os.environ.get("TOPIC_WEATHER", "/topics/weather-london")
TOPIC_FORECASTS = os.environ.get("TOPIC_FORECASTS", "/topics/weather-predictions-london")
PREDICTIONS = os.environ.get("PREDICTIONS_PATH", "/predictions")
RESTAURANTS = os.environ.get("RESTAURANTS", "restaurant-1,restaurant-2").split(",")
WCOLS = ["cloud_cover", "sunshine", "global_radiation", "max_temp", "mean_temp",
         "min_temp", "precipitation", "pressure", "snow_depth"]

spark = (SparkSession.builder.appName("load-postgres")
         .config("spark.sql.session.timeZone", "UTC").getOrCreate())


def ts_col(c, dtype):
    # timestamp is converted into a 'yyyy-MM-dd HH:mm:ss' string
    if isinstance(dtype, StringType):
        s = c.cast("string")
        c = F.when(s.rlike(r"^\d{2}/\d{2}/\d{4}"), F.to_timestamp(s, "dd/MM/yyyy HH:mm")).otherwise(F.to_timestamp(s))
    return F.date_format(c, "yyyy-MM-dd HH:mm:ss")


def date_col(c, dtype):
    # converts date or days since 1970 into a date format string 'yyyy-mm-dd'
    if isinstance(dtype, (IntegerType, LongType)):
        c = F.date_add(F.lit("1970-01-01").cast("date"), c.cast("int"))
    elif isinstance(dtype, StringType):
        s = c.cast("string")
        c = F.when(s.rlike(r"^\d{2}/\d{2}/\d{4}"), F.to_timestamp(s, "dd/MM/yyyy HH:mm")).otherwise(F.to_timestamp(s))
    return F.date_format(c, "yyyy-MM-dd")


def list_files(root, ext):
    jvm = spark._jvm
    path = jvm.org.apache.hadoop.fs.Path(HDFS + root)
    fs = path.getFileSystem(spark._jsc.hadoopConfiguration())
    if not fs.exists(path):
        return []
    it, out = fs.listFiles(path, True), []
    while it.hasNext():
        p = it.next().getPath().toString()
        name = p.rsplit("/", 1)[-1]
        if name.endswith(ext) and not name.startswith((".", "_")):
            out.append(p[len(HDFS):] if p.startswith(HDFS) else p)
    return sorted(out)


def pg():
    return psycopg2.connect(host=PGHOST, dbname="bigdata", user="sqoop_writer", password=PGPASS)


def done_paths(source):
    with pg() as conn, conn.cursor() as cur:
        cur.execute("SELECT path FROM staging.load_state WHERE source=%s", (source,))
        return {r[0] for r in cur.fetchall()}


def to_staging(df, table):
    (df.write.format("jdbc").option("url", JDBC).option("dbtable", table)
       .option("user", "sqoop_writer").option("password", PGPASS)
       .option("driver", "org.postgresql.Driver").option("truncate", "true")
       .mode("overwrite").save())


def weather_cols(df):
    return [(F.col(c) if c in df.columns else F.lit(None)).cast("double").alias(c) for c in WCOLS]


def transform_orders(df):
    src = F.regexp_extract(F.input_file_name(), r"(restaurant-\d+)", 1)
    if "record" in df.columns:
        rec = df.schema["record"].dataType
        num = "order_number" if "order_number" in rec.fieldNames() else "order_id"
        g = lambda n: F.col("record." + n)
        return df.select(src.alias("source"), g(num).cast("long").alias("order_number"),
                         ts_col(g("order_date"), rec["order_date"].dataType).alias("order_date"),
                         g("item_name").alias("item_name"), g("quantity").cast("int").alias("quantity"),
                         g("product_price").cast("double").alias("product_price"))
    num = "order_number" if "order_number" in df.columns else "order_id"
    return df.select(src.alias("source"), F.col(num).cast("long").alias("order_number"),
                     ts_col(F.col("order_date"), df.schema["order_date"].dataType).alias("order_date"),
                     "item_name", F.col("quantity").cast("int").alias("quantity"),
                     F.col("product_price").cast("double").alias("product_price"))


def transform_weather(df):
    return df.select(date_col(F.col("date"), df.schema["date"].dataType).alias("date"), *weather_cols(df))


def transform_forecasts(df):
    f = df.select("issued_at", F.explode("forecasts").alias("f"))
    fd = f.schema["f"].dataType["date"].dataType
    return f.select(ts_col(F.col("issued_at"), f.schema["issued_at"].dataType).alias("issued_at"),
                    date_col(F.col("f.date"), fd).alias("forecast_date"),
                    *[F.col("f." + c).cast("double").alias(c) for c in WCOLS])


def transform_predictions(df):
    return df.select(F.col("restaurant_id").cast("string").alias("restaurant_id"), "area",
                     date_col(F.col("date"), df.schema["date"].dataType).alias("date"),
                     F.col("predicted_orders").cast("long").alias("predicted_orders"),
                     F.col("predicted_revenue").cast("double").alias("predicted_revenue"),
                     F.col("mean_temp").cast("double").alias("mean_temp"),
                     F.col("precipitation").cast("double").alias("precipitation"),
                     ts_col(F.col("predicted_at"), df.schema["predicted_at"].dataType).alias("predicted_at"),
                     "model_version")


# (source name, hdfs dir, extension, format, transform, staging table, SQL function)
SOURCES = []
for r in RESTAURANTS:
    SOURCES.append((f"historic-orders-{r[-1]}", f"{HIST_ORDERS}/{r}", ".avro", "avro", transform_orders,
                    "staging.stg_orders", "SELECT normalize_orders()"))
SOURCES.append(("weather-historic", HIST_WEATHER, ".avro", "avro", transform_weather, "staging.stg_weather", "SELECT load_weather()"))
for r in RESTAURANTS:
    SOURCES.append((f"topic-orders-{r[-1]}", f"{TOPIC_ORDERS}/source={r}", ".avro", "avro", transform_orders,
                    "staging.stg_orders", "SELECT normalize_orders()"))
SOURCES += [
    ("weather-topic", TOPIC_WEATHER, ".avro", "avro", transform_weather, "staging.stg_weather", "SELECT load_weather()"),
    ("forecasts", TOPIC_FORECASTS, ".avro", "avro", transform_forecasts, "staging.stg_forecasts", "SELECT load_forecasts()"),
    ("predictions", PREDICTIONS, ".parquet", "parquet", transform_predictions, "staging.stg_predictions", "SELECT load_predictions()"),
]

failed = False
for name, root, ext, fmt, transform, table, fn in SOURCES:
    try:
        todo = [f for f in list_files(root, ext) if f not in done_paths(name)]
        print(f"[{name}] {len(todo)} new file(s)", flush=True)
        if not todo:
            continue
        df = transform(spark.read.format(fmt).load([HDFS + f for f in todo]))
        to_staging(df, table)
        with pg() as conn, conn.cursor() as cur:       # one transaction: load + mark files as done
            cur.execute(fn)
            cur.executemany("INSERT INTO staging.load_state(source, path) VALUES (%s, %s) ON CONFLICT DO NOTHING",
                            [(name, f) for f in todo])
        print(f"[{name}] loaded {len(todo)} file(s)", flush=True)
    except Exception as e:
        failed = True
        print(f"[{name}] FAILED: {str(e)[:500]}", file=sys.stderr, flush=True)

spark.stop()
sys.exit(1 if failed else 0)