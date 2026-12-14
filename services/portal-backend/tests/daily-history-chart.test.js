import assert from "node:assert/strict";
import test from "node:test";
import { fillMissingHistoryDates } from "../static/components/history-date-slots.js";

test("keeps dates without history in the chart timeline", () => {
  const rows = [
    { date: "2026-05-01", predicted_orders: 4 },
    { date: "2026-05-03", actual_orders: 6 },
  ];

  const chartRows = fillMissingHistoryDates(rows, "2026-04-30", "2026-05-04");

  assert.deepEqual(chartRows.map(row => row.date), [
    "2026-04-30",
    "2026-05-01",
    "2026-05-02",
    "2026-05-03",
    "2026-05-04",
  ]);
  assert.deepEqual(chartRows[0], { date: "2026-04-30" });
  assert.deepEqual(chartRows[2], { date: "2026-05-02" });
  assert.deepEqual(chartRows[4], { date: "2026-05-04" });
});

test("shows the requested timeline when no history rows are available", () => {
  assert.deepEqual(
    fillMissingHistoryDates([], "2026-05-01", "2026-05-03"),
    [
      { date: "2026-05-01" },
      { date: "2026-05-02" },
      { date: "2026-05-03" },
    ],
  );
});