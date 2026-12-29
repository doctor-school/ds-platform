// tools/public-notes/png-text.mjs — a short record inside a PNG file (#4938):
// `pnpm public-shot` writes how a picture was made (page or close-up, framed or
// not) and `pnpm public-note:preview` reads it, so the record travels with the
// file and the `public-note: PASS` digest covers it. One `tEXt` chunk (PNG §11.3.4)
// right before `IEND`; ASCII only.

import { crc32 } from "node:zlib";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The chunks of a PNG as `{ type, data, start }`; empty for anything else. */
function chunks(png) {
  const out = [];
  if (!png.subarray(0, 8).equals(SIGNATURE)) return out;
  for (let start = 8; start + 12 <= png.length;) {
    const length = png.readUInt32BE(start);
    const type = png.toString("latin1", start + 4, start + 8);
    out.push({
      type,
      start,
      data: png.subarray(start + 8, start + 8 + length),
    });
    start += 12 + length;
  }
  return out;
}

/** The PNG with `key` = `value` recorded in it. */
export function pngText(png, key, value) {
  const end = chunks(png).find((c) => c.type === "IEND");
  if (!end) throw new Error("public-shot: the picture is not a whole PNG");
  const body = Buffer.from(`tEXt${key}\0${value}`, "latin1");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length - 4);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([
    png.subarray(0, end.start),
    length,
    body,
    crc,
    png.subarray(end.start),
  ]);
}

/** The recorded value of `key`, null when the file has none. */
export function readPngText(png, key) {
  for (const c of chunks(png)) {
    if (c.type !== "tEXt") continue;
    const text = c.data.toString("latin1");
    if (text.startsWith(`${key}\0`)) return text.slice(key.length + 1);
  }
  return null;
}
