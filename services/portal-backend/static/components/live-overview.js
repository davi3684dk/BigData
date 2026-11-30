import { money, units } from "../format.js";

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  weekday: "long", day: "numeric", month: "long", year: "numeric",
});

function formatObservationDate(value) {
  const [day, month, year] = value.split(" ")[0].split("/").map(Number);
  return day && month && year ? dateFormatter.format(new Date(year, month - 1, day)) : value;
}

function formatTargetDate(value) {
  const [year, month, day] = value.split("-").map(Number);
  return year && month && day ? dateFormatter.format(new Date(year, month - 1, day)) : value;
}

export default {
  props: ["live", "failed", "checked"],
  methods: {
    money, units, formatObservationDate, formatTargetDate,
    celsius(value) { return units(value, " \u00B0C"); },
  },
  computed: {
    status() {
      if (this.failed) return "Live update unavailable · retrying";
      if (this.live?.enabled === false) return "History-only mode";
      return this.checked ? "Checked " + this.checked + " · every 10 seconds" : "Checking for updates…";
    },
  },
  template: `
    <section aria-labelledby="live-title">
      <div class="heading">
        <h2 id="live-title">Live overview</h2>
        <small role="status">{{ status }}</small>
      </div>
      <div class="cards">
        <article class="weather">
          <h3>Current conditions · London</h3>
          <p v-if="live?.weather" class="live-date">{{ formatObservationDate(live.weather.date) }}</p>
          <p v-if="live?.weather" class="metric">{{ celsius(live.weather.mean_temp) }}</p>
          <div v-if="live?.weather" class="weather-details">
            <p v-if="live.weather.max_temp != null">High {{ celsius(live.weather.max_temp) }}</p>
            <p v-if="live.weather.min_temp != null">Low {{ celsius(live.weather.min_temp) }}</p>
            <p v-if="live.weather.precipitation != null">{{ units(live.weather.precipitation, " mm") }} rain</p>
          </div>
          <p v-else-if="live?.enabled === false">Live weather is off.</p>
          <p v-else-if="failed">Observation unavailable.</p>
          <p v-else>Waiting for a weather observation.</p>
        </article>
        <article class="forecast">
          <h3>Restaurant forecast</h3>
          <p v-if="live?.prediction" class="live-date">
            Restaurant {{ live.prediction.restaurant_id }} · {{ formatTargetDate(live.prediction.date) }}
          </p>
          <template v-if="live?.prediction">
            <p class="metric">{{ units(live.prediction.predicted_orders, " orders") }}</p>
            <p class="secondary-metric">Expected revenue <strong>{{ money(live.prediction.predicted_revenue) }}</strong></p>
            <p class="prediction-weather">
              <template v-if="live.prediction.temperature != null || live.prediction.precipitation != null">
                Forecast weather:
                <span v-if="live.prediction.temperature != null">{{ celsius(live.prediction.temperature) }}</span>
                <span v-if="live.prediction.precipitation != null"> · {{ units(live.prediction.precipitation, " mm") }} rain</span>
              </template>
              <template v-else>Forecast weather unavailable.</template>
            </p>
          </template>
          <p v-else-if="live?.enabled === false">Live predictions are off.</p>
          <p v-else-if="failed">Prediction unavailable.</p>
          <p v-else>Waiting for an order prediction.</p>
        </article>
      </div>
    </section>`,
};
