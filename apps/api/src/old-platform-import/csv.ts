/**
 * 043 EARS-1 — a minimal RFC 4180 reader for the old-platform exports: quoted
 * fields may hold the delimiter, doubled quotes and line breaks (Bubble and
 * Directual both quote multi-line text); `\r\n` and `\n` end a record; a leading
 * UTF-8 BOM (Directual) is dropped; a blank line is no record. The delimiter is
 * per export — Bubble writes `,`, Directual `;`.
 */
export function parseCsv(text: string, delimiter: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;

  const endRecord = () => {
    record.push(field);
    field = "";
    if (!(record.length === 1 && record[0] === "")) records.push(record);
    record = [];
  };

  while (i < src.length) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
      i += 1;
    } else if (ch === delimiter) {
      record.push(field);
      field = "";
      i += 1;
    } else if (ch === "\r" && src[i + 1] === "\n") {
      endRecord();
      i += 2;
    } else if (ch === "\n") {
      endRecord();
      i += 1;
    } else {
      field += ch;
      i += 1;
    }
  }
  if (field !== "" || record.length > 0) endRecord();
  return records;
}
