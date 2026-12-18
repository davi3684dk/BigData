import * as echarts from "../vendor/echarts.esm.min.js";
import { cloudCoverCategories, cloudCoverCategory } from "./cloud-cover.js";
import { fillMissingHistoryDates } from "./history-date-slots.js";

const ordersPanel = { key: "orders", height: 208, narrowHeight: 174 };
export const weatherPanels = [
  { key: "temperature", label: "Temperature", height: 72, narrowHeight: 62 },
  { key: "precipitation", label: "Precipitation", height: 68, narrowHeight: 58 },
  { key: "sunshine", label: "Sunshine", height: 68, narrowHeight: 58 },
  { key: "cloud", label: "Cloud cover", height: 60, narrowHeight: 54 },
];
const panelGap = 8;
const chartTop = 10;
const chartBottom = 28;
const allWeatherPanelsVisible = Object.fromEntries(weatherPanels.map(panel => [panel.key, true]));
const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});
const shortDateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", timeZone: "UTC",
});
const numberFormatter = new Intl.NumberFormat("en-GB", {
  maximumFractionDigits: 1,
});

const THEME = {
  cssVariables: {
    predicted: "--accent",
    actual: "--actual",
    weekend: "--weekend",
    grid: "--line",
    text: "--mute",
    tooltipBackground: "--paper",
    tooltipText: "--ink",
    temperatureRange: "--chart-temperature-range",
    temperatureMean: "--chart-temperature-mean",
    precipitation: "--chart-precipitation",
    sunshine: "--chart-sunshine",
    cloudClear: "--chart-cloud-clear",
    cloudMostlyClear: "--chart-cloud-mostly-clear",
    cloudPartlyCloudy: "--chart-cloud-partly-cloudy",
    cloudMostlyCloudy: "--chart-cloud-mostly-cloudy",
    cloudOvercast: "--chart-cloud-overcast",
    cloudUnavailable: "--chart-cloud-unavailable",
  },
};

