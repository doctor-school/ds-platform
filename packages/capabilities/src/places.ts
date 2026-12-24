/** The doctor site, named here and nowhere else (051 EARS-9). */
export interface DoctorSite {
  /** The name inside a sentence; a capital letter is put where one is due. */
  label: string;
  /** «страница нового сайта» */
  gen: string;
  /** «на новом сайте» */
  prep: string;
  host: string;
  /** What the main address serves until the cut-over; `null` after it. */
  oldPlatform: string | null;
}

/** At the cut-over (#4293) this object is all that changes. */
export const DOCTOR_SITE: DoctorSite = {
  label: "новый сайт врача",
  gen: "нового сайта врача",
  prep: "новом сайте врача",
  host: "new.doctor.school",
  oldPlatform:
    "На doctor.school пока старая платформа, эта карта не про неё. Новый сайт переедет на этот адрес, когда её выключат.",
};

export const PLACE_IDS = ["doctor", "academy", "admin"] as const;
export type PlaceId = (typeof PLACE_IDS)[number];

export interface Place {
  id: PlaceId;
  label: string;
  /** The current address; `null` for the admin: the reader is already in it. */
  host: string | null;
}

export function placesFor(site: DoctorSite): Place[] {
  return [
    { id: "doctor", label: capitalise(site.label), host: site.host },
    { id: "academy", label: "Академия", host: "academy.doctor.school" },
    { id: "admin", label: "Админка", host: null },
  ];
}

const TOKENS: Record<string, (site: DoctorSite) => string> = {
  "{doctorSite}": (site) => site.label,
  "{doctorSite.gen}": (site) => site.gen,
  "{doctorSite.prep}": (site) => site.prep,
  "{doctorSite.host}": (site) => site.host,
  "{doctorSite.oldPlatform}": (site) => site.oldPlatform ?? "",
};
const TOKEN_RE = /\{[^{}]*\}/g;
/** An address keeps its small letter even at the start of a sentence. */
const SENTENCE_START_RE = /(^|[.!?…]\s+)(\{doctorSite(?:\.gen|\.prep)?\})/g;

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function unknownTokens(text: string): string[] {
  return (text.match(TOKEN_RE) ?? []).filter((token) => !(token in TOKENS));
}

export function fillPlaces(text: string, site: DoctorSite): string {
  return text
    .replace(
      SENTENCE_START_RE,
      (_all, before: string, token: string) =>
        before + capitalise(TOKENS[token]?.(site) ?? token),
    )
    .replace(TOKEN_RE, (token) => TOKENS[token]?.(site) ?? token)
    .replace(/ {2,}/g, " ")
    .trim();
}

export function doctorSiteNote(site: DoctorSite): string | null {
  return site.oldPlatform === null
    ? null
    : fillPlaces(
        "{doctorSite} открывается по адресу {doctorSite.host}. {doctorSite.oldPlatform}",
        site,
      );
}
