import unittest
from datetime import date, timedelta
from unittest.mock import patch

import app as portal_app
import psycopg


class Result:
    def __init__(self, rows):
        self.rows = rows

    def fetchone(self):
        return self.rows[0]

    def fetchall(self):
        return self.rows


class Database:
    def __init__(self, state):
        self.state = state

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def execute(self, query, params=None):
        if params is not None:
            self.state["executed_queries"].append((query, params.copy()))
        if "SELECT min(day) AS available_from" in query:
            return Result([{
                "available_from": self.state["available_from"],
                "available_to": self.state["available_to"],
            }])
        self.state["range_queries"].append((params["start"], params["end"]))
        if self.state.get("history_error"):
            raise self.state["history_error"]
        start = date.fromisoformat(params["start"])
        end = date.fromisoformat(params["end"])
        rows = []
        while start <= end:
            rows.append({"date": start.isoformat()})
            start += timedelta(days=1)
        return Result(rows)


class HistoryWindowCacheTests(unittest.TestCase):
    def setUp(self):
        portal_app.history_cache.clear()
        self.state = {
            "available_from": "2026-01-01",
            "available_to": "2026-01-14",
            "range_queries": [],
            "executed_queries": [],
        }
        self.connection = patch(
            "app.psycopg.connect",
            side_effect=lambda *_args, **_kwargs: Database(self.state),
        )
        self.connection.start()
        self.addCleanup(self.connection.stop)
        self.client = portal_app.app.test_client()

    def test_latest_window_fetches_only_new_days_after_initial_load(self):
        first = self.client.get("/api/history?latest=14").get_json()
        self.assertEqual(len(first["days"]), 14)
        self.assertEqual(
            self.state["range_queries"],
            [("2026-01-01", "2026-01-14")],
        )

        repeated = self.client.get("/api/history?latest=14").get_json()
        self.assertEqual(repeated["days"], first["days"])
        self.assertEqual(len(self.state["range_queries"]), 1)

        self.state["available_to"] = "2026-01-15"
        advanced = self.client.get("/api/history?latest=14").get_json()
        self.assertEqual(
            self.state["range_queries"][-1],
            ("2026-01-15", "2026-01-15"),
        )
        self.assertEqual(len(advanced["days"]), 14)
        self.assertEqual(advanced["days"][0]["date"], "2026-01-02")
        self.assertEqual(advanced["days"][-1]["date"], "2026-01-15")

    def test_explicit_historical_ranges_are_queried_each_time(self):
        for _ in range(2):
            response = self.client.get(
                "/api/history?from=2025-12-01&to=2025-12-02"
            )
            self.assertEqual(response.status_code, 200)

        self.assertEqual(
            self.state["range_queries"],
            [
                ("2025-12-01", "2025-12-02"),
                ("2025-12-01", "2025-12-02"),
            ],
        )

    def test_restaurant_filter_uses_an_integer_comparison(self):
        response = self.client.get(
            "/api/history?from=2025-12-01&to=2025-12-02&restaurant_id=1"
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(self.state["executed_queries"]), 2)
        for query, params in self.state["executed_queries"]:
            self.assertIn("AND restaurant_id = %(restaurant_id)s", query)
            self.assertNotIn("restaurant_id::text", query)
            self.assertIs(type(params["restaurant_id"]), int)
            self.assertEqual(params["restaurant_id"], 1)

    def test_history_database_diagnostics_are_only_returned_in_debug_mode(self):
        self.state["history_error"] = psycopg.errors.UndefinedTable("missing table")
        query = "/api/history?from=2025-12-01&to=2025-12-02"

        normal = self.client.get(query)
        self.assertNotIn("error_type", normal.get_json())
        self.assertNotIn("error_detail", normal.get_json())

        debug = self.client.get(query + "&debug=1")
        self.assertEqual(debug.status_code, 503)
        self.assertEqual(debug.get_json()["error_type"], "UndefinedTable")
        self.assertEqual(debug.get_json()["sqlstate"], "42P01")
        self.assertIn("missing table", debug.get_json()["error_detail"])

    def test_latest_kafka_message_is_returned_only_in_debug_mode(self):
        with patch.object(portal_app, "latest_kafka_message", {"topic": "predictions"}):
            normal = self.client.get("/api/live").get_json()
            debug = self.client.get("/api/live?debug=1").get_json()

        self.assertIsNone(normal["latest_message"])
        self.assertEqual(debug["latest_message"]["topic"], "predictions")


if __name__ == "__main__":
    unittest.main()
