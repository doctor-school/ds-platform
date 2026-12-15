import { describe, expect, it } from "vitest";
import { fileFormatLabel, sniffAudioType } from "./file-format.js";

describe("024 EARS-28 — a podcast file's type by its first bytes", () => {
  const ascii = (s: string) => new TextEncoder().encode(s);

  it("024 EARS-28: names MP3 by an ID3 tag or a Layer III frame and M4A by its ftyp box", () => {
    expect(sniffAudioType(ascii("ID3\u0004rest"))).toBe("audio/mpeg");
    expect(sniffAudioType(Uint8Array.of(0xff, 0xfb, 0x90, 0x64))).toBe("audio/mpeg");
    expect(sniffAudioType(Uint8Array.of(0xff, 0xf3, 0x44, 0xc4))).toBe("audio/mpeg");
    expect(sniffAudioType(ascii("\0\0\0 ftypM4A "))).toBe("audio/mp4");
  });

  it("024 EARS-28: takes nothing else for audio", () => {
    expect(sniffAudioType(ascii("%PDF-1.7 not a podcast"))).toBeNull();
    expect(sniffAudioType(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).toBeNull(); // JPEG
    expect(sniffAudioType(Uint8Array.of(0xff, 0xf1, 0x50, 0x80))).toBeNull(); // raw AAC
    expect(sniffAudioType(Uint8Array.of(0xff, 0xfe, 0x41, 0x00))).toBeNull(); // UTF-16 text
    expect(sniffAudioType(new Uint8Array())).toBeNull();
  });
});

describe("024 EARS-13 — a download step's file format label", () => {
  it("EARS-13: names a known document content type, then the file extension, then the subtype", () => {
    expect(fileFormatLabel("application/pdf", "memo.bin")).toBe("PDF");
    expect(fileFormatLabel("application/pdf; charset=binary", null)).toBe("PDF");
    expect(
      fileFormatLabel("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "a.docx"),
    ).toBe("DOCX");
    expect(fileFormatLabel("application/octet-stream", "Схема.pptx")).toBe("PPTX");
    expect(fileFormatLabel("image/png", "")).toBe("PNG");
    expect(fileFormatLabel(null, "no-extension")).toBeNull();
    expect(fileFormatLabel("application/vnd.something-long", "x")).toBeNull();
  });
});
