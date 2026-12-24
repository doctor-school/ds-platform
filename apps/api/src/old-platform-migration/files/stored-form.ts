import {
  CANONICAL_IMAGE_MIME,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_DECODED_PIXELS,
  MAX_IMAGE_SIDE_PX,
} from "@ds/schemas";
import sharp from "sharp";

import { TaxonomyError } from "../../taxonomy/taxonomy.errors.js";
import {
  isAnimatedWebp,
  isApng,
  sha256,
  type StillImageNormalizer,
} from "../../taxonomy/media/still-image-normalizer.js";

/** Why a downloaded file cannot be stored. */
export const UNDECODABLE = [
  /** Not a PDF and not an image the platform reads. */
  "unsupported-type",
  "animated",
  "image-broken",
] as const;
export type Undecodable = (typeof UNDECODABLE)[number];

/** The bytes that go to the store and what their `files` row says of them. */
export interface StoredForm {
  readonly body: Buffer;
  readonly storageKey: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly checksum: string;
}

type ByteType = "jpeg" | "png" | "webp" | "svg" | "pdf" | null;

/** By the bytes: what the old server said is wrong on some files. */
export function typeOfBytes(body: Buffer): ByteType {
  const head = body.toString("latin1", 0, 12);
  if (head.startsWith("\xff\xd8\xff")) return "jpeg";
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "png";
  if (head.startsWith("RIFF") && head.endsWith("WEBP")) return "webp";
  if (head.startsWith("%PDF-")) return "pdf";
  const text = body.toString("utf8", 0, 1024).replace(/^\uFEFF/, "");
  return /^\s*</.test(text) && /<svg[\s>]/i.test(text) ? "svg" : null;
}

const form = (body: Buffer, mimeType: string, ext: string): StoredForm => {
  const checksum = sha256(body);
  return {
    body,
    storageKey: `old-platform/${checksum}.${ext}`,
    mimeType,
    sizeBytes: body.length,
    checksum,
  };
};

/** The longer side a drawing is rendered at. */
const SVG_SIDE_PX = 1024;

/**
 * An image the normalizer would refuse for its size or for being a drawing →
 * one within the limits. Any other comes back as it is.
 */
async function withinLimits(
  body: Buffer,
  type: Exclude<ByteType, "pdf" | null>,
): Promise<{ body: Buffer; contentType: string }> {
  const meta = await sharp(body).metadata();
  const { width, height } = meta;
  const fit = Math.min(
    1,
    MAX_IMAGE_SIDE_PX / Math.max(width, height),
    Math.sqrt(MAX_IMAGE_DECODED_PIXELS / (width * height)),
  );
  if (type !== "svg" && fit === 1 && body.length <= MAX_IMAGE_BYTES)
    return { body, contentType: `image/${type}` };
  const density =
    type === "svg"
      ? {
          density:
            ((meta.density ?? 72) * SVG_SIDE_PX) / Math.max(width, height),
        }
      : {};
  let side =
    type === "svg" ? SVG_SIDE_PX : Math.floor(Math.max(width, height) * fit);
  for (;;) {
    const scaled = await sharp(body, { failOn: "error", ...density })
      .rotate()
      .resize(side, side, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 95 })
      .toBuffer();
    if (scaled.length <= MAX_IMAGE_BYTES)
      return { body: scaled, contentType: "image/webp" };
    side = Math.floor(side * 0.8);
  }
}

/** A downloaded file as it is stored: an image as every upload is, a PDF as it is. */
export async function storedForm(
  normalizer: StillImageNormalizer,
  body: Buffer,
): Promise<StoredForm | Undecodable> {
  const type = typeOfBytes(body);
  if (type === null) return "unsupported-type";
  if (type === "pdf") return form(body, "application/pdf", "pdf");
  if (isApng(body) || isAnimatedWebp(body)) return "animated";
  let still: Awaited<ReturnType<typeof withinLimits>>;
  try {
    still = await withinLimits(body, type);
  } catch {
    // The decoder's own failure; it reads nothing but these bytes.
    return "image-broken";
  }
  try {
    const image = await normalizer.normalize({
      fieldname: "file",
      filename: "",
      ...still,
    });
    return form(image.body, CANONICAL_IMAGE_MIME, "webp");
  } catch (err) {
    if (err instanceof TaxonomyError) return "image-broken";
    throw err;
  }
}
