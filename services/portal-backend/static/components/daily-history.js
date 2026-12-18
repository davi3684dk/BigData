import { computed, ref, watch } from "../vendor/vue.esm-browser.prod.js";
import { usePolling } from "../polling.js";
import { units, weatherDescription } from "../format.js";
import WeatherIcon from "./weather-icon.js";
import DailyHistoryChart from "./daily-history-chart.js";

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", timeZone: "UTC",
});
const weekdayFormatter = new Intl.DateTimeFormat("en-GB", {
  weekday: "short", timeZone: "UTC",
});
const LARGE_UNDERPREDICTION_MIN_ORDERS = 5;
const LARGE_UNDERPREDICTION_MIN_SHARE = 0.25;
const percentFormatter = new Intl.NumberFormat("en-GB", {
  minimumFractionDigits: 1, maximumFractionDigits: 1,
});
const presets = [
  { days: 7, label: "7 days" },
  { days: 14, label: "14 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
];

function shiftDate(value, offset) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + offset)).toISOString().slice(0, 10);
}

function localDateKey(timestamp) {
  const date = new Date(timestamp ?? Date.now());
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function utcDate(value) {
  return new Date(value + "T00:00:00Z");
}

export default {
  components: { WeatherIcon, DailyHistoryChart },
  props: ["live", "now", "selectedRestaurantId", "debug"],
  setup(props) {
    const from = ref("");
    const to = ref("");
    const latestRequest = ref(true);
    const activePreset = ref(14);
    const forecastTarget = computed(() => {
      const dates = Object.keys(props.live?.outlook?.days ?? {}).sort();
      if (!dates.length) return "";
      return dates.find(day => day >= localDateKey(props.now)) ?? dates[0];
    });
    const url = computed(() => {
      const restaurant = props.selectedRestaurantId
        ? "&restaurant_id=" + encodeURIComponent(props.selectedRestaurantId)
        : "";
      const debug = props.debug ? "&debug=1" : "";
      if (latestRequest.value) {
        return "/api/history?latest=" + (activePreset.value ?? 14) + restaurant + debug;
      }
      if (!from.value || !to.value) return null;
      const start = from.value <= to.value ? from.value : to.value;
      const end = from.value <= to.value ? to.value : from.value;
      return "/api/history?from=" + encodeURIComponent(start)
        + "&to=" + encodeURIComponent(end) + restaurant + debug;
    });
    const { data: history, failed, errorMessage, retry } = usePolling(url, 60000, {
      stopWhen: () => !latestRequest.value,
      timeoutMilliseconds: 30000,
    });
    watch(forecastTarget, target => {
      const days = activePreset.value ?? (latestRequest.value ? 14 : null);
      if (target && days) {
        to.value = target;
        from.value = shiftDate(target, 1 - days);
      }
    }, { immediate: true });
    watch(history, snapshot => {
      if (latestRequest.value && snapshot?.from && snapshot?.to) {
        from.value = snapshot.from;
        to.value = snapshot.to;
      }
    });

    return {
      from, to, latestRequest, activePreset, forecastTarget,
      history, failed, errorMessage, retry, presets,
    };
  },
  computed: {
    rows() { return this.history?.days ?? []; },
    availableTo() { return this.history?.available_to ?? ""; },
    rangeAnchor() { return this.forecastTarget || this.availableTo; },
    maxDate() { return this.rangeAnchor || undefined; },
    completedRows() {
      return this.rows.filter(row => row.actual_orders != null && row.predicted_orders != null);
    },
    errorRows() {
      return this.completedRows.filter(row => row.actual_orders > 0);
    },
    averageError() {
      if (!this.errorRows.length) return null;
      return this.errorRows.reduce((total, row) => (
        total + Math.abs(row.actual_orders - row.predicted_orders) / row.actual_orders * 100
      ), 0) / this.errorRows.length;
    },
    netDifference() {
      if (!this.completedRows.length) return null;
      return this.completedRows.reduce(
        (total, row) => total + row.actual_orders - row.predicted_orders, 0,
      );
    },
    zeroOrderDays() {
      return this.completedRows.filter(row => row.actual_orders === 0).length;
    },
    summary() {
      if (!this.history) return "";
      if (!this.completedRows.length) {
        return this.rows.length
          ? `${this.rows.length} forecasts found; actual order data is not available yet.`
          : "";
      }
      const error = this.averageError == null ? "-" : this.percent(this.averageError);
      const zeroNote = this.zeroOrderDays
        ? ` Average error excludes ${this.zeroOrderDays} zero-order ${this.zeroOrderDays === 1 ? "day" : "days"}.`
        : "";
      const direction = this.netDifference > 0
        ? `${units(this.netDifference)} more orders arrived than predicted overall.`
        : this.netDifference < 0
          ? `${units(Math.abs(this.netDifference))} fewer orders arrived than predicted overall.`
          : "Actual orders matched predictions overall.";
      return `Across ${this.completedRows.length} days, average prediction error was ${error}. ${direction}${zeroNote}`;
    },
    status() {
      if (this.failed) return "Could not load past forecasts for this date range.";
      if (!this.from || !this.to) return "Choose a from and to date.";
      if (!this.history) return "Loading past forecasts...";
      if (!this.rows.length) return "No completed forecasts in this range.";
      return "";
    },
  },
  methods: {
    units,
    formatDate(value) {
      const date = utcDate(value);
      return `${weekdayFormatter.format(date)} ${dateFormatter.format(date)}`;
    },
    weatherDescription,
    temperature(value) { return units(value, "\u00B0C"); },
    difference(row) {
      if (row.actual_orders == null || row.predicted_orders == null) return null;
      return row.actual_orders - row.predicted_orders;
    },
    signed(value) {
      if (value == null) return "-";
      return value > 0 ? "+" + units(value) : value < 0 ? "-" + units(Math.abs(value)) : "0";
    },
    significantUnderprediction(row) {
      const difference = this.difference(row);
      return difference != null
        && row.actual_orders > 0
        && difference > LARGE_UNDERPREDICTION_MIN_ORDERS
        && difference / row.actual_orders > LARGE_UNDERPREDICTION_MIN_SHARE;
    },
    percent(value) { return percentFormatter.format(value) + "%"; },
    presetStart(days) {
      if (!this.rangeAnchor) return "";
      return shiftDate(this.rangeAnchor, 1 - days);
    },
    presetActive(days) { return this.activePreset === days; },
    selectRange() {
      this.latestRequest = false;
      this.activePreset = null;
    },
    setPreset(days) {
      if (!this.rangeAnchor) return;
      this.latestRequest = false;
      this.activePreset = days;
      this.to = this.rangeAnchor;
      this.from = this.presetStart(days);
    },
  },
  template: `
    <section class="past-section" aria-labelledby="past-title">
      <div class="section-head">
        <h2 id="past-title">Past forecasts</h2>
      </div>
      <div class="filters">
        <label>From<input type="date" v-model="from" :max="maxDate" @change="selectRange"></label>
        <label>To<input type="date" v-model="to" :max="maxDate" @change="selectRange"></label>
        <div class="presets" role="group" aria-label="Quick ranges">
          <button v-for="preset in presets" :key="preset.days" type="button"
                  :aria-pressed="presetActive(preset.days)" @click="setPreset(preset.days)">
            {{ preset.label }}
          </button>
        </div>
      </div>
      <p v-if="rangeDescription" class="range-note" role="status">{{ rangeDescription }}</p>
      <p v-if="summary" class="summary" aria-live="polite">{{ summary }}</p>
      <figure v-if="history && from && to" class="order-trend">
        <figcaption>Predicted orders compared with actual orders</figcaption>
        <div class="trend-legend" aria-label="Chart legend">
          <span><i class="trend-swatch predicted" aria-hidden="true"></i>Predicted</span>
          <span><i class="trend-swatch actual" aria-hidden="true"></i>Actual</span>
          <span><i class="trend-swatch weekend" aria-hidden="true"></i>Weekend</span>
        </div>
        <daily-history-chart :rows="rows" :from="from" :to="to"></daily-history-chart>
      </figure>
      <div class="table-wrap">
        <table v-if="rows.length" aria-label="Past forecasts and actual orders">
          <thead>
            <tr>
              <th scope="col">Date</th><th scope="col">Weather</th>
              <th scope="col">Predicted</th><th scope="col">Actual</th>
              <th scope="col">Difference</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.date">
              <td data-l="Date">{{ formatDate(row.date) }}</td>
              <td data-l="Weather" :title="weatherDescription(row).label">
                <span class="history-weather">
                  <weather-icon :kind="weatherDescription(row).kind"></weather-icon>
                  {{ weatherDescription(row).label }}, {{ temperature(row.max_temp) }}
                </span>
              </td>
              <td data-l="Predicted">{{ units(row.predicted_orders) }}</td>
              <td data-l="Actual">{{ units(row.actual_orders) }}</td>
              <td data-l="Difference" class="difference"
                  :class="{ alertDifference: significantUnderprediction(row) }">
                {{ signed(difference(row)) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="empty" role="status">{{ status }}</p>
      <details v-if="debug && failed" class="kafka-debug history-debug">
        <summary>History request diagnostics</summary>
        <pre>{{ errorMessage }}</pre>
      </details>
      <button v-if="failed" type="button" @click="retry">Retry history</button>
    </section>`,
};