function finiteValue(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function themeColor(style, variable) {
  return style?.getPropertyValue(variable).trim() || "currentColor";
}

export function resolveHistoryChartTheme() {
  const style = getComputedStyle(document.documentElement);
  const color = variable => themeColor(style, THEME.cssVariables[variable]);
  return {
    predicted: color("predicted"),
    actual: color("actual"),
    weekend: color("weekend"),
    grid: color("grid"),
    text: color("text"),
    tooltipBackground: color("tooltipBackground"),
    tooltipText: color("tooltipText"),
    temperatureRange: color("temperatureRange"),
    temperatureMean: color("temperatureMean"),
    precipitation: color("precipitation"),
    sunshine: color("sunshine"),
    cloud: {
      clear: color("cloudClear"),
      mostlyClear: color("cloudMostlyClear"),
      partlyCloudy: color("cloudPartlyCloudy"),
      mostlyCloudy: color("cloudMostlyCloudy"),
      overcast: color("cloudOvercast"),
      unavailable: color("cloudUnavailable"),
    },
  };
}

export function dailyHistoryChartHeight(width, visiblePanels = allWeatherPanelsVisible) {
  const narrow = width > 0 && width < 560;
  const activePanels = [ordersPanel, ...weatherPanels.filter(panel => visiblePanels[panel.key])];
  return chartTop + chartBottom
    + activePanels.reduce((total, panel) => total + (narrow ? panel.narrowHeight : panel.height), 0)
    + panelGap * (activePanels.length - 1);
}

function isWeekend(date) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

function weekendSeries(rows, axisIndex, yMin, yMax, theme) {
  return {
    name: "Weekend",
    type: "custom",
    xAxisIndex: axisIndex,
    yAxisIndex: axisIndex,
    data: rows.flatMap((row, index) => (
      isWeekend(row.date) ? [{ value: [index, yMin, yMax] }] : []
    )),
    encode: { x: 0, y: [1, 2] },
    renderItem(params, api) {
      const index = api.value(0);
      const top = api.coord([index, api.value(2)]);
      const bottom = api.coord([index, api.value(1)]);
      const width = api.size([1, 0])[0];
      const shape = echarts.graphic.clipRectByRect({
        x: top[0] - width / 2,
        y: top[1],
        width,
        height: bottom[1] - top[1],
      }, params.coordSys);
      return shape ? { type: "rect", shape, style: api.style() } : null;
    },
    itemStyle: { color: theme.weekend, opacity: 0.32 },
    silent: true,
    tooltip: { show: false },
    z: 0,
  };
}

function yAxis(name, index, theme, options = {}) {
  return {
    type: "value",
    gridIndex: index,
    name,
    nameLocation: "middle",
    nameGap: 38,
    nameTextStyle: { color: theme.text, fontSize: 14 },
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: {
      show: options.showLabels !== false,
      color: theme.text,
      fontSize: 14,
      margin: 6,
      formatter: options.formatter,
    },
    splitLine: {
      show: options.showSplitLine !== false,
      lineStyle: { color: theme.grid, opacity: 0.55, width: 1 },
    },
    min: options.min,
    max: options.max,
    splitNumber: options.splitNumber,
  };
}

function xAxis(index, dates, bottomIndex, theme) {
  const bottom = index === bottomIndex;
  return {
    type: "category",
    gridIndex: index,
    data: dates,
    boundaryGap: true,
    axisLine: { show: bottom, lineStyle: { color: theme.grid } },
    axisTick: { show: false },
    axisLabel: {
      show: bottom,
      color: theme.text,
      fontSize: 14,
      hideOverlap: true,
      interval: "auto",
      margin: 8,
      formatter: value => shortDateFormatter.format(new Date(`${value}T00:00:00Z`)),
    },
    splitLine: { show: false },
    axisPointer: { show: true, label: { show: false } },
  };
}

function lineSeries(name, data, axisIndex, color, lineStyle) {
  return {
    name,
    type: "line",
    xAxisIndex: axisIndex,
    yAxisIndex: axisIndex,
    data,
    connectNulls: false,
    showSymbol: true,
    symbol: "circle",
    symbolSize: 6,
    lineStyle: { color, width: 2, ...lineStyle },
    itemStyle: { color },
    emphasis: { focus: "series" },
    z: 3,
  };
}

function tooltipValue(value, unit = "") {
  const number = finiteValue(value);
  return number == null ? "-" : `${numberFormatter.format(number)}${unit}`;
}

function tooltipFor(rows, params) {
  const point = Array.isArray(params) ? params[0] : params;
  const date = point?.axisValue ?? point?.name;
  const row = rows.find(item => item.date === date);
  if (!row) return "";

  const predicted = finiteValue(row.predicted_orders);
  const actual = finiteValue(row.actual_orders);
  const difference = predicted == null || actual == null ? null : actual - predicted;
  const cloudOktas = finiteValue(row.cloud_cover);
  const cloudLabel = cloudCoverCategory(cloudOktas);
  const cloudDetail = cloudOktas == null
    ? `${cloudLabel} (- oktas)`
    : `${cloudLabel} (${tooltipValue(cloudOktas)} oktas)`;
  const lines = [
    ["Predicted orders", tooltipValue(row.predicted_orders)],
    ["Actual orders", tooltipValue(row.actual_orders)],
    ["Difference (actual - predicted)", tooltipValue(difference)],
    ["Temperature min / mean / max", [
      tooltipValue(row.min_temp, " \u00b0C"),
      tooltipValue(row.mean_temp, " \u00b0C"),
      tooltipValue(row.max_temp, " \u00b0C"),
    ].join(" / ")],
    ["Precipitation", tooltipValue(row.precipitation, " mm")],
    ["Sunshine", tooltipValue(row.sunshine, " h")],
    ["Cloud cover", cloudDetail],
  ];

  return `<strong>${dateFormatter.format(new Date(`${row.date}T00:00:00Z`))}</strong>`
    + lines.map(([label, value]) => (
      `<div class="history-tooltip-row"><span>${label}</span><b>${value}</b></div>`
    )).join("");
}

export function buildDailyHistoryChartOption(
  rows, width, theme, visiblePanels = allWeatherPanelsVisible,
) {
  rows = fillMissingHistoryDates(rows);
  const narrow = width > 0 && width < 560;
  const dates = rows.map(row => row.date);
  const activePanels = [
    ordersPanel,
    ...weatherPanels.filter(panel => visiblePanels[panel.key]),
  ];
  const panelIndexes = Object.fromEntries(
    activePanels.map((panel, index) => [panel.key, index]),
  );
  const grids = [];
  let top = chartTop;
  activePanels.forEach(panel => {
    const height = narrow ? panel.narrowHeight : panel.height;
    grids.push({
      left: 62,
      right: 18,
      top,
      height,
      containLabel: false,
    });
    top += height + panelGap;
  });

  const orderValues = rows.flatMap(row => [
    finiteValue(row.predicted_orders), finiteValue(row.actual_orders),
  ]).filter(value => value != null);
  const maxOrders = Math.max(4, Math.ceil(Math.max(0, ...orderValues) / 4) * 4);
  const temperatures = rows.flatMap(row => [
    finiteValue(row.min_temp), finiteValue(row.mean_temp), finiteValue(row.max_temp),
  ]).filter(value => value != null);
  let minTemperature = temperatures.length
    ? Math.floor(Math.min(...temperatures) - 0.5)
    : -1;
  let maxTemperature = temperatures.length
    ? Math.ceil(Math.max(...temperatures) + 0.5)
    : 1;
  if (minTemperature === maxTemperature) {
    minTemperature -= 1;
    maxTemperature += 1;
  }
  const maxPrecipitation = Math.max(
    1, ...rows.map(row => finiteValue(row.precipitation) ?? 0),
  );
  const maxSunshine = Math.max(1, ...rows.map(row => finiteValue(row.sunshine) ?? 0));
  const themeColors = theme ?? resolveHistoryChartTheme();
  const xAxes = activePanels.map((_, index) => (
    xAxis(index, dates, activePanels.length - 1, themeColors)
  ));
  const yAxes = activePanels.map((panel, index) => {
    if (panel.key === "orders") {
      return yAxis("orders", index, themeColors, { min: 0, max: maxOrders, splitNumber: 4 });
    }
    if (panel.key === "temperature") {
      return yAxis("\u00b0C", index, themeColors, { min: minTemperature, max: maxTemperature });
    }
    if (panel.key === "precipitation") {
      return yAxis("mm", index, themeColors, { min: 0, max: maxPrecipitation });
    }
    if (panel.key === "sunshine") {
      return yAxis("h", index, themeColors, { min: 0, max: maxSunshine });
    }
    return yAxis("oktas", index, themeColors, {
      min: 0,
      max: 1,
      showLabels: false,
      showSplitLine: false,
    });
  });

  const series = [weekendSeries(rows, panelIndexes.orders, 0, maxOrders, themeColors)];
  for (const panel of activePanels.slice(1)) {
    const index = panelIndexes[panel.key];
    if (panel.key === "temperature") {
      series.push(weekendSeries(rows, index, minTemperature, maxTemperature, themeColors));
      series.push({
        name: "Temperature range",
        type: "custom",
        xAxisIndex: index,
        yAxisIndex: index,
        data: rows.map((row, index) => ({
          value: [index, finiteValue(row.min_temp), finiteValue(row.max_temp)],
        })),
        encode: { x: 0, y: [1, 2] },
        renderItem(params, api) {
          const low = api.value(1);
          const high = api.value(2);
          if (low == null || high == null) return null;
          const lowPoint = api.coord([api.value(0), Math.min(low, high)]);
          const highPoint = api.coord([api.value(0), Math.max(low, high)]);
          const barWidth = api.size([1, 0])[0] * 0.58;
          const shape = echarts.graphic.clipRectByRect({
            x: lowPoint[0] - barWidth / 2,
            y: highPoint[1],
            width: barWidth,
            height: Math.max(1, lowPoint[1] - highPoint[1]),
          }, params.coordSys);
          return shape ? { type: "rect", shape, style: api.style() } : null;
        },
        itemStyle: { color: themeColors.temperatureRange, opacity: 0.62 },
        tooltip: { show: false },
        z: 2,
      });
      series.push(lineSeries(
        "Mean temperature",
        rows.map(row => finiteValue(row.mean_temp)),
        index,
        themeColors.temperatureMean,
      ));
    } else if (panel.key === "precipitation") {
      series.push(weekendSeries(rows, index, 0, maxPrecipitation, themeColors));
      series.push({
        name: "Precipitation",
        type: "bar",
        xAxisIndex: index,
        yAxisIndex: index,
        data: rows.map(row => finiteValue(row.precipitation)),
        barMaxWidth: 18,
        itemStyle: { color: themeColors.precipitation },
        z: 2,
      });
    } else if (panel.key === "sunshine") {
      series.push(weekendSeries(rows, index, 0, maxSunshine, themeColors));
      series.push({
        name: "Sunshine",
        type: "bar",
        xAxisIndex: index,
        yAxisIndex: index,
        data: rows.map(row => finiteValue(row.sunshine)),
        barMaxWidth: 18,
        itemStyle: { color: themeColors.sunshine },
        z: 2,
      });
    } else {
      series.push(weekendSeries(rows, index, 0, 1, themeColors));
      series.push({
        name: "Cloud cover",
        type: "custom",
        xAxisIndex: index,
        yAxisIndex: index,
        data: rows.map((row, index) => ({
          value: [index, 0, 1, finiteValue(row.cloud_cover)],
        })),
        encode: { x: 0, y: [1, 2] },
        renderItem(params, api) {
          const center = api.coord([api.value(0), 0.5]);
          const size = api.size([1, 1]);
          const height = Math.abs(size[1]);
          const category = cloudCoverCategory(api.value(3));
          const color = category === "Unavailable"
            ? themeColors.cloud.unavailable
            : themeColors.cloud[cloudCoverCategories.find(item => item.label === category).color];
          const shape = echarts.graphic.clipRectByRect({
            x: center[0] - size[0] / 2 + 1,
            y: center[1] - height / 2 + 1,
            width: Math.max(0, size[0] - 2),
            height: Math.max(0, height - 2),
          }, params.coordSys);
          const row = rows[api.value(0)];
          return shape ? {
            type: "rect",
            shape,
            style: { fill: color, opacity: isWeekend(row.date) ? 0.72 : 1 },
          } : null;
        },
        tooltip: { show: false },
        z: 2,
      });
    }
  }
  series.push(
    lineSeries(
      "Predicted orders",
      rows.map(row => finiteValue(row.predicted_orders)),
      panelIndexes.orders,
      themeColors.predicted,
    ),
    lineSeries(
      "Actual orders",
      rows.map(row => finiteValue(row.actual_orders)),
      panelIndexes.orders,
      themeColors.actual,
      { type: "dashed" },
    ),
  );

  return {
    animation: false,
    backgroundColor: "transparent",
    grid: grids,
    xAxis: xAxes,
    yAxis: yAxes,
    axisPointer: { link: [{ xAxisIndex: "all" }] },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "line", axis: "x", lineStyle: { color: themeColors.text } },
      backgroundColor: themeColors.tooltipBackground,
      borderColor: themeColors.grid,
      borderWidth: 1,
      textStyle: { color: themeColors.tooltipText, fontSize: 14 },
      extraCssText: "min-width:260px;",
      formatter: params => tooltipFor(rows, params),
    },
    series,
  };
}
