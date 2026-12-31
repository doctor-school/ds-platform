// The live room the storefronts' backend-free Playwright tiers can enter (052 V-11):
// the three server reads of the room page, one answer for both sites. The poll, the
// vote, the presence and the live channel are the browser's requests, and the spec
// answers them itself (`packages/e2e/lib/live-room.ts`).

const SLUG = "double-live-room";
/** The broadcast began 40 minutes before the double was started. */
const LIVE_AT = new Date(Date.now() - 40 * 60_000).toISOString();

const CONFIG = {
  eventId: "00000000-0000-4000-8000-000000000520",
  heartbeatIntervalSeconds: 600,
  liveAt: LIVE_AT,
  presenceCount: 128,
  stream: { provider: "rutube", embedRef: "a682bead10b37ce96beef4f3a6d59b08" },
  streamVersion: 0,
  chat: {
    url: "wss://live-channel.double/connection/websocket",
    token: "double-token",
    channel: "room:event:double-live-room",
    staffChannel: null,
    selfTag: "ТВ",
  },
};

const EVENT = {
  slug: SLUG,
  school: "Школа травматологии",
  title: "Хирургия стопы: разбор случаев",
  startsAt: LIVE_AT,
  format: "online",
  venueCity: null,
  venueTimeZone: null,
  speakers: [{ name: "Гущин Пётр" }],
};

/**
 * 006 EARS-22, EARS-23 — rooms on Kinescope: after the scheduled start, before it,
 * and with a token too short for a second player, so that the room reads its grant
 * again by a request the spec answers (`packages/e2e/lib/kinescope-room.ts`).
 */
const kinescopeRoom = (slug, startsAt, expiresInSec) => ({
  [`/v1/events/${slug}/room`]: {
    ...CONFIG,
    stream: {
      provider: "kinescope",
      embedRef: "double-kinescope-event",
      viewerToken: { value: "double-viewer-token", expiresInSec },
    },
    chat: null,
  },
  [`/v1/public/events/${slug}`]: { ...EVENT, slug, startsAt },
  [`/v1/storefront/doctor/events/${slug}`]: { ...EVENT, slug, startsAt },
});

const ANSWERS = {
  ...kinescopeRoom("double-kinescope-room", LIVE_AT, 43_200),
  ...kinescopeRoom("double-kinescope-short-token", LIVE_AT, 60),
  ...kinescopeRoom(
    "double-kinescope-before",
    new Date(Date.now() + 24 * 3_600_000).toISOString(),
    43_200,
  ),
  [`/v1/events/${SLUG}/room`]: CONFIG,
  [`/v1/public/events/${SLUG}`]: EVENT,
  [`/v1/storefront/doctor/events/${SLUG}`]: EVENT,
  "/v1/me/display-name": { displayName: "Тест Врачов" },
};

/** The status and body of a read this double knows, else `null`. */
export function liveRoomAnswer(method, pathname) {
  const body = method === "GET" ? ANSWERS[pathname] : undefined;
  return body ? [200, body] : null;
}
