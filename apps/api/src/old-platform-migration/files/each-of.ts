/** `work` over every item, at most `width` at a time; the first failure stops the rest and is thrown. */
export async function eachOf<T>(
  items: readonly T[],
  width: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  let failed = false;
  const lane = async () => {
    while (!failed && next < items.length)
      try {
        await work(items[next++]!);
      } catch (err) {
        failed = true;
        throw err;
      }
  };
  const lanes = await Promise.allSettled(Array.from({ length: width }, lane));
  for (const l of lanes) if (l.status === "rejected") throw l.reason;
}
