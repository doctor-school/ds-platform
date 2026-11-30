import { isIPv4, isIPv6 } from "node:net";

/**
 * The one IP-masking rule for logs and the audit ledger (#4331): an IPv4
 * address becomes its `/24` network (`a.b.c.0/24`), an IPv6 address its `/48`
 * prefix, and an IPv4-mapped IPv6 address (`::ffff:a.b.c.d`) is read as the IPv4
 * it carries. The /24 is the same network the session fingerprint binds
 * (`ipToNet24`, ADR-0001 §6), so a `fingerprint_mismatch` row records exactly
 * the evidence the refusal was decided on — and never the full host address.
 *
 * Anything that is not a valid address (absent, empty, garbage) is `null`: a
 * row or log line records "unknown", never a raw unvalidated string.
 */
export function maskIpPrefix(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  const candidate = mapped ? mapped[1]! : ip;
  if (isIPv4(candidate)) {
    const [a, b, c] = candidate.split(".");
    return `${a}.${b}.${c}.0/24`;
  }
  if (isIPv6(ip)) {
    const hextets = expandIPv6(ip).slice(0, 3);
    return `${hextets.join(":")}::/48`;
  }
  return null;
}

/** Expand a valid IPv6 literal to its eight hextets (lower-case, no leading zeros). */
function expandIPv6(ip: string): string[] {
  const zoneless = ip.split("%")[0]!.toLowerCase();
  const [head, tail] = zoneless.split("::") as [string, string | undefined];
  const left = head === "" ? [] : head.split(":");
  const right = tail === undefined || tail === "" ? [] : tail.split(":");
  // An embedded dotted IPv4 tail occupies two hextets; the /48 never reads it,
  // so it only needs to count toward the length.
  const width = (parts: string[]): number =>
    parts.reduce((n, p) => n + (p.includes(".") ? 2 : 1), 0);
  const fill =
    tail === undefined
      ? []
      : Array<string>(8 - width(left) - width(right)).fill("0");
  return [...left, ...fill, ...right].map((h) =>
    h.includes(".") ? h : String(parseInt(h, 16).toString(16)),
  );
}
