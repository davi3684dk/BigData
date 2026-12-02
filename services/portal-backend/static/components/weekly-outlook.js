import { age, money, units, weatherDescription } from "../format.js";
import WeatherIcon from "./weather-icon.js";

const weekdayFormatter = new Intl.DateTimeFormat("en-GB", {
  weekday: "short", timeZone: "UTC",
});
const shortDateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", timeZone: "UTC",
});
const yearFormatter = new Intl.DateTimeFormat("en-GB", {
  year: "numeric", timeZone: "UTC",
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
        const timestamps = dayPredictions.map(row => row.predicted_at).filter(Boolean).sort();
        return {
          date,
          weather: outlook.days[date],
          weatherSummary: weatherDescription(outlook.days[date]),
          predicted_orders: sumField(dayPredictions, "predicted_orders"),
          predicted_revenue: sumField(dayPredictions, "predicted_revenue"),
          predicted_at: timestamps[timestamps.length - 1] ?? null,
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
    totalRevenue() {
      return this.days.length === 7 ? sumField(this.days, "predicted_revenue") : null;
    },
    dateRange() {
      if (!this.days.length) return "";
      const first = utcDate(this.days[0].date);
      const last = utcDate(this.days[this.days.length - 1].date);
      return `${weekdayFormatter.format(first)} ${shortDateFormatter.format(first)} - ${weekdayFormatter.format(last)} ${shortDateFormatter.format(last)} ${yearFormatter.format(last)}`;
    },
    scoredDays() {
      return this.days.filter(day => day.predicted_orders != null).length;
    },
    busiestOrders() {
      return this.maxOrders > 0
        ? this.days.filter(day => day.predicted_orders === this.maxOrders).map(day => day.date)
        : [];
    },
  },
  methods: {
    age, money, units,
    celsius(value) { return units(value, "\u00B0C"); },
    weekday(value) { return weekdayFormatter.format(utcDate(value)); },
    shortDate(value) { return shortDateFormatter.format(utcDate(value)); },
    barPercent(value) {
      return this.maxOrders ? Math.max(0, value / this.maxOrders * 100) : 0;
    },
  },
  template: `
    <section class="week-section" aria-labelledby="outlook-title">
      <div class="section-head">
        <div>
          <h2 id="outlook-title">Next 7 days</h2>
          <p v-if="dateRange" class="muted">{{ dateRange }}</p>
        </div>
        <div class="week-totals">
          <div><span class="muted">Orders</span><strong>{{ units(totalOrders) }}</strong></div>
          <div><span class="muted">Revenue</span><strong>{{ money(totalRevenue) }}</strong></div>
        </div>
      </div>
      <p v-if="days.length" class="coverage muted">
        Sales predictions available for {{ scoredDays }} of {{ days.length }} forecast days.
      </p>
      <p v-else class="empty">Waiting for the seven-day weather forecast.</p>
      <ol v-if="days.length" class="week-grid" aria-label="Daily weather and order forecasts">
        <li v-for="day in days" :key="day.date" class="week-day"
            :class="{ peak: busiestOrders.includes(day.date) }">
          <div class="day-label">
            <strong>{{ weekday(day.date) }} {{ shortDate(day.date) }}</strong>
            <span class="flag" v-if="day.date === todayDate">Today</span>
            <span class="flag" v-if="busiestOrders.includes(day.date)">Busiest</span>
          </div>
          <div class="day-weather">
            <div class="weather-reading">
              <weather-icon :kind="day.weatherSummary.kind"></weather-icon>
              <strong>{{ celsius(day.weather.mean_temp) }}</strong>
            </div>
            <span>{{ day.weatherSummary.label }}</span>
          </div>
          <div class="order-bar" aria-hidden="true">
            <i :style="{ '--p': barPercent(day.predicted_orders) + '%' }"></i>
          </div>
          <strong class="day-orders">{{ units(day.predicted_orders) }}</strong>
          <strong class="day-revenue">{{ money(day.predicted_revenue) }}</strong>
          <span v-if="day.predicted_at" class="day-age">
            Predicted {{ age(day.predicted_at, now) }}
          </span>
        </li>
      </ol>
    </section>`,
};
