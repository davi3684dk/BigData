export const cloudCoverCategories = [
  { label: "Clear", range: "0-1", color: "clear" },
  { label: "Mostly clear", range: "2-3", color: "mostlyClear" },
  { label: "Partly cloudy", range: "4", color: "partlyCloudy" },
  { label: "Mostly cloudy", range: "5-6", color: "mostlyCloudy" },
  { label: "Overcast", range: "7-8", color: "overcast" },
];

export function cloudCoverCategory(value) {
  if (value == null || value === "") return "Unavailable";
  const oktas = Number(value);
  if (!Number.isFinite(oktas) || oktas < 0 || oktas > 8) return "Unavailable";

  const roundedOktas = Math.round(oktas);
  if (roundedOktas <= 1) return "Clear";
  if (roundedOktas <= 3) return "Mostly clear";
  if (roundedOktas === 4) return "Partly cloudy";
  if (roundedOktas <= 6) return "Mostly cloudy";
  return "Overcast";
}
