import { units, weatherDescription } from "../format.js";
import WeatherIcon from "./weather-icon.js";

const weekdayFormatter = new Intl.DateTimeFormat("en-GB", {
  weekday: "short", timeZone: "UTC",
});
const shortDateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", timeZone: "UTC",
});

function utcDate(value) {
  return new Date(value + "T00:00:00Z");
}

function localDateKey(timestamp) {
  const date = new Date(timestamp);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function sumField(rows, field) {
  if (!rows.length || rows.some(row => row[field] == null)) return null;
  return rows.reduce((sum, row) => sum + row[field], 0);
}

export default {
  components: { WeatherIcon },
  props: ["live", "now", "selectedRestaurantId"],
  computed: {
    days() {
      const outlook = this.live?.outlook;
      const predictions = (outlook?.predictions ?? []).filter(row => (
        !this.selectedRestaurantId
        || String(row.restaurant_id) === this.selectedRestaurantId
      ));
      return Object.keys(outlook?.days ?? {}).sort().slice(0, 7).map(date => {
        const dayPredictions = predictions.filter(row => row.date === date);
        return {
          date,
          weather: outlook.days[date],
          weatherSummary: weatherDescription(outlook.days[date]),
          predicted_orders: sumField(dayPredictions, "predicted_orders"),
        };
      });
    },
    todayDate() {
      const dates = Object.keys(this.live?.outlook?.days ?? {}).sort();
      return dates.find(day => day >= localDateKey(this.now)) ?? dates[0] ?? "";
    },
    maxOrders() {
      return Math.max(0, ...this.days.map(day => day.predicted_orders ?? 0));
    },
    totalOrders() {
      return this.days.length === 7 ? sumField(this.days, "predicted_orders") : null;
    },
    busiestDate() {
      return this.totalOrders != null && this.maxOrders > 0
        ? this.days.find(day => day.predicted_orders === this.maxOrders)?.date ?? ""
        : "";
    },
  },
  methods: {
    units,
    weekday(value) { return weekdayFormatter.format(utcDate(value)); },
    shortDate(value) { return shortDateFormatter.format(utcDate(value)); },
    celsius(value) { return units(value, "\u00B0C"); },
    precipitation(value) {
      const amount = Number(value);
      return Number.isFinite(amount) && amount > 0
        ? `${units(amount, " mm")} rain`
        : "";
    },
    barPercent(value) {
      return this.maxOrders ? Math.max(0, value / this.maxOrders * 100) : 0;
    },
  },
  template: `
    <section class="week-section" aria-labelledby="outlook-title">
      <h2 id="outlook-title" class="week-title">
        <template v-if="totalOrders != null">
          {{ units(totalOrders) }} orders expected this week
        </template>
        <template v-else>Orders expected this week</template>
      </h2>
      <p v-if="!days.length" class="empty">Waiting for the seven-day weather forecast.</p>
      <p v-else-if="totalOrders == null" class="empty">
        A weekly total is unavailable until all seven daily predictions are ready.
      </p>
      <div v-else class="week-scroll">
        <ol class="week-grid" aria-label="Daily order and weather forecasts">
          <li v-for="day in days" :key="day.date" class="week-day"
              :class="{ busiest: day.date === busiestDate, today: day.date === todayDate }">
            <div class="day-label">
              <span class="day-date">{{ weekday(day.date) }} {{ shortDate(day.date) }}</span>
              <span class="flag" v-if="day.date === busiestDate">Busiest</span>
            </div>
            <strong class="day-orders">{{ units(day.predicted_orders) }}</strong>
            <div class="order-bar" aria-hidden="true">
              <i :style="{ '--bar-height': barPercent(day.predicted_orders) + '%' }"></i>
            </div>
            <div class="day-weather">
              <div class="weather-reading">
                <weather-icon :kind="day.weatherSummary.kind"></weather-icon>
                <span>{{ celsius(day.weather.max_temp) }}</span>
              </div>
              <span v-if="precipitation(day.weather.precipitation)" class="rain-note">
                {{ precipitation(day.weather.precipitation) }}
              </span>
            </div>
          </li>
        </ol>
      </div>
    </section>`,
};
