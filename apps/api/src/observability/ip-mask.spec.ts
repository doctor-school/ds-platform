import { describe, expect, it } from "vitest";
import { maskIpPrefix } from "./ip-mask.js";

describe("maskIpPrefix (#4331)", () => {
  it("masks an IPv4 address to its /24 network", () => {
    expect(maskIpPrefix("203.0.113.77")).toBe("203.0.113.0/24");
  });

  it("masks an IPv6 address to its /48 prefix", () => {
    expect(maskIpPrefix("2001:db8:abcd:12:1:2:3:4")).toBe("2001:db8:abcd::/48");
    expect(maskIpPrefix("2001:DB8::1")).toBe("2001:db8:0::/48");
    expect(maskIpPrefix("::1")).toBe("0:0:0::/48");
  });

  it("treats an IPv4-mapped IPv6 address as the IPv4 it carries", () => {
    expect(maskIpPrefix("::ffff:198.51.100.23")).toBe("198.51.100.0/24");
    expect(maskIpPrefix("::FFFF:198.51.100.23")).toBe("198.51.100.0/24");
  });

  it("keeps only the /48 of a hex-form IPv4-mapped or zoned IPv6 address, never the full address", () => {
    expect(maskIpPrefix("::ffff:c633:6417")).toBe("0:0:0::/48");
    expect(maskIpPrefix("fe80:1:2:3::4%eth0")).toBe("fe80:1:2::/48");
  });

  it("returns null for garbage, empty or absent input", () => {
    expect(maskIpPrefix(undefined)).toBeNull();
    expect(maskIpPrefix(null)).toBeNull();
    expect(maskIpPrefix("")).toBeNull();
    expect(maskIpPrefix("not-an-ip")).toBeNull();
    expect(maskIpPrefix("300.1.2.3")).toBeNull();
    expect(maskIpPrefix("1.2.3")).toBeNull();
  });
});
