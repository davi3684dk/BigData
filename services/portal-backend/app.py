import json
import logging
import os
import time
from collections import OrderedDict
from datetime import date, datetime, timedelta
from functools import lru_cache
from io import BytesIO
from threading import Event, Lock, Thread
from urllib.error import HTTPError
from urllib.request import urlopen

import psycopg
from fastavro import schemaless_reader
from flask import Flask, abort, jsonify, redirect, request
from kafka import KafkaConsumer
from kafka.errors import KafkaError
from psycopg.rows import dict_row
from waitress import serve

app = Flask(__name__)
weather_topic = os.getenv("WEATHER_TOPIC", "weather-london")
forecast_topic = os.getenv("WEATHER_FORECAST_TOPIC", "weather-predictions-london")
predictions_topic = os.getenv("PREDICTIONS_TOPIC", "predictions")


@app.after_request
def prevent_static_cache(response):
    if (
        ("Cache-Control" not in response.headers)
        and (request.path.startswith("/static/") or request.path.startswith("/restaurant/"))
    ):
        response.headers["Cache-Control"] = "no-cache"
    return response
latest = {"weather": None, "prediction": None}
latest_kafka_message = None
lock = Lock()
reset_requested = Event()
forecast_batch = None
sales = {}
history_cache = OrderedDict()
history_cache_lock = Lock()


@app.get("/static/vendor/echarts.esm.min.js")
def echarts_module():
    response = app.send_static_file("vendor/echarts.esm.min.js.gz")
    response.headers["Content-Type"] = "text/javascript; charset=utf-8"
    response.headers["Content-Encoding"] = "gzip"
    response.headers["Cache-Control"] = "public, max-age=86400"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


def clear_live_state():
    global forecast_batch, latest_kafka_message
    latest.update(weather=None, prediction=None)
    latest_kafka_message = None
    forecast_batch = None
    sales.clear()


def event_time(value):
    return datetime.strptime(value, "%d/%m/%Y %H:%M")


def update_live(topic, record, message_metadata=None):
    global forecast_batch, latest_kafka_message
    with lock:
        if reset_requested.is_set():
            return
        if topic == weather_topic:
            if latest["weather"] is None or event_time(record["date"]) >= event_time(latest["weather"]["date"]):
                latest["weather"] = record
        elif topic == forecast_topic:
            issued = event_time(record["issued_at"])
            days = {}
            for day in record["forecasts"]:
                target = day["date"]
                if "/" in target:  # Older simulator batches used the observation timestamp format.
                    target = event_time(target).date().isoformat()
                days[date.fromisoformat(target).isoformat()] = day
            if forecast_batch is None or issued >= forecast_batch[0]:
                forecast_batch = (issued, days)
        else:
            latest["prediction"] = record
            by_day = sales.setdefault(record["restaurant_id"], {})
            target = record["date"]
            if target not in by_day or record["predicted_at"] >= by_day[target]["predicted_at"]:
                by_day[target] = record
            if len(by_day) > 7:
                del by_day[min(by_day)]
        if message_metadata is not None:
            latest_kafka_message = {
                **message_metadata,
                "topic": topic,
                "message": record,
            }


@lru_cache(maxsize=32)
def registered_schema(schema_id):
    registry = os.getenv("KAFKA_SCHEMA_REGISTRY_URL", "http://kafka-schema-registry:8081")
    try:
        with urlopen(f"{registry}/schemas/ids/{schema_id}", timeout=5) as response:
            return json.loads(json.load(response)["schema"])
    except HTTPError as error:
        if error.code == 404:
            raise ValueError(f"Unknown writer schema ID {schema_id}") from error
        raise


@lru_cache(maxsize=1)
def prediction_schema():
    with open(os.getenv("PREDICTIONS_SCHEMA_FILE", "/opt/schemas/prediction.avsc")) as source:
        return json.load(source)


