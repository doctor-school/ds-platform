import type { PlaceId } from "./model/view";

/**
 * The static files of the page, in the folder `public/model/` of the app that
 * shows it (053 design §4). Every name carries the first 16 characters of the
 * SHA-256 of the content, so a file may be cached for good: a new build of the
 * model is a new name here, and the old file is deleted in the same change.
 */

/** A gzip archive with the geometry, read by `scene/unpack.ts`. */
export const MODEL_FILE = "model.b10f7da7cef3a267.bin";

/** 1600×900. */
export const POSTER_FILE = "poster.2a3eff0e40638f99.webp";

/** 780×1334: the tall arrangement, for a stage where the scene takes it. */
export const POSTER_TALL_FILE = "poster-tall.47ce7cdf55fa3059.webp";

/** The shadow of every place, seen from above. */
export const SHADOW_FILES: Readonly<Record<PlaceId, string>> = {
  book: "shadow-book.a3eeb3510b22a251.webp",
  phone: "shadow-phone.dbb9b4bbe781e5a2.webp",
  club: "shadow-club.2b78fad70ac286fd.webp",
  practice: "shadow-practice.da0b64c8ef761ea9.webp",
  clinic: "shadow-clinic.d93a10d73eff39d1.webp",
  council: "shadow-council.a98c727b45601bab.webp",
  partner: "shadow-partner.4e7465eaa62d2ee4.webp",
  fund: "shadow-fund.0f995ce53ac076d0.webp",
  workshop: "shadow-workshop.90f194588939218d.webp",
};

/** Everything the app publishes, for the cache rule of its configuration. */
export const PUBLISHED_FILES: readonly string[] = [
  MODEL_FILE,
  POSTER_FILE,
  POSTER_TALL_FILE,
  ...Object.values(SHADOW_FILES),
];

/**
 * The ground of the scene and of the poster. It is not a token of the design
 * system: it does not follow the theme (EARS-13).
 */
export const SCENE_BLUE = "#1f69e0";
