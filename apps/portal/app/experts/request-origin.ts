import { headers } from "next/headers";

/** The address the visitor opened the site at; the proxy in front names the scheme. */
export async function requestOrigin(): Promise<URL> {
  const request = await headers();
  const scheme = request.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return new URL(
    `${scheme === "https" ? "https" : "http"}://${request.get("host") ?? "localhost"}`,
  );
}