def decode(topic, value):
    if topic == predictions_topic and os.getenv("PREDICTIONS_SCHEMA_ID", "13") == "":
        return schemaless_reader(BytesIO(value), prediction_schema())
    if value.startswith(b"\x00"):
        schema = registered_schema(int.from_bytes(value[1:5], "big"))
        return schemaless_reader(BytesIO(value[5:]), schema)
    raise ValueError("Expected a Schema Registry framed Avro record")


def seek_to_latest(consumer):
    partitions = consumer.assignment()
    if not partitions:
        return False
    with lock:
        consumer.seek_to_end(*partitions)
        clear_live_state()
        reset_requested.clear()
    return True


def listen():
    while True:
        consumer = None
        try:
            consumer = KafkaConsumer(
                weather_topic, forecast_topic, predictions_topic,
                bootstrap_servers=os.getenv("KAFKA_BOOTSTRAP_SERVERS", "kafka:9092").split(","),
                group_id="portal-backend", enable_auto_commit=False, auto_offset_reset="earliest",
            )
            while True:
                if reset_requested.is_set():
                    if not seek_to_latest(consumer):
                        consumer.poll(timeout_ms=1000)
                        continue
                    continue

                messages = consumer.poll(timeout_ms=1000)
                if reset_requested.is_set():
                    continue
                for partition_messages in messages.values():
                    for message in partition_messages:
                        if reset_requested.is_set():
                            break
                        if message.value is None:
                            continue
                        try:
                            record = decode(message.topic, message.value)
                            update_live(message.topic, record, {
                                "partition": message.partition,
                                "offset": message.offset,
                                "timestamp": message.timestamp,
                            })
                        except (ValueError, KeyError, IndexError, EOFError, FileNotFoundError) as error:
                            app.logger.warning("Skipping %s partition %s offset %s: %s",
                                               message.topic, message.partition, message.offset, error)
                    if reset_requested.is_set():
                        break
        except (KafkaError, OSError):
            app.logger.exception("Stream unavailable, retrying in five seconds")
        finally:
            if consumer is not None:
                consumer.close()
        time.sleep(5)


@app.get("/")
def dashboard():
    return redirect("/restaurant/1")


@app.get("/restaurant/<int:restaurant_id>")
def restaurant_dashboard(restaurant_id):
    if restaurant_id not in {1, 2}:
        abort(404)
    return app.send_static_file("index.html")


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/api/live")
def live():
    restaurant_id = request.args.get("restaurant_id") or None
    with lock:
        days = forecast_batch[1] if forecast_batch else {}
        predictions = [rows[day] for rows in sales.values() for day in days if day in rows]
        restaurant_ids = sorted(sales, key=str)
        prediction = latest["prediction"]
        if restaurant_id is not None:
            predictions = [
                row for row in predictions
                if str(row["restaurant_id"]) == restaurant_id
            ]
            restaurant_ids = [
                value for value in restaurant_ids if str(value) == restaurant_id
            ]
            if prediction is not None and str(prediction["restaurant_id"]) != restaurant_id:
                prediction = None
        return jsonify(weather=latest["weather"], prediction=prediction,
                       latest_message=(
                           latest_kafka_message if request.args.get("debug") == "1" else None
                       ),
                       restaurant_ids=restaurant_ids, outlook={
            "issued_at": forecast_batch[0].isoformat() if forecast_batch else None,
            "days": days, "predictions": predictions,
        })


@app.post("/api/live/reset")
def reset_live():
    with lock:
        clear_live_state()
        reset_requested.set()
    return jsonify(status="reset")


