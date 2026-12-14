import assert from "node:assert/strict";
import test from "node:test";
import LiveOverview from "../static/components/live-overview.js";
import WeeklyOutlook from "../static/components/weekly-outlook.js";

function weatherLine(precipitation) {
  const weather = { mean_temp: 10.8, precipitation, cloud_cover: 4 };
  const context = {
    weather,
    weatherSummary: LiveOverview.computed.weatherSummary.call({ weather }),
    celsius: LiveOverview.methods.celsius,
  };
  return LiveOverview.computed.weatherLine.call(context);
}

test("today's weather line says no rain for zero precipitation", () => {
  assert.equal(weatherLine(0), "10.8°C, partly cloudy, no rain");
});

test("today's weather line only includes positive rainfall", () => {
  assert.equal(weatherLine(2.4), "10.8°C, partly cloudy, 2.4 mm rain");
  assert.equal(weatherLine(null), "10.8°C, partly cloudy");
});

test("today's date uses the requested weekday and short month format", () => {
  assert.equal(
    LiveOverview.computed.forecastLabel.call({ forecastDate: "2018-05-03" }),
    "Thursday 3 May",
  );
});

test("weekly order total sums the seven daily predictions", () => {
  const expectedOrders = [2, 3, 4, 5, 6, 8, 9];
  const outlook = {
    days: Object.fromEntries(Array.from({ length: 7 }, (_, index) => {
      const date = `2026-05-0${index + 1}`;
      return [date, { max_temp: 12 }];
    })),
    predictions: expectedOrders.map((predicted_orders, index) => ({
      date: `2026-05-0${index + 1}`,
      restaurant_id: 1,
      predicted_orders,
    })),
  };
  const days = WeeklyOutlook.computed.days.call({
    live: { outlook },
    selectedRestaurantId: "1",
  });

  assert.equal(
    WeeklyOutlook.computed.totalOrders.call({ days }),
    37,
  );
});