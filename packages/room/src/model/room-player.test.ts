import { describe, expect, it } from "vitest";
import type { StreamConfig } from "@ds/schemas";
import { resolveEmbed } from "./room-player";

// 006 EARS-2 — the portal instantiates the embed player by switching on the
// explicit provider enum carried in `RoomConfig.stream`, never by sniffing the
// embed reference. Unknown/absent → the truthful "stream unavailable" state.
describe("006 EARS-2 resolveEmbed — provider enum → embed frame, never URL-sniffed", () => {
  it("EARS-2: builds the YouTube embed frame from the enum + embedRef", () => {
    const stream: StreamConfig = {
      provider: "youtube",
      embedRef: "dQw4w9WgXcQ",
    };
    const embed = resolveEmbed(stream);
    expect(embed.kind).toBe("youtube");
    expect(embed).toMatchObject({
      src: "https://www.youtube.com/embed/dQw4w9WgXcQ",
    });
  });

  it("EARS-2: builds the Rutube embed frame from the enum + embedRef", () => {
    const stream: StreamConfig = {
      provider: "rutube",
      embedRef: "caafe83ff1c6ed38d394635b83ece578",
    };
    const embed = resolveEmbed(stream);
    expect(embed.kind).toBe("rutube");
    expect(embed).toMatchObject({
      src: "https://rutube.ru/play/embed/caafe83ff1c6ed38d394635b83ece578",
    });
  });

  it("EARS-2: builds the VK embed frame by re-composing video_ext.php from the oid_id_hash triple", () => {
    const stream: StreamConfig = {
      provider: "vk",
      embedRef: "-9944999_456239622_5ee41bc00ebc765a",
    };
    const embed = resolveEmbed(stream);
    expect(embed.kind).toBe("vk");
    expect(embed).toMatchObject({
      src: "https://vk.com/video_ext.php?oid=-9944999&id=456239622&hash=5ee41bc00ebc765a&js_api=1",
    });
  });

  it("EARS-2: builds the VK embed frame from bare oid_id when the hash is absent (VK «Встроить» public embed, #1134)", () => {
    // VK's current embed dialog for a public video omits the hash; the player
    // renders from oid+id alone. EMBED_SRC must NOT append a `&hash=` when absent.
    const stream: StreamConfig = { provider: "vk", embedRef: "-9944999_456239622" };
    const embed = resolveEmbed(stream);
    expect(embed.kind).toBe("vk");
    expect(embed).toMatchObject({
      src: "https://vk.com/video_ext.php?oid=-9944999&id=456239622&js_api=1",
    });
    if (embed.kind === "vk") expect(embed.src).not.toContain("hash");
  });

  // 006 EARS-18.2 — `js_api=1` is a CONTRACT of the design (§3.1), not an optional
  // tweak: a VK live embed emits parent postMessage traffic (`inited` / `started` /
  // `timeupdate`) ONLY when the src carries it. Without it the parent observes zero
  // events, the watchdog fires on a healthy stream and the room shows a false
  // "не загружается" advisory over playing video (the #1314 false positive). Every
  // vk src — with or without a hash — must carry it.
  it("EARS-18.2: builds EVERY VK embed src with js_api=1 so the parent can observe the player", () => {
    const withHash = resolveEmbed({
      provider: "vk",
      embedRef: "-9944999_456239622_5ee41bc00ebc765a",
    } as StreamConfig);
    const bare = resolveEmbed({
      provider: "vk",
      embedRef: "-9944999_456239622",
    } as StreamConfig);
    if (withHash.kind !== "vk" || bare.kind !== "vk") throw new Error("expected vk embeds");
    expect(withHash.src).toContain("js_api=1");
    expect(bare.src).toContain("js_api=1");
  });

  it("EARS-2: builds the CDNVideo embed frame from the provisioned player URL verbatim", () => {
    // CDNVideo has no bare stream id — embedRef IS the host-allowlisted player URL
    // (validated at the 007 SSOT boundary); the room embeds it verbatim (#1134).
    const url =
      "https://playercdn.cdnvideo.ru/aloha/players/auto_player1.html?clid=kcta544ubo&plid=c263cdf6-253e-400b-a008-d1775d3ee190";
    const stream: StreamConfig = { provider: "cdnvideo", embedRef: url };
    const embed = resolveEmbed(stream);
    expect(embed.kind).toBe("cdnvideo");
    expect(embed).toMatchObject({ src: url });
  });

  it("EARS-2: an absent stream yields the 'stream unavailable' state (never a guessed embed)", () => {
    expect(resolveEmbed(null)).toEqual({ kind: "unavailable" });
    expect(resolveEmbed(undefined)).toEqual({ kind: "unavailable" });
  });

  it("EARS-2: the provider is honoured from the enum, not sniffed from a URL-shaped embedRef", () => {
    // embedRef looks like a YouTube URL but the enum says rutube: keying on the
    // enum yields the rutube frame, a sniffing implementation would pick youtube.
    const stream = {
      provider: "rutube",
      embedRef: "youtube.com/watch?v=dQw4w9WgXcQ",
    } as StreamConfig;
    expect(resolveEmbed(stream).kind).toBe("rutube");
  });
});

// 024 EARS-10 (#4011) — a step video asks the YouTube embed for its player API,
// so the frame can report its clock to the parent.
describe("024 EARS-10 resolveEmbed with the player API", () => {
  it("EARS-10: adds enablejsapi=1 to the YouTube src only when the player API is asked for", () => {
    const stream = { provider: "youtube" as const, embedRef: "dQw4w9WgXcQ" };
    expect(resolveEmbed(stream, { playerApi: true })).toEqual({
      kind: "youtube",
      src: "https://www.youtube.com/embed/dQw4w9WgXcQ?enablejsapi=1",
    });
    expect(resolveEmbed(stream)).toEqual({ kind: "youtube", src: "https://www.youtube.com/embed/dQw4w9WgXcQ" });
    expect(resolveEmbed({ provider: "rutube", embedRef: "abc" }, { playerApi: true })).toEqual({
      kind: "rutube",
      src: "https://rutube.ru/play/embed/abc",
    });
  });
});

describe("024 EARS-16 resolveEmbed autoplay — the doctor's tap starts playback", () => {
  it("EARS-16: asks each provider that supports it to start playing on mount, beside the player API", () => {
    expect(resolveEmbed({ provider: "youtube", embedRef: "dQw4w9WgXcQ" }, { playerApi: true, autoplay: true })).toEqual({
      kind: "youtube",
      src: "https://www.youtube.com/embed/dQw4w9WgXcQ?enablejsapi=1&autoplay=1",
    });
    expect(resolveEmbed({ provider: "youtube", embedRef: "dQw4w9WgXcQ" }, { autoplay: true })).toEqual({
      kind: "youtube",
      src: "https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1",
    });
    expect(resolveEmbed({ provider: "rutube", embedRef: "abc" }, { autoplay: true })).toEqual({
      kind: "rutube",
      src: "https://rutube.ru/play/embed/abc?autoplay=true",
    });
    expect(resolveEmbed({ provider: "vk", embedRef: "-1_2_h" }, { autoplay: true })).toEqual({
      kind: "vk",
      src: "https://vk.com/video_ext.php?oid=-1&id=2&hash=h&js_api=1&autoplay=1",
    });
  });

  it("EARS-16: cdnvideo's provisioned URL is embedded verbatim, and without autoplay nothing changes", () => {
    const url = "https://player.example.cdnvideo.ru/aloha/abc";
    expect(resolveEmbed({ provider: "cdnvideo", embedRef: url }, { autoplay: true })).toEqual({ kind: "cdnvideo", src: url });
    expect(resolveEmbed({ provider: "rutube", embedRef: "abc" })).toEqual({ kind: "rutube", src: "https://rutube.ru/play/embed/abc" });
  });
});

describe("024 EARS-40 resolveEmbed startSec — a series branch resumes from its saved position", () => {
  it("asks each provider to start at the position by its own start parameter; 0 or none adds nothing", () => {
    expect(resolveEmbed({ provider: "youtube", embedRef: "dQw4w9WgXcQ" }, { playerApi: true, autoplay: true, startSec: 160 })).toEqual({
      kind: "youtube",
      src: "https://www.youtube.com/embed/dQw4w9WgXcQ?enablejsapi=1&autoplay=1&start=160",
    });
    expect(resolveEmbed({ provider: "rutube", embedRef: "abc" }, { startSec: 160 })).toMatchObject({ src: "https://rutube.ru/play/embed/abc?t=160" });
    expect(resolveEmbed({ provider: "rutube", embedRef: "abc" }, { startSec: 0 })).toMatchObject({ src: "https://rutube.ru/play/embed/abc" });
    // VK documents `t` as 00h00m00s (dev.vk.com/ru/widgets/video, «Параметры»).
    expect(resolveEmbed({ provider: "vk", embedRef: "-22822305_456241864" }, { startSec: 3790 })).toMatchObject({
      src: "https://vk.com/video_ext.php?oid=-22822305&id=456241864&js_api=1&t=01h03m10s",
    });
    expect(resolveEmbed({ provider: "vk", embedRef: "-22822305_456241864" }, { startSec: 160 })).toMatchObject({
      src: "https://vk.com/video_ext.php?oid=-22822305&id=456241864&js_api=1&t=00h02m40s",
    });
    expect(resolveEmbed({ provider: "cdnvideo", embedRef: "https://cdn.example/v.mp4" }, { startSec: 160 })).toMatchObject({ src: "https://cdn.example/v.mp4" });
  });
});
