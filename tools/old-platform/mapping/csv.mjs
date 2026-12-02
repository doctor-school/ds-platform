// tools/old-platform/mapping/csv.mjs — RFC 4180 read/write for the mapping
// register and the inventory (Issue #4449). Headers of the old platform hold
// spaces, Cyrillic, commas and quotes, so every field goes through this both ways.

/** The records of a CSV text: `,`-separated, `"`-quoted fields may hold `,`, `"` (doubled) and line breaks. */
export function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const records = [];
  let record = [];
  let field = "";
  let inQuotes = false;
  let started = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === "") {
      inQuotes = true;
      started = true;
    } else if (ch === ",") {
      record.push(field);
      field = "";
      started = true;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      if (started || field !== "") {
        record.push(field);
        records.push(record);
      }
      record = [];
      field = "";
      started = false;
    } else {
      field += ch;
      started = true;
    }
  }
  if (inQuotes) throw new Error("the CSV ends inside a quoted field");
  if (started || field !== "") {
    record.push(field);
    records.push(record);
  }
  return records;
}

function quoteField(value) {
  const text = String(value);
  return /[",\r\n]/.test(text) || text !== text.trim()
    ? `"${text.replaceAll('"', '""')}"`
    : text;
}

/** One CSV text (LF line ends, trailing newline) of `header` + `rows`. */
export function formatCsv(header, rows) {
  return (
    [header, ...rows].map((row) => row.map(quoteField).join(",")).join("\n") +
    "\n"
  );
}

/**
 * The rows of a CSV whose first record must equal `header`, as objects keyed by
 * it. Throws on a different header or a record with a different field count.
 */
export function readTable(text, header, label) {
  const [first, ...rest] = parseCsv(text);
  if (!first || first.join(",") !== header.join(","))
    throw new Error(`${label}: the header must be ${header.join(",")}`);
  return rest.map((record, i) => {
    if (record.length !== header.length)
      throw new Error(
        `${label}: record ${i + 2} has ${record.length} fields, the header ${header.length}`,
      );
    return Object.fromEntries(header.map((name, j) => [name, record[j]]));
  });
}

export const INVENTORY_HEADER = [
  "raw_table",
  "ordinal",
  "raw_column",
  "header",
  "rows",
  "non_empty",
];
export const REGISTER_HEADER = [
  "raw_column",
  "decision",
  "target",
  "rule",
  "reason",
];
