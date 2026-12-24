/**
 * Runs `check` where every image has already failed, as on a server-rendered
 * page whose picture broke before React attached `onError`.
 */
export function withFailedImages(check: () => void): void {
  const proto = HTMLImageElement.prototype;
  const own = { complete: true, naturalWidth: 0 } as const;
  const saved = Object.entries(own).map(([name, value]) => {
    const before = Object.getOwnPropertyDescriptor(proto, name)!;
    Object.defineProperty(proto, name, {
      configurable: true,
      get: () => value,
    });
    return [name, before] as const;
  });
  try {
    check();
  } finally {
    for (const [name, before] of saved)
      Object.defineProperty(proto, name, before);
  }
}
