export function fillMissingHistoryDates(rows, from = "", to = "") {
  const orderedRows = [...rows].sort((left, right) => left.date.localeCompare(right.date));
  const firstDate = from || orderedRows[0]?.date;
  const lastDate = to || orderedRows[orderedRows.length - 1]?.date;
  if (!firstDate || !lastDate || firstDate > lastDate) return [];
  const rowsByDate = new Map(orderedRows.map(row => [row.date, row]));
  const current = new Date(`${firstDate}T00:00:00Z`);
  const last = new Date(`${lastDate}T00:00:00Z`);
  const dates = [];
  while (current <= last) {
    const date = current.toISOString().slice(0, 10);
    dates.push(rowsByDate.get(date) ?? { date });
    current.setUTCDate(current.getUTCDate() + 1);
  }
  return dates;
}