@app.get("/api/history")
def history_range():
    latest_value = request.args.get("latest")
    restaurant_id = request.args.get("restaurant_id") or None
    restaurant_filter = ""
    restaurant_params = {}
    if restaurant_id is not None:
        try:
            numeric_restaurant_id = int(restaurant_id)
        except ValueError:
            numeric_restaurant_id = None
        if (numeric_restaurant_id is not None
                and str(numeric_restaurant_id) == restaurant_id
                and -(2**31) <= numeric_restaurant_id < 2**31):
            restaurant_filter = "\nAND restaurant_id = %(restaurant_id)s"
            restaurant_params["restaurant_id"] = numeric_restaurant_id
        else:
            restaurant_filter = "\nAND FALSE"
    latest_days = None
    if latest_value is not None:
        if latest_value not in {"7", "14", "30", "90"} or "from" in request.args or "to" in request.args:
            return {"error": "latest must be 7, 14, 30, or 90 without a custom date range"}, 400
        latest_days = int(latest_value)
        start_key = end_key = None
    else:
        try:
            start = date.fromisoformat(request.args.get("from", ""))
            end = date.fromisoformat(request.args.get("to", ""))
            if start.isoformat() != request.args["from"] or end.isoformat() != request.args["to"]:
                raise ValueError
            if start > end:
                raise ValueError
        except (KeyError, ValueError):
            return {"error": "Provide a valid date range using from and to in YYYY-MM-DD format"}, 400
        start_key = start.isoformat()
        end_key = end.isoformat()

    available_from = available_to = None
    try:
        with psycopg.connect(os.getenv("DATABASE_URL", ""), connect_timeout=3,
                             row_factory=dict_row) as conn:
            bounds = conn.execute("""
                SELECT min(day) AS available_from, max(day) AS available_to
                FROM (
                    SELECT CASE
                               WHEN prediction_date::text ~ '^[0-9]{8}$'
                                   THEN to_char(to_date(prediction_date::text, 'YYYYMMDD'), 'YYYY-MM-DD')
                               ELSE left(prediction_date::text, 10)
                           END AS day
                    FROM predictions_vs_actual
                    WHERE actual_orders IS NOT NULL
            """ + restaurant_filter + """
                ) AS available_days
            """, restaurant_params).fetchone()
            available_from = bounds["available_from"]
            available_to = bounds["available_to"]
            if latest_days is not None and available_to is not None:
                end = date.fromisoformat(available_to)
                start = max(
                    date.fromisoformat(available_from),
                    end - timedelta(days=latest_days - 1),
                )
                start_key, end_key = start.isoformat(), end.isoformat()

            history_query = """
                WITH normalized AS (
                    SELECT restaurant_id,
                           CASE
                               WHEN prediction_date::text ~ '^[0-9]{8}$'
                                   THEN to_char(to_date(prediction_date::text, 'YYYYMMDD'), 'YYYY-MM-DD')
                               ELSE left(prediction_date::text, 10)
                           END AS day,
                           predicted_at, predicted_orders, predicted_revenue,
                           actual_orders, actual_revenue
                    FROM predictions_vs_actual
                    WHERE actual_orders IS NOT NULL
            """ + restaurant_filter + """
                ), latest AS (
                    SELECT DISTINCT ON (restaurant_id, day)
                           restaurant_id, day, predicted_orders, predicted_revenue,
                           actual_orders, actual_revenue
                    FROM normalized
                    WHERE day BETWEEN %(start)s AND %(end)s
                    ORDER BY restaurant_id, day, predicted_at DESC NULLS LAST,
                             predicted_orders DESC NULLS LAST,
                             predicted_revenue DESC NULLS LAST
                ), daily AS (
                    SELECT day,
                           sum(predicted_orders)::bigint AS predicted_orders,
                           sum(predicted_revenue)::double precision AS predicted_revenue,
                           sum(actual_orders)::bigint AS actual_orders,
                           sum(actual_revenue)::double precision AS actual_revenue
                    FROM latest
                    GROUP BY day
                )
                SELECT daily.day AS date,
                       daily.predicted_orders, daily.predicted_revenue,
                       daily.actual_orders, daily.actual_revenue,
                       weather.cloud_cover, weather.sunshine,
                       weather.min_temp, weather.mean_temp, weather.max_temp,
                       weather.precipitation
                FROM daily
                LEFT JOIN weather
                  ON weather.date::text = daily.day
                  OR weather.date::text = replace(daily.day, '-', '')
                ORDER BY daily.day
            """
            query_params = {
                "start": start_key,
                "end": end_key,
                **restaurant_params,
            }
            if latest_days is not None and end_key:
                cache_key = (restaurant_id, latest_days)
                with history_cache_lock:
                    cached = history_cache.get(cache_key)
                    if (cached and cached["from"] == start_key
                            and cached["to"] == end_key
                            and cached["available_from"] == available_from):
                        history_cache.move_to_end(cache_key)
                        rows = cached["days"]
                    else:
                        query_start = start_key
                        can_extend = False
                        if cached and cached["available_from"] == available_from:
                            previous_end = date.fromisoformat(cached["to"])
                            current_end = date.fromisoformat(end_key)
                            days_added = (current_end - previous_end).days
                            if (0 < days_added <= latest_days
                                    and cached["from"] <= start_key):
                                query_start = (previous_end + timedelta(days=1)).isoformat()
                                can_extend = True
                        rows = [
                            row for row in cached["days"]
                            if can_extend and row["date"] >= start_key
                        ] if can_extend else []
                        if query_start <= end_key:
                            new_rows = conn.execute(history_query, {
                                **query_params,
                                "start": query_start,
                            }).fetchall()
                            rows.extend(new_rows)
                        history_cache[cache_key] = {
                            "from": start_key,
                            "to": end_key,
                            "available_from": available_from,
                            "days": rows,
                        }
                        history_cache.move_to_end(cache_key)
                        if len(history_cache) > 32:
                            history_cache.popitem(last=False)
            else:
                rows = conn.execute(history_query, query_params).fetchall() if start_key else []
    except psycopg.Error as error:
        app.logger.exception("History range query failed")
        response = {"error": "Historical data unavailable"}
        if request.args.get("debug") == "1":
            detail = getattr(getattr(error, "diag", None), "message_primary", None)
            response.update(
                error_type=type(error).__name__,
                error_detail=(detail or str(error))[:500],
            )
            if error.sqlstate:
                response["sqlstate"] = error.sqlstate
        return response, 503

    return {
        "from": start_key, "to": end_key,
        "available_from": available_from, "available_to": available_to, "days": rows,
    }


