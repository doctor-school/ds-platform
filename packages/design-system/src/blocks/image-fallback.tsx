"use client";

import * as React from "react";

/**
 * An image that can fail to load. Spread `imageProps` on the `<img>` of `url`
 * and draw the place without a picture while `broken`; another address is tried
 * again.
 */
export function useImageFallback(url: string | null) {
  const ref = React.useRef<HTMLImageElement>(null);
  const [brokenUrl, setBrokenUrl] = React.useState<string | null>(null);
  // An image of a server-rendered page can fail before React attaches
  // `onError`: a finished load with no pixels is that missed error.
  React.useEffect(() => {
    const img = ref.current;
    if (img?.complete && img.naturalWidth === 0) setBrokenUrl(url);
  }, [url]);
  return {
    broken: url !== null && url === brokenUrl,
    imageProps: { ref, onError: () => setBrokenUrl(url) },
  };
}

type ImageProps = ReturnType<typeof useImageFallback>["imageProps"];
const FallbackContext = React.createContext<
  (ImageProps & { src: string }) | null
>(null);

/**
 * `useImageFallback` for a server-rendered block: `children` with one
 * `<FallbackImage>` inside, or `fallback` when `src` does not load.
 */
export function ImageFallback({
  src,
  fallback,
  children,
}: {
  src: string;
  fallback: React.ReactNode;
  children: React.ReactNode;
}) {
  const { broken, imageProps } = useImageFallback(src);
  return broken ? (
    fallback
  ) : (
    <FallbackContext value={{ src, ...imageProps }}>{children}</FallbackContext>
  );
}

/** The picture of the nearest `<ImageFallback>`. */
export function FallbackImage(props: { alt: string; className?: string }) {
  return <img {...React.use(FallbackContext)} {...props} />;
}
