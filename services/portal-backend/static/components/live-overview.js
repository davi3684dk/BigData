import { units, weatherDescription } from "../format.js";
import WeatherIcon from "./weather-icon.js";

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", timeZone: "UTC",
});
const weekdayFormatter = new Intl.DateTimeFormat("en-GB", {
  weekday: "long", timeZone: "UTC",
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
  if (!value) return "";
  const date = new Date(value + "T00:00:00Z");
  return `${weekdayFormatter.format(date)} ${dateFormatter.format(date)}`;
}

export default {
  components: { WeatherIcon },
  props: ["live", "failed", "now", "selectedRestaurantId"],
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
      if (!this.predictions.length
          || this.predictions.some(row => row.predicted_orders == null)) return null;
      return this.predictions.reduce((sum, row) => sum + row.predicted_orders, 0);
    },
    forecastLabel() {
      return formatForecastDate(this.forecastDate);
    },
    weatherLine() {
      if (!this.weather) return "";
      const precipitation = this.weather.precipitation == null
        || this.weather.precipitation === ""
        ? Number.NaN
        : Number(this.weather.precipitation);
      const condition = this.weatherSummary.kind === "rain"
        ? weatherDescription({ ...this.weather, precipitation: 0 }).label
        : this.weatherSummary.label;
      const parts = [
        this.celsius(this.weather.mean_temp),
        condition.toLowerCase(),
      ];
      if (Number.isFinite(precipitation) && precipitation > 0) {
        parts.push(`${units(precipitation, " mm")} rain`);
      } else if (precipitation === 0) {
        parts.push("no rain");
      }
      return parts.join(", ");
    },
  },
  methods: {
    units,
    celsius(value) { return units(value, "\u00B0C"); },
  },
  template: `
    <section class="today" aria-labelledby="today-title">
      <div class="section-head">
        <div>
          <h2 id="today-title">Today</h2>
          <p v-if="forecastDate" class="muted">{{ forecastLabel }}</p>
        </div>
      </div>
      <div v-if="weather || predictedOrders != null" class="today-content">
        <p class="today-hero">
          <strong class="big-number">{{ units(predictedOrders) }}</strong>
          <span>orders expected today</span>
        </p>
        <div v-if="weather" class="today-weather">
          <p class="weather-line">
            <weather-icon :kind="weatherSummary.kind"></weather-icon>
            <span>{{ weatherLine }}</span>
          </p>
        </div>
        <p v-else class="muted">Weather forecast unavailable.</p>
      </div>
      <p v-else-if="failed" class="empty">Live forecast unavailable. Retrying...</p>
      <p v-else class="empty">Waiting for today's forecast.</p>
    </section>`,
};
