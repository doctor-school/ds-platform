import type { StreamConfig, StreamProvider } from "@ds/schemas";

/**
 * 006 EARS-2 / EARS-9 — resolve the embed player's source from the `RoomConfig`
 * stream section, switching on the **explicit provider enum** (`rutube |
 * youtube`) the server issued. The portal NEVER parses/sniffs the embed reference
 * to guess a provider (the legacy mistake, requirements Constraints) — it keys on
 * `stream.provider` and builds the provider's own embed URL from `embedRef` (a
 * provider-scoped stream id).
 *
 * The room composes an **embed frame only** (EARS-9): the resolved `src` is fed to
 * a plain `<iframe>` — no transcode, re-host, proxy, DRM, record, or player-level
 * telemetry. The per-provider base URLs below are the providers' OWN, fixed embed
 * endpoints (part of each provider's public embed contract), not a configurable
 * platform origin — the stream identity comes entirely from `embedRef`.
 */
export type ResolvedEmbed =
  | { readonly kind: StreamProvider; readonly src: string }
  | { readonly kind: "unavailable" };

/**
 * VK's `embedRef` is `oid_id` with an OPTIONAL `_hash` suffix (`@ds/schemas`
 * `EMBED_REF_SHAPES.vk` validated the shape at authoring time, #1134). VK's
 * current «Встроить» dialog for a public video omits the hash (the player renders
 * from oid+id alone); private/unlisted embeds carry it. Split on `_`: 2 parts =
 * bare oid_id (no hash), 3 parts = with hash (the hash carries no underscore, so
 * the third segment is the whole hash). `oid` keeps its leading `-` for a
 * community. Returns `null` if the value is not well-formed (defensive; the
 * server-side shape guard means it is).
 */
function parseVkTriple(
  embedRef: string,
): { oid: string; id: string; hash?: string } | null {
  const parts = embedRef.split("_");
  if (parts.length === 2 && parts[0] && parts[1]) {
    return { oid: parts[0], id: parts[1] };
  }
  if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
    return { oid: parts[0], id: parts[1], hash: parts[2] };
  }
  return null;
}

/**
 * Provider embed-URL templates. Keyed by the enum value, never derived by
 * inspecting `embedRef`:
 * - `rutube` / `youtube` — the provider's fixed published embed path + the id.
 * - `vk` — re-composes VK's `video_ext.php?oid&id` embed endpoint from the ref,
 *   appending `&hash` only when the ref carried one (canonical host `vk.com`; the
 *   hash is optional per VK's current «Встроить» dialog; live streams use the same
 *   shape, #1134), and ALWAYS `&js_api=1` — a contract of the design (§3.1), not an
 *   optional tweak: a VK embed emits parent `postMessage` traffic (`inited` /
 *   `started` / `timeupdate`) ONLY with it. Without it the parent observes zero
 *   events, the EARS-18 watchdog fires on a healthy stream and the room shows a
 *   false «Похоже, трансляция не загружается» advisory over playing video (#1314).
 * - `cdnvideo` — the embedRef IS the whole provisioned Aloha-player URL
 *   (host-allowlisted at the 007 SSOT boundary), embedded verbatim (#1134).
 * - `kinescope` — none (see the entry).
 */
const EMBED_SRC: Record<StreamProvider, (embedRef: string) => string> = {
  rutube: (id) => `https://rutube.ru/play/embed/${encodeURIComponent(id)}`,
  youtube: (id) => `https://www.youtube.com/embed/${encodeURIComponent(id)}`,
  vk: (embedRef) => {
    const t = parseVkTriple(embedRef);
    if (!t) return "";
    const base = `https://vk.com/video_ext.php?oid=${t.oid}&id=${t.id}`;
    // `js_api=1` LAST so it rides every vk src, hash or no hash (EARS-18.2, #1314).
    return `${t.hash ? `${base}&hash=${t.hash}` : base}&js_api=1`;
  },
  cdnvideo: (url) => url,
  // `kinescope` (024 EARS-52) is never a URL: the player is built through the
  // Kinescope IFrame API with a viewer token (`@ds/room/kinescope-player`), in a
  // lesson and in the live room alike, so there is no src to compose here.
  kinescope: () => "",
};

/**
 * 024 EARS-16 (#4011) — each provider's own documented «start playing on load»
 * embed parameter: YouTube `autoplay=1`, Rutube `autoplay=true` (rutube.ru/info/embed),
 * VK `autoplay=1`. cdnvideo's provisioned URL is embedded verbatim and gets none.
 */
const AUTOPLAY_PARAM: Partial<Record<StreamProvider, string>> = {
  youtube: "autoplay=1",
  rutube: "autoplay=true",
  vk: "autoplay=1",
};

/**
 * 024 EARS-40 (#4517) — each provider's own «start at» embed parameter, so a
 * series branch resumes from its saved position: YouTube `start=<s>`, Rutube
 * `t=<s>`, VK `t=<s>s`. cdnvideo's provisioned URL is embedded verbatim.
 */
const START_PARAM: Partial<Record<StreamProvider, (sec: number) => string>> = {
  youtube: (s) => `start=${s}`,
  rutube: (s) => `t=${s}`,
  // VK documents `t` in the 00h00m00s form (dev.vk.com/ru/widgets/video).
  vk: (s) => `t=${hms(s)}`,
};

function hms(sec: number): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(Math.floor(sec / 3600))}h${two(Math.floor((sec % 3600) / 60))}m${two(sec % 60)}s`;
}

function withParam(src: string, param: string): string {
  return `${src}${src.includes("?") ? "&" : "?"}${param}`;
}

/**
 * `playerApi` (024 EARS-10, #4011): the caller listens to the provider's clock,
 * so the YouTube src asks for its IFrame Player API (`enablejsapi=1`). rutube and
 * vk speak by default (vk always carries `js_api=1`); cdnvideo cannot.
 *
 * `autoplay`: the provider is asked to start playing at once instead of waiting for
 * a tap on its own play button (the frame is `allow="autoplay"`). Asked for the
 * recording player that the viewer's explicit tap mounts (024 EARS-16) and for the
 * live room's player that replaces another one during the broadcast (006 EARS-25).
 */
export function resolveEmbed(
  stream: StreamConfig | null | undefined,
  options: { playerApi?: boolean; autoplay?: boolean; startSec?: number } = {},
): ResolvedEmbed {
  // Absent / unknown stream → the truthful "stream unavailable" room state
  // (the server already fails closed on an unknown provider, EARS-2). The portal
  // fails closed too rather than guessing an embed.
  if (!stream) return { kind: "unavailable" };
  const build = EMBED_SRC[stream.provider];
  if (!build) return { kind: "unavailable" };
  let src = build(stream.embedRef);
  if (src && options.playerApi && stream.provider === "youtube") {
    src = withParam(src, "enablejsapi=1");
  }
  const autoplay = AUTOPLAY_PARAM[stream.provider];
  if (src && options.autoplay && autoplay) src = withParam(src, autoplay);
  const start = START_PARAM[stream.provider];
  const at = Math.floor(options.startSec ?? 0);
  if (src && start && at > 0) src = withParam(src, start(at));
  return { kind: stream.provider, src };
}
