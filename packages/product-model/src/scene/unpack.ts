/**
 * Reads the model file: gzip over a JSON header and packed geometry (053 design
 * §2, §4). It knows neither the scene nor WebGL. A file that is cut, damaged or
 * of another kind throws `ModelFileError`, and the page stays with its text.
 */

export class ModelFileError extends Error {
  override readonly name = "ModelFileError";
}

export interface GlassPart {
  readonly position: Float32Array;
  readonly index: Uint32Array;
}

/** One part of the model; the light is already in the colour of its vertices. */
export interface ModelPart {
  readonly position: Float32Array;
  readonly normal: Int8Array;
  readonly tint: Uint8Array;
  /** How a vertex shines: 0 not at all, 1 like paint, 2 like polish. */
  readonly gloss: Uint8Array;
  readonly index: Uint32Array;
  readonly glass: GlassPart | null;
}

export async function unpackModel(
  file: ArrayBuffer | Uint8Array,
): Promise<Map<string, ModelPart>> {
  return decode(await gunzip(file));
}

async function gunzip(file: ArrayBuffer | Uint8Array): Promise<Uint8Array> {
  try {
    const packed = new Response(file as BodyInit).body;
    if (!packed) throw new ModelFileError("the model file is empty");
    const stream = packed.pipeThrough(
      new DecompressionStream("gzip") as ReadableWritablePair<
        Uint8Array,
        Uint8Array
      >,
    );
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch (cause) {
    throw new ModelFileError("the model file is not a whole archive", {
      cause,
    });
  }
}

interface PartHeader {
  readonly id: string;
  readonly vertices: number;
  readonly triangles: number;
  readonly glassVertices: number;
  readonly glassTriangles: number;
}

function decode(bytes: Uint8Array): Map<string, ModelPart> {
  const reader = new Reader(bytes);
  const { scale, parts } = readHeader(reader);
  const out = new Map<string, ModelPart>();
  for (const part of parts) {
    const position = reader.points(part.vertices, scale);
    const normal = reader.planes(3, 1, new Int8Array(part.vertices * 3));
    for (let i = 0; i < normal.length; i++) normal[i]! *= 3;
    const tint = reader.planes(3, 1, new Uint8Array(part.vertices * 3));
    // Stored as green and the differences of red and blue from it.
    for (let i = 0; i < tint.length; i += 3) {
      const green = tint[i]!;
      tint[i] = green + tint[i + 1]!;
      tint[i + 1] = green;
      tint[i + 2]! += green;
    }
    out.set(part.id, {
      position,
      normal,
      tint,
      gloss: reader.take(part.vertices).slice(),
      index: reader.triangles(part.triangles, part.vertices),
      glass:
        part.glassVertices > 0
          ? {
              position: reader.points(part.glassVertices, scale),
              index: inRange(
                reader.planes(1, 3, new Uint32Array(part.glassTriangles * 3)),
                part.glassVertices,
              ),
            }
          : null,
    });
  }
  reader.end();
  return out;
}

function readHeader(reader: Reader): {
  scale: number;
  parts: readonly PartHeader[];
} {
  const size = reader.take(4);
  const length = new DataView(size.buffer, size.byteOffset, 4).getUint32(
    0,
    true,
  );
  let header: unknown;
  try {
    header = JSON.parse(new TextDecoder().decode(reader.take(length)));
  } catch (cause) {
    throw new ModelFileError("the model file has no header", { cause });
  }
  const { ps: scale, parts } = record(header);
  if (typeof scale !== "number" || !(scale > 0) || !Array.isArray(parts))
    throw new ModelFileError("the header of the model file is wrong");
  let left = reader.left;
  return {
    scale,
    parts: parts.map((value: unknown) => {
      const { id, nv, nt, gv = 0, gt = 0 } = record(value);
      if (typeof id !== "string")
        throw new ModelFileError("a part of the model has no name");
      const part = {
        id,
        vertices: count(nv),
        triangles: count(nt),
        glassVertices: count(gv),
        glassTriangles: count(gt),
      };
      // Bytes of the part, counted before any memory is taken for it.
      left -=
        part.vertices * 13 +
        part.triangles * 9 +
        part.glassVertices * 6 +
        part.glassTriangles * 9;
      if (left < 0) throw new ModelFileError("the model file is cut");
      return part;
    }),
  };
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null)
    throw new ModelFileError("the header of the model file is wrong");
  return value as Record<string, unknown>;
}

function count(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    throw new ModelFileError("a size in the model file is wrong");
  return value as number;
}

function inRange(index: Uint32Array, vertices: number): Uint32Array {
  for (const vertex of index)
    if (vertex >= vertices)
      throw new ModelFileError("a triangle has no vertex to stand on");
  return index;
}

class Reader {
  readonly #bytes: Uint8Array;
  #at = 0;

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
  }

  get left(): number {
    return this.#bytes.length - this.#at;
  }

  take(length: number): Uint8Array {
    if (length > this.left) throw new ModelFileError("the model file is cut");
    const from = this.#at;
    this.#at += length;
    return this.#bytes.subarray(from, this.#at);
  }

  /** Ends the reading: bytes that belong to no part mean another file. */
  end(): void {
    if (this.left > 0)
      throw new ModelFileError("the model file has more than its parts");
  }

  points(vertices: number, scale: number): Float32Array {
    const out = this.planes(3, 2, new Float32Array(vertices * 3));
    for (let i = 0; i < out.length; i++) out[i]! /= scale;
    return out;
  }

  /**
   * Numbers of records `size` wide: number by number, each as `bytes` planes,
   * low byte first, holding the zigzag difference from the record before.
   */
  planes<T extends Float32Array | Int8Array | Uint8Array | Uint32Array>(
    size: number,
    bytes: number,
    out: T,
  ): T {
    const records = out.length / size;
    const source = this.take(records * size * bytes);
    for (let part = 0; part < size; part++) {
      const base = part * bytes * records;
      let value = 0;
      for (let i = 0; i < records; i++) {
        let code = 0;
        for (let byte = 0; byte < bytes; byte++)
          code |= source[base + byte * records + i]! << (8 * byte);
        value += (code >>> 1) ^ -(code & 1);
        out[i * size + part] = value;
      }
    }
    return out;
  }

  /** Vertex numbers, each as its distance back from the next unused vertex. */
  triangles(triangles: number, vertices: number): Uint32Array {
    const length = triangles * 3;
    const source = this.take(length * 3);
    const out = new Uint32Array(length);
    let next = 0;
    for (let i = 0; i < length; i++) {
      const code =
        source[i]! |
        (source[length + i]! << 8) |
        (source[2 * length + i]! << 16);
      out[i] = next - code;
      if (code === 0) next++;
    }
    return inRange(out, vertices);
  }
}
