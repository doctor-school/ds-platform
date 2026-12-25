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
  speakers: [{ name: "Гущин Пётр" }],
};

const ANSWERS = {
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
