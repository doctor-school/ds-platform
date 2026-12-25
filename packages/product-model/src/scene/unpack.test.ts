// @vitest-environment node
import { gzipSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { ModelFileError, unpackModel } from "./unpack";

/** `count` records of `size` numbers as byte planes of zigzag differences. */
function planes(values: number[], size: number, bytes: number): number[] {
  const out: number[] = [];
  for (let part = 0; part < size; part++) {
    const codes: number[] = [];
    let last = 0;
    for (let i = part; i < values.length; i += size) {
      const value = values[i] ?? 0;
      const step = value - last;
      codes.push(step < 0 ? -step * 2 - 1 : step * 2);
      last = value;
    }
    for (let byte = 0; byte < bytes; byte++)
      out.push(...codes.map((code) => (code >> (8 * byte)) & 255));
  }
  return out;
}

/** Indices as three planes of the distance to the highest vertex so far. */
function triangles(indices: number[]): number[] {
  let next = 0;
  const codes = indices.map((index) => {
    const code = next - index;
    if (code === 0) next++;
    return code;
  });
  return [0, 8, 16].flatMap((shift) =>
    codes.map((code) => (code >> shift) & 255),
  );
}

const POINTS = [0, 0, 0, 100, 0, 0, 100, 0, -300, 0, 50, -300];
const INDICES = [0, 1, 2, 0, 2, 3];

interface Sample {
  readonly indices?: number[];
  readonly header?: string;
  readonly extra?: number[];
}

/** One square with a pane of glass over it. */
function sample({ indices = INDICES, header, extra = [] }: Sample = {}) {
  const head = new TextEncoder().encode(
    header ??
      JSON.stringify({
        ps: 100,
        parts: [{ id: "square", nv: 4, nt: 2, gv: 3, gt: 1 }],
      }),
  );
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, head.length, true);
  return gzipSync(
    Uint8Array.from([
      ...size,
      ...head,
      ...planes(POINTS, 3, 2),
      ...planes([0, 42, 0, 0, 42, 0, 0, 42, 0, 0, -42, 0], 3, 1),
      // Green, red minus green, blue minus green.
      ...planes([100, 20, -50, 100, 20, -50, 100, 20, -50, 0, 0, 0], 3, 1),
      ...[0, 1, 2, 0],
      ...triangles(indices),
      ...planes([0, 0, 0, 100, 0, 0, 0, 0, 100], 3, 2),
      ...planes([0, 1, 2], 1, 3),
      ...extra,
    ]),
  );
}

describe("unpacking the model file", () => {
  it("EARS-10: a small sample gives the expected geometry", async () => {
    const part = (await unpackModel(sample())).get("square");
    expect(part?.position).toEqual(
      Float32Array.from([0, 0, 0, 1, 0, 0, 1, 0, -3, 0, 0.5, -3]),
    );
    expect(part?.normal).toEqual(
      Int8Array.from([0, 126, 0, 0, 126, 0, 0, 126, 0, 0, -126, 0]),
    );
    expect(part?.tint).toEqual(
      Uint8Array.from([120, 100, 50, 120, 100, 50, 120, 100, 50, 0, 0, 0]),
    );
    expect(part?.gloss).toEqual(Uint8Array.from([0, 1, 2, 0]));
    expect(part?.index).toEqual(Uint32Array.from(INDICES));
    expect(part?.glass?.position).toEqual(
      Float32Array.from([0, 0, 0, 1, 0, 0, 0, 0, 1]),
    );
    expect(part?.glass?.index).toEqual(Uint32Array.from([0, 1, 2]));
  });

  it("EARS-2: a truncated file is refused", async () => {
    const file = sample();
    for (const length of [0, 5, 40, file.length - 9, file.length - 1])
      await expect(unpackModel(file.subarray(0, length))).rejects.toThrow(
        ModelFileError,
      );
  });

  it("EARS-2: a damaged file is refused", async () => {
    const file = Uint8Array.from(sample());
    const middle = file.length >> 1;
    file[middle] = (file[middle] ?? 0) ^ 255;
    await expect(unpackModel(file)).rejects.toThrow(ModelFileError);
    await expect(
      unpackModel(new TextEncoder().encode("<!DOCTYPE html><html></html>")),
    ).rejects.toThrow(ModelFileError);
  });

  it("EARS-2: a whole archive with other content is refused", async () => {
    for (const broken of [
      sample({ header: "{" }),
      sample({ header: "null" }),
      sample({ header: '{"ps":0,"parts":[]}' }),
      sample({ header: '{"ps":100,"parts":[{"id":"square","nv":-4,"nt":2}]}' }),
      sample({
        header: '{"ps":100,"parts":[{"id":"square","nv":4e9,"nt":2}]}',
      }),
      sample({ extra: [0] }),
      sample({ indices: [0, 1, 2, 0, 2, 9] }),
      gzipSync(Uint8Array.from([255, 255, 255, 255, 1])),
      gzipSync(new Uint8Array(0)),
    ])
      await expect(unpackModel(broken)).rejects.toThrow(ModelFileError);
  });
});
