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
      const bounds = { left: 60, right: 744, top: 16, bottom: 208 };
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
        date: this.formatDate(this.rows[index].date),
        weekday: this.weekday(this.rows[index].date),
        anchor: lastIndex === 0 ? "middle" : index === 0 ? "start" : index === lastIndex ? "end" : "middle",
      }));
      const step = this.rows.length > 1
        ? (bounds.right - bounds.left) / lastIndex
        : 14;
      const weekendBands = this.rows.flatMap((row, index) => {
        const day = utcDate(row.date).getUTCDay();
        if (day !== 0 && day !== 6) return [];
        const x = xFor(index);
        return [{
          x: Math.max(bounds.left, x - step / 2),
          width: Math.min(bounds.right, x + step / 2) - Math.max(bounds.left, x - step / 2),
        }];
      });
      const yTicks = Array.from({ length: 5 }, (_, index) => ({
        value: maxOrders * (4 - index) / 4,
        y: bounds.top + index * (bounds.bottom - bounds.top) / 4,
      }));
      const temperatures = this.rows
        .map(row => row.mean_temp)
        .filter(Number.isFinite);
      let temperatureSeries = null;
      let temperatureTicks = [];
      if (temperatures.length) {
        let minTemperature = Math.floor(Math.min(...temperatures));
        let maxTemperature = Math.ceil(Math.max(...temperatures));
        if (minTemperature === maxTemperature) {
          minTemperature -= 1;
          maxTemperature += 1;
        }
        const yForTemperature = value => bounds.bottom
          - (value - minTemperature) / (maxTemperature - minTemperature)
            * (bounds.bottom - bounds.top);
        let drawing = false;
        let path = "";
        const points = [];
        this.rows.forEach((row, index) => {
          if (!Number.isFinite(row.mean_temp)) {
            drawing = false;
            return;
          }
          const point = {
            x: xFor(index), y: yForTemperature(row.mean_temp),
            value: row.mean_temp, date: row.date,
          };
          path += `${drawing ? "L" : "M"}${point.x.toFixed(2)},${point.y.toFixed(2)} `;
          drawing = true;
          points.push(point);
        });
        temperatureSeries = {
          field: "mean_temp", label: "Temperature",
          className: "trend-temperature", path, points,
        };
        temperatureTicks = Array.from({ length: 5 }, (_, index) => ({
          value: maxTemperature - index * (maxTemperature - minTemperature) / 4,
          y: bounds.top + index * (bounds.bottom - bounds.top) / 4,
        }));
      }
      return {
        ...bounds, series, xTicks, yTicks, weekendBands,
        temperatureSeries, temperatureTicks,
      };
    },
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
    weatherImpact() {
      const groups = new Map();
      let totalOrders = 0;
      let totalDays = 0;
      this.rows.forEach(row => {
        if (row.actual_orders == null) return;
        const label = this.weatherDescription(row).label;
        const actualOrders = Number(row.actual_orders);
        if (label === "Weather unavailable" || !Number.isFinite(actualOrders)) return;
        const group = groups.get(label) ?? { label, orders: 0, days: 0 };
        group.orders += actualOrders;
        group.days += 1;
        groups.set(label, group);
        totalOrders += actualOrders;
        totalDays += 1;
      });
      if (!totalDays) return null;

      const overallAverage = totalOrders / totalDays;
      const conditions = [...groups.values()].map(group => {
        const average = group.orders / group.days;
        const differencePercent = overallAverage > 0
          ? (average - overallAverage) / overallAverage * 100
          : null;
        const differenceLabel = differencePercent == null
          ? "Overall average is zero"
          : Math.abs(differencePercent) < 0.05
            ? "At overall average"
            : `${differencePercent > 0 ? "+" : "-"}${this.percent(Math.abs(differencePercent))} vs average`;
        return { ...group, average, differencePercent, differenceLabel };
      }).sort((left, right) => left.average - right.average);
      const maximumAverage = Math.max(...conditions.map(condition => condition.average));
      return {
        overallAverage,
        totalDays,
        conditions: conditions.map(condition => ({
          ...condition,
          barPercent: maximumAverage > 0 ? condition.average / maximumAverage * 100 : 0,
        })),
      };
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
        <figcaption>Orders and weather by day</figcaption>
        <div class="trend-legend" aria-label="Chart legend">
          <span><i class="trend-swatch predicted" aria-hidden="true"></i>Predicted</span>
          <span><i class="trend-swatch actual" aria-hidden="true"></i>Actual</span>
          <span v-if="trendChart.temperatureSeries">
            <i class="trend-swatch temperature" aria-hidden="true"></i>Mean temperature
          </span>
          <span><i class="trend-swatch weekend" aria-hidden="true"></i>Weekend</span>
        </div>
        <div class="trend-chart-scroll">
          <svg class="trend-chart" viewBox="0 0 800 250" role="img"
               aria-label="Predicted and actual daily orders, mean temperature, and weekday">
            <title>Daily orders and mean temperature by weekday</title>
            <text x="7" y="14" class="trend-axis">Orders</text>
            <text v-if="trendChart.temperatureSeries" x="792" y="14"
                  class="trend-axis" text-anchor="end">°C</text>
            <g>
              <rect v-for="(band, index) in trendChart.weekendBands"
                    :key="'weekend-' + index" class="trend-weekend-band"
                    :x="band.x" :y="trendChart.top" :width="band.width"
                    :height="trendChart.bottom - trendChart.top"></rect>
              <line v-for="tick in trendChart.yTicks" :key="tick.value"
                    class="trend-grid" :x1="trendChart.left" :x2="trendChart.right"
                    :y1="tick.y" :y2="tick.y"></line>
              <text v-for="tick in trendChart.yTicks" :key="'label-' + tick.value"
                    class="trend-axis" :x="trendChart.left - 10" :y="tick.y + 4"
                    text-anchor="end">{{ units(tick.value) }}</text>
              <text v-for="tick in trendChart.temperatureTicks"
                    :key="'temperature-' + tick.value" class="trend-axis"
                    :x="trendChart.right + 8" :y="tick.y + 4">
                {{ temperature(tick.value) }}
              </text>
              <g v-for="tick in trendChart.xTicks" :key="tick.date">
                <text class="trend-axis trend-weekday" :x="tick.x" y="224"
                      :text-anchor="tick.anchor">{{ tick.weekday }}</text>
                <text class="trend-axis" :x="tick.x" y="241"
                      :text-anchor="tick.anchor">{{ tick.date }}</text>
              </g>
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
            <g v-if="trendChart.temperatureSeries">
              <path v-if="trendChart.temperatureSeries.points.length > 1"
                    class="trend-line trend-temperature"
                    :d="trendChart.temperatureSeries.path"></path>
              <circle v-for="point in trendChart.temperatureSeries.points"
                      :key="'temperature-' + point.date"
                      class="trend-point trend-temperature"
                      :cx="point.x" :cy="point.y" r="3.5">
                <title>{{ formatDate(point.date) }}: mean temperature {{ temperature(point.value) }}</title>
              </circle>
            </g>
          </svg>
        </div>
      </figure>
      <div v-if="weatherImpact" class="weather-impact" aria-labelledby="weather-impact-title">
        <h3 id="weather-impact-title">Actual orders by weather</h3>
        <p class="weather-impact-note">
          Average orders per day by condition, compared with the
          {{ units(weatherImpact.overallAverage) }} overall average across
          {{ weatherImpact.totalDays }} days with weather data. This shows an
          association, not proof that weather caused a change.
        </p>
        <ul class="weather-impact-list">
          <li v-for="condition in weatherImpact.conditions" :key="condition.label"
              class="weather-impact-row">
            <div class="weather-impact-label">
              <strong>{{ condition.label }}</strong>
              <span>{{ condition.days }} {{ condition.days === 1 ? "day" : "days" }}</span>
            </div>
            <div class="weather-impact-track" aria-hidden="true">
              <i :style="{ '--bar-width': condition.barPercent + '%' }"></i>
            </div>
            <div class="weather-impact-values">
              <strong>{{ units(condition.average) }} orders/day</strong>
              <span :class="{
                'weather-impact-above': condition.differencePercent >= 0.05,
                'weather-impact-below': condition.differencePercent <= -0.05,
              }">{{ condition.differenceLabel }}</span>
            </div>
          </li>
        </ul>
      </div>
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
