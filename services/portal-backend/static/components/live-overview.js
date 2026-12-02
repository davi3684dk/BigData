import { age, units, weatherDescription } from "../format.js";
import WeatherIcon from "./weather-icon.js";

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
});

function localDateKey(timestamp) {
  const date = new Date(timestamp);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function formatForecastDate(value) {
  return value ? dateFormatter.format(new Date(value + "T00:00:00Z")) : "";
}

export default {
  components: { WeatherIcon },
  props: ["live", "failed", "checked", "now", "selectedRestaurantId"],
  computed: {
    forecastDate() {
      const dates = Object.keys(this.live?.outlook?.days ?? {}).sort();
      if (!dates.length) return "";
      return dates.find(day => day >= localDateKey(this.now)) ?? dates[0];
    },
    weather() {
      return this.live?.outlook?.days?.[this.forecastDate] ?? null;
    },
    weatherSummary() {
      return weatherDescription(this.weather);
    },
    predictions() {
      return (this.live?.outlook?.predictions ?? [])
        .filter(row => row.date === this.forecastDate
          && (!this.selectedRestaurantId
            || String(row.restaurant_id) === this.selectedRestaurantId));
    },
    predictedOrders() {
      if (!this.predictions.length) return null;
      return this.predictions.reduce((sum, row) => sum + (row.predicted_orders ?? 0), 0);
    },
    latestPrediction() {
      return this.predictions.reduce((latest, row) => (
        !latest || row.predicted_at > latest.predicted_at ? row : latest
      ), null);
    },
    updateTimestamp() {
      return this.latestPrediction?.predicted_at ?? this.live?.outlook?.issued_at;
    },
    forecastLabel() {
      return formatForecastDate(this.forecastDate);
    },
  },
  methods: {
    age,
    units,
    celsius(value) { return units(value, " \u00B0C"); },
  },
  template: `
    <section class="today" aria-labelledby="today-title">
      <div class="section-head">
        <div>
          <h2 id="today-title">Today's forecast</h2>
          <p v-if="forecastDate" class="muted">{{ forecastLabel }}</p>
        </div>
        <div class="update-status">
          <p v-if="updateTimestamp" class="muted" role="status">
            Last updated {{ age(updateTimestamp, now) }}
          </p>
          <p v-if="failed" class="muted" role="status">Live connection unavailable · retrying</p>
          <p v-else-if="checked" class="muted">Checked {{ checked }}</p>
        </div>
      </div>
      <div v-if="weather || predictedOrders != null" class="today-content">
        <div class="today-orders">
          <p class="big-label">Expected orders</p>
          <p class="big-number">{{ units(predictedOrders) }}</p>
        </div>
        <div v-if="weather" class="today-weather">
          <div class="weather-reading">
            <weather-icon :kind="weatherSummary.kind"></weather-icon>
            <span>{{ celsius(weather.mean_temp) }}</span>
          </div>
          <p>{{ weatherSummary.label }}</p>
          <p v-if="weather.precipitation != null" class="muted">
            {{ units(weather.precipitation, " mm") }} precipitation
          </p>
        </div>
        <p v-else class="muted">Weather forecast unavailable.</p>
      </div>
      <p v-else-if="failed" class="empty">Live forecast unavailable. Retrying…</p>
      <p v-else class="empty">Waiting for today's forecast.</p>
    </section>`,
};