@app.get("/api/history/<day>")
def history(day):
    try:
        if date.fromisoformat(day).isoformat() != day:
            raise ValueError
    except ValueError:
        return {"error": "Use a date in YYYY-MM-DD format"}, 400

    try:
        restaurant_id = request.args.get("restaurant_id") or None
        restaurant_filter = ""
        params = {"day": day, "compact_day": day.replace("-", "")}
        if restaurant_id is not None:
            restaurant_filter = "\nAND restaurant_id::text = %(restaurant_id)s"
            params["restaurant_id"] = restaurant_id
        with psycopg.connect(os.getenv("DATABASE_URL", ""), connect_timeout=3,
                             row_factory=dict_row) as conn:
            weather = conn.execute(
                """SELECT date, cloud_cover, sunshine, global_radiation, max_temp,
                          mean_temp, min_temp, precipitation, pressure, snow_depth
                   FROM weather WHERE date::text IN (%s, %s)""",
                (day, day.replace("-", ""))
            ).fetchone()
            rows = conn.execute("""
                SELECT restaurant_id,
                       predicted_at,
                       predicted_orders,
                       predicted_revenue,
                       actual_orders,
                       actual_revenue,
                       order_diff AS difference,
                       revenue_diff,
                       predicted_at AS issued_at
                FROM predictions_vs_actual
                WHERE (left(prediction_date::text, 10) = %(day)s
                       OR prediction_date::text = %(compact_day)s)
            """ + restaurant_filter + """
                ORDER BY restaurant_id
            """, params).fetchall()
    except psycopg.Error:
        app.logger.exception("History query failed")
        return {"error": "Historical data unavailable"}, 503

    return {"date": day, "weather": weather, "restaurants": rows}


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    Thread(target=listen, daemon=True).start()
    serve(app, host="0.0.0.0", port=8080)
