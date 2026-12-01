// CSV export of transactions. Pure: the caller does the download.

const cell = (value: string | number) => {
  let text = String(value);
  // A leading = + - @ would be run as a formula by spreadsheets, so it is neutralised.
  if (/^[=+\-@\t\r]/.test(text) && typeof value === "string") text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export interface CsvRow { date: string; time: string; category: string; note: string; amount: number; yourShare: number }

export function toCsv(rows: CsvRow[]): string {
  const header = ["Date", "Time", "Category", "Note", "Amount", "Your share"];
  const lines = rows.map((row) => [row.date, row.time, row.category, row.note, row.amount, row.yourShare].map(cell).join(","));
  return [header.join(","), ...lines].join("\r\n");
}
