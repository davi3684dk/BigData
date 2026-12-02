const numbers = new Intl.NumberFormat("en-GB");
const pounds = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
const relativeTime = new Intl.RelativeTimeFormat("en-GB", { numeric: "always" });

export function units(value, suffix = "") {
  return value == null ? "—" : numbers.format(value) + suffix;
}

export function money(value) {
  return value == null ? "—" : pounds.format(value);
}

export function age(value, now = Date.now()) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return "";

  const seconds = (timestamp - now) / 1000;
  if (Math.abs(seconds) < 5) return "just now";

  const units = [
    ["second", 60],
    ["minute", 60],
    ["hour", 24],
    ["day", 365],
    ["year", Infinity],
  ];
  let amount = seconds;
  for (const [unit, threshold] of units) {
    if (Math.abs(amount) < threshold) {
      return relativeTime.format(Math.round(amount), unit);
    }
    amount /= threshold;
  }
  return "";
}

export function weatherDescription(weather) {
  if (!weather) return { kind: "unknown", label: "Weather unavailable" };

  const precipitation = Number(weather.precipitation);
  if (Number.isFinite(precipitation) && precipitation > 0) {
    return { kind: "rain", label: "Rain" };
  }

  const cloudCover = weather.cloud_cover == null || weather.cloud_cover === ""
    ? Number.NaN
    : Number(weather.cloud_cover);
  if (Number.isFinite(cloudCover)) {
    if (cloudCover <= 2) return { kind: "clear", label: "Clear" };
    if (cloudCover <= 5) return { kind: "partly", label: "Partly cloudy" };
    return { kind: "cloud", label: "Cloudy" };
  }

  const sunshine = Number(weather.sunshine);
  if (Number.isFinite(sunshine) && sunshine > 0) {
    return sunshine >= 4
      ? { kind: "clear", label: "Clear" }
      : { kind: "partly", label: "Partly cloudy" };
  }
  return { kind: "unknown", label: "Weather unavailable" };
}
