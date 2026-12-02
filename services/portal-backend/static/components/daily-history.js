import { computed, ref, watch } from "../vendor/vue.esm-browser.prod.js";
import { usePolling } from "../polling.js";
import { units, weatherDescription } from "../format.js";
import WeatherIcon from "./weather-icon.js";

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});
const weekdayFormatter = new Intl.DateTimeFormat("en-GB", {
  weekday: "long", timeZone: "UTC",
});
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
  components: { WeatherIcon },
  props: ["live", "now", "selectedRestaurantId"],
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
      if (latestRequest.value && forecastTarget.value) {
        const end = forecastTarget.value;
        const start = shiftDate(end, 1 - (activePreset.value ?? 14));
        return "/api/history?from=" + encodeURIComponent(start)
          + "&to=" + encodeURIComponent(end) + restaurant;
      }
      if (latestRequest.value) return "/api/history?latest=14" + restaurant;
      if (!from.value || !to.value) return null;
      const start = from.value <= to.value ? from.value : to.value;
      const end = from.value <= to.value ? to.value : from.value;
      return "/api/history?from=" + encodeURIComponent(start)
        + "&to=" + encodeURIComponent(end) + restaurant;
    });
    const { data: history, failed, retry } = usePolling(url, 60000);
    watch(forecastTarget, target => {
      const days = activePreset.value ?? (latestRequest.value ? 14 : null);
      if (target && days) {
        to.value = target;
        from.value = shiftDate(target, 1 - days);
      }
    }, { immediate: true });
    watch(history, snapshot => {
      if (latestRequest.value && !forecastTarget.value && snapshot?.from && snapshot?.to) {
        from.value = snapshot.from;
        to.value = snapshot.to;
      }
    });

    return {
      from, to, latestRequest, activePreset, forecastTarget,
      history, failed, retry, presets,
    };
  },
  computed: {
    rows() { return this.history?.days ?? []; },
    trendChart() {
      if (!this.rows.length) return null;
      const bounds = { left: 60, right: 784, top: 16, bottom: 208 };
      const maximum = this.rows.reduce((value, row) => Math.max(
        value, row.predicted_orders ?? 0, row.actual_orders ?? 0,
      ), 0);
      const maxOrders = Math.max(4, Math.ceil(maximum / 4) * 4);
      const xFor = index => this.rows.length === 1
        ? (bounds.left + bounds.right) / 2
        : bounds.left + index * (bounds.right - bounds.left) / (this.rows.length - 1);
      const yFor = value => bounds.bottom - value / maxOrders * (bounds.bottom - bounds.top);
      const series = [
        { field: "predicted_orders", label: "Predicted", className: "trend-predicted" },
        { field: "actual_orders", label: "Actual", className: "trend-actual" },
      ].map(item => {
        let drawing = false;
        let path = "";
        const points = [];
        this.rows.forEach((row, index) => {
          const value = row[item.field];
          if (!Number.isFinite(value)) {
            drawing = false;
            return;
          }
          const point = { x: xFor(index), y: yFor(value), value, date: row.date };
          path += `${drawing ? "L" : "M"}${point.x.toFixed(2)},${point.y.toFixed(2)} `;
          drawing = true;
          points.push(point);
        });
        return { ...item, path, points };
      });
      const lastIndex = this.rows.length - 1;
      const xTicks = [...new Set([0, Math.floor(lastIndex / 2), lastIndex])].map(index => ({
        x: xFor(index),
        label: this.formatDate(this.rows[index].date),
        anchor: lastIndex === 0 ? "middle" : index === 0 ? "start" : index === lastIndex ? "end" : "middle",
      }));
      const yTicks = Array.from({ length: 5 }, (_, index) => ({
        value: maxOrders * (4 - index) / 4,
        y: bounds.top + index * (bounds.bottom - bounds.top) / 4,
      }));
      return { ...bounds, series, xTicks, yTicks };
    },
    availableTo() { return this.history?.available_to ?? ""; },
    rangeAnchor() { return this.forecastTarget || this.availableTo; },
    maxDate() { return this.rangeAnchor || undefined; },
    rangeDescription() {
      if (!this.activePreset || !this.rangeAnchor) return "";
      const basis = this.forecastTarget ? "forecast date" : "latest completed day";
      return `Showing ${this.activePreset} days through ${basis} ${this.formatDate(this.rangeAnchor)}.`;
    },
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
      const error = this.averageError == null ? "—" : this.percent(this.averageError);
      const zeroNote = this.zeroOrderDays
        ? ` (${this.zeroOrderDays} zero-order ${this.zeroOrderDays === 1 ? "day" : "days"} left out)`
        : "";
      return `${this.completedRows.length} days. Average error ${error}${zeroNote}. Net ${this.signed(this.netDifference)} orders.`;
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
    formatDate(value) { return dateFormatter.format(utcDate(value)); },
    weekday(value) { return weekdayFormatter.format(utcDate(value)); },
    weatherDescription,
    temperature(value) { return units(value, "\u00B0C"); },
    difference(row) {
      if (row.actual_orders == null || row.predicted_orders == null) return null;
      return row.actual_orders - row.predicted_orders;
    },
    signed(value) {
      if (value == null) return "—";
      return value > 0 ? "+" + units(value) : value < 0 ? "-" + units(Math.abs(value)) : "0";
    },
    errorPercent(row) {
      const difference = this.difference(row);
      if (difference == null || row.actual_orders === 0) return null;
      return Math.abs(difference) / row.actual_orders * 100;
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
      <figure v-if="trendChart" class="order-trend">
        <figcaption>Predicted and actual orders</figcaption>
        <div class="trend-legend" aria-label="Chart legend">
          <span><i class="trend-swatch predicted" aria-hidden="true"></i>Predicted</span>
          <span><i class="trend-swatch actual" aria-hidden="true"></i>Actual</span>
        </div>
        <div class="trend-chart-scroll">
          <svg class="trend-chart" viewBox="0 0 800 250" role="img"
               aria-label="Predicted and actual order counts by date">
            <title>Predicted and actual order counts by date</title>
            <text x="8" y="14" class="trend-axis">Orders</text>
            <g>
              <line v-for="tick in trendChart.yTicks" :key="tick.value"
                    class="trend-grid" :x1="trendChart.left" :x2="trendChart.right"
                    :y1="tick.y" :y2="tick.y"></line>
              <text v-for="tick in trendChart.yTicks" :key="'label-' + tick.value"
                    class="trend-axis" :x="trendChart.left - 10" :y="tick.y + 4"
                    text-anchor="end">{{ units(tick.value) }}</text>
              <text v-for="tick in trendChart.xTicks" :key="tick.label"
                    class="trend-axis" :x="tick.x" y="238" :text-anchor="tick.anchor">
                {{ tick.label }}
              </text>
            </g>
            <g v-for="series in trendChart.series" :key="series.field">
              <path v-if="series.points.length > 1" class="trend-line"
                    :class="series.className" :d="series.path"></path>
              <circle v-for="point in series.points"
                      :key="series.field + '-' + point.date"
                      class="trend-point" :class="series.className"
                      :cx="point.x" :cy="point.y" r="3.5">
                <title>{{ formatDate(point.date) }}: {{ series.label }} {{ units(point.value) }} orders</title>
              </circle>
            </g>
          </svg>
        </div>
      </figure>
      <div class="table-wrap">
        <table v-if="rows.length" aria-label="Past forecasts and actual orders">
          <thead>
            <tr>
              <th scope="col">Date</th><th scope="col">Day</th><th scope="col">Weather</th>
              <th scope="col">Actual</th><th scope="col">Predicted</th>
              <th scope="col">Difference</th><th scope="col">Error %</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.date">
              <td data-l="Date">{{ formatDate(row.date) }}</td>
              <td data-l="Day">{{ weekday(row.date) }}</td>
              <td data-l="Weather">
                <span class="history-weather">
                  <weather-icon :kind="weatherDescription(row).kind"></weather-icon>
                  {{ weatherDescription(row).label }}
                  <template v-if="row.mean_temp != null">, {{ temperature(row.mean_temp) }}</template>
                </span>
              </td>
              <td data-l="Actual">{{ units(row.actual_orders) }}</td>
              <td data-l="Predicted">{{ units(row.predicted_orders) }}</td>
              <td data-l="Difference" class="difference">{{ signed(difference(row)) }}</td>
              <td data-l="Error %" :class="{ highError: errorPercent(row) >= 20 }">
                {{ errorPercent(row) == null ? "—" : percent(errorPercent(row)) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="empty" role="status">{{ status }}</p>
      <button v-if="failed" type="button" @click="retry">Retry history</button>
    </section>`,
};
