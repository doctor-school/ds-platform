/** The worker half of `unpack-off-thread.ts`. */
import { type ModelPart, unpackModel } from "./unpack";

export type UnpackAnswer =
  | { readonly parts: ReadonlyMap<string, ModelPart> }
  | { readonly error: string };

// The library of this package is the one of a page; a worker differs in `self`.
const worker = self as unknown as {
  onmessage: ((event: MessageEvent<ArrayBuffer>) => void) | null;
  postMessage(answer: UnpackAnswer, transfer: ArrayBuffer[]): void;
};

worker.onmessage = async ({ data }) => {
  try {
    const parts = await unpackModel(data);
    worker.postMessage({ parts }, buffersOf(parts));
  } catch (cause) {
    worker.postMessage({ error: String(cause) }, []);
  }
};

function buffersOf(parts: ReadonlyMap<string, ModelPart>): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  for (const { glass, ...part } of parts.values())
    for (const array of [...Object.values(part), ...Object.values(glass ?? {})])
      buffers.add(array.buffer as ArrayBuffer);
  return [...buffers];
}
