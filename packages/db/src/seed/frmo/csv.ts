import { createReadStream } from "node:fs";

// ADR-0016 design §2.16 (#4605) — a streaming reader of FRMO's CSV: UTF-8 with
// or without a BOM, `;`-separated, fields quoted with `"` (doubled inside).
// Strict on purpose: the loader retires what the file does not hold, so a file
// cut short or damaged must fail here and not read as a shorter register.

const SEPARATOR = ";";

/** Yields the records of a CSV file in batches, one batch per chunk read. */
export async function* readCsvRecords(
  path: string,
): AsyncGenerator<string[][], void, undefined> {
  // `fatal`: bytes that are not UTF-8 stop the read instead of becoming «�».
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let line = 1;
  // `plain`: outside quotes; `quoted`: inside; `quoteEnd`: just after a quote
  // met inside quotes — the closing one, or the first half of a doubled one.
  let state: "plain" | "quoted" | "quoteEnd" = "plain";

  const endField = (): void => {
    record.push(field);
    field = "";
    state = "plain";
  };
  const endRecord = (): void => {
    endField();
    if (record.length > 1 || record[0] !== "") records.push(record);
    record = [];
  };

  const consume = (text: string): void => {
    for (let i = 0; i < text.length; i += 1) {
      const c = text[i]!;
      if (c === "\n") line += 1;
      if (state === "quoted") {
        if (c === '"') state = "quoteEnd";
        else field += c;
      } else if (c === SEPARATOR) {
        endField();
      } else if (c === "\n") {
        endRecord();
      } else if (c === "\r") {
        // The first half of CRLF.
      } else if (c === '"' && state === "quoteEnd") {
        field += '"';
        state = "quoted";
      } else if (state === "quoteEnd") {
        throw new Error(`CSV line ${line}: text after a closing quote`);
      } else if (c === '"' && field === "") {
        state = "quoted";
      } else {
        field += c;
      }
    }
  };

  for await (const chunk of createReadStream(path, {
    highWaterMark: 1 << 20,
  })) {
    consume(decoder.decode(chunk as Buffer, { stream: true }));
    if (records.length > 0) yield records;
    records = [];
  }
  consume(decoder.decode());
  // The narrowing of `state` does not see the assignments inside `consume`.
  if ((state as string) === "quoted") {
    throw new Error("CSV ends inside a quoted field: the file is cut short");
  }
  if (field !== "" || record.length > 0) endRecord();
  if (records.length > 0) yield records;
}
