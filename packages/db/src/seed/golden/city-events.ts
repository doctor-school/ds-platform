// 004 EARS-12, 007 EARS-26 (#2547) — in-person events outside Moscow time.
//
// The Academy has three cities: one east of Moscow time, one west of it and one
// abroad, which has no settlement. The doctor storefront has the eastern one. An in-person event without a city is
// `golden.events.doctorCongress`, and the in-person ones of the volume.
//
// Each starts at 10:00 of its city, so the page, the card, the month and the
// letter of the event all read «10:00» with the label of the city.

import type { NewEvent } from "../../schema/events.js";
import { golden, SEED_EVENT_KINDS } from "./ids.js";
import { shiftFromNow } from "./now.js";

/** The hour on the wall of the hall. */
const LOCAL_START_HOUR = 10;
const HOUR_MS = 3_600_000;

/** Zones without seasonal time, so the offset is a constant. */
const CITIES = {
  east: { city: "Владивосток", zone: "Asia/Vladivostok", utc: 10, days: 20 },
  west: { city: "Калининград", zone: "Europe/Kaliningrad", utc: 2, days: 22 },
  abroad: { city: "Дубай", zone: "Asia/Dubai", utc: 4, days: 24 },
} as const;

type City = keyof typeof CITIES;

const EVENTS: readonly (readonly [
  audience: "experts" | "doctors",
  city: City,
  ref: { readonly id: string; readonly slug: string },
])[] = [
  ["experts", "east", golden.cityEvents.experts.east],
  ["experts", "west", golden.cityEvents.experts.west],
  ["experts", "abroad", golden.cityEvents.experts.abroad],
  ["doctors", "east", golden.cityEvents.doctors.east],
];

export function buildGoldenCityEvents(now: Date, created: Date): NewEvent[] {
  return EVENTS.map(([audience, key, { id, slug }]): NewEvent => {
    const { city, zone, utc, days } = CITIES[key];
    const day = shiftFromNow(now, { days }).toISOString().slice(0, 10);
    return {
      id,
      slug,
      title: `Встреча в городе ${city} (эталон)`,
      school: "Doctor.School",
      startsAt: new Date(
        Date.parse(`${day}T00:00:00.000Z`) + (LOCAL_START_HOUR - utc) * HOUR_MS,
      ),
      durationMin: 180,
      description:
        "Очное событие золотого набора в другом часовом поясе. Данные детерминированы и привязаны к закреплённому GOLDEN_NOW.",
      specialties: ["Кардиология"],
      venue: `${city}, тестовая площадка (эталон)`,
      venueCity: city,
      venueTimeZone: zone,
      state: "published",
      origin: "platform",
      participationFormat: "offline",
      kindId: SEED_EVENT_KINDS.vstrechaKluba.id,
      audience,
      seatsLeft: null,
      version: 1,
      recordStatus: "active",
      createdAt: created,
      updatedAt: created,
    };
  });
}
