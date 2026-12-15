// 024 EARS-13 — the format label of a download step's file, as the path
// kicker names it («Материал для скачивания · PDF · 1,2 МБ»): the uploaded
// media's content type when it is a known document type, else the file name's
// extension, else the content type's subtype — upper-cased.

const BY_CONTENT_TYPE: Record<string, string> = {
  "application/pdf": "PDF",
  "application/msword": "DOC",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "DOCX",
  "application/vnd.ms-excel": "XLS",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "XLSX",
  "application/vnd.ms-powerpoint": "PPT",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "PPTX",
  "application/zip": "ZIP",
  "text/plain": "TXT",
  "text/csv": "CSV",
};

/** A podcast's stored audio types (EARS-2). */
export type LearningAudioType = "audio/mpeg" | "audio/mp4";

/**
 * EARS-28 — the audio type a podcast file's first bytes show, whatever type the
 * client declared: MP3 by an ID3v2 tag or an MPEG Layer III frame header, M4A
 * by the `ftyp` box an MP4 container opens with. Null = not audio of either.
 */
export function sniffAudioType(bytes: Uint8Array): LearningAudioType | null {
  const text = (from: number, to: number) =>
    String.fromCharCode(...bytes.subarray(from, to));
  if (text(4, 8) === "ftyp") return "audio/mp4";
  if (text(0, 3) === "ID3") return "audio/mpeg";
  const [b0 = 0, b1 = 0, b2 = 0] = bytes;
  const frame =
    b0 === 0xff &&
    (b1 & 0xe0) === 0xe0 &&
    (b1 & 0x18) !== 0x08 && // a reserved MPEG version
    (b1 & 0x06) === 0x02 && // Layer III; AAC (ADTS) reads 00 here
    (b2 & 0xf0) !== 0xf0 && // a forbidden bitrate
    (b2 & 0x0c) !== 0x0c; // a reserved sample rate
  return frame ? "audio/mpeg" : null;
}

/** The label, or null when neither the content type nor the file name names one. */
export function fileFormatLabel(
  contentType: string | null | undefined,
  fileName: string | null | undefined,
): string | null {
  const type = (contentType ?? "").split(";")[0]!.trim().toLowerCase();
  const known = BY_CONTENT_TYPE[type];
  if (known) return known;
  const ext = /\.([a-z0-9]{1,8})$/i.exec((fileName ?? "").trim())?.[1];
  if (ext) return ext.toUpperCase();
  const subtype = /^[a-z]+\/([a-z0-9]{1,8})$/.exec(type)?.[1];
  return subtype ? subtype.toUpperCase() : null;
}
