import { computed, onBeforeUnmount, onMounted, ref, watch } from "../vendor/vue.esm-browser.prod.js";
import * as echarts from "../vendor/echarts.esm.min.js";
import { cloudCoverCategories } from "./cloud-cover.js";
import {
  buildDailyHistoryChartOption,
  dailyHistoryChartHeight,
  resolveHistoryChartTheme,
  weatherPanels,
} from "./daily-history-chart-options.js";
import { fillMissingHistoryDates } from "./history-date-slots.js";

export default {
  props: {
    rows: { type: Array, required: true },
    from: { type: String, default: "" },
    to: { type: String, default: "" },
  },
  setup(props) {
    const element = ref(null);
    const width = ref(0);
    const chart = ref(null);
    const theme = ref(null);
    const visiblePanels = ref(Object.fromEntries(weatherPanels.map(panel => [panel.key, true])));
    let resizeObserver = null;
    let mediaQuery = null;
    let resizeHandler = null;
    const height = computed(() => dailyHistoryChartHeight(width.value, visiblePanels.value));
    const chartRows = computed(() => fillMissingHistoryDates(
      props.rows, props.from, props.to,
    ));
    const option = computed(() => buildDailyHistoryChartOption(
      chartRows.value,
      width.value,
      theme.value ?? resolveHistoryChartTheme(),
      visiblePanels.value,
    ));
    const cloudLegend = computed(() => {
      const colors = (theme.value ?? resolveHistoryChartTheme()).cloud;
      return [
        ...cloudCoverCategories.map(category => ({
          ...category,
          swatch: colors[category.color],
        })),
        { label: "Unavailable", swatch: colors.unavailable },
      ];
    });

    function updateTheme() {
      theme.value = resolveHistoryChartTheme();
    }

    function resize() {
      if (!element.value) return;
      width.value = element.value.clientWidth;
      updateTheme();
      chart.value?.resize();
    }

    onMounted(() => {
      chart.value = echarts.init(element.value);
      chart.value.setOption(option.value);
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(resize);
        resizeObserver.observe(element.value);
      } else {
        resizeHandler = resize;
        window.addEventListener("resize", resizeHandler);
      }
      mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
      mediaQuery.addEventListener?.("change", updateTheme);
      resize();
    });

    watch(option, nextOption => {
      chart.value?.setOption(nextOption, { notMerge: true });
    });

    onBeforeUnmount(() => {
      resizeObserver?.disconnect();
      if (resizeHandler) window.removeEventListener("resize", resizeHandler);
      mediaQuery?.removeEventListener?.("change", updateTheme);
      chart.value?.dispose();
      chart.value = null;
    });

    return { element, height, cloudLegend, visiblePanels, weatherPanels };
  },
  template: `
    <div class="daily-history-chart-wrap">
      <fieldset class="weather-panel-toggles">
        <legend>Weather panels</legend>
        <label v-for="panel in weatherPanels" :key="panel.key">
          <input type="checkbox" v-model="visiblePanels[panel.key]">
          {{ panel.label }}
        </label>
      </fieldset>
      <div v-if="visiblePanels.cloud" class="cloud-legend" aria-label="Cloud cover legend">
        <span v-for="category in cloudLegend" :key="category.label">
          <i class="cloud-swatch" :style="{ backgroundColor: category.swatch }" aria-hidden="true"></i>
          {{ category.label }}<template v-if="category.range"> ({{ category.range }})</template>
        </span>
      </div>
      <div ref="element" class="daily-history-chart" :style="{ height: height + 'px' }" role="img"
           aria-label="Daily predicted and actual orders, temperature range and mean, precipitation, sunshine, and cloud cover"></div>
    </div>`,
};
