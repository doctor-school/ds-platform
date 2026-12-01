import { describe, expect, it } from "vitest";

import { AcademyHomeView } from "./academy-home-view";
import AcademyHomePage, { dynamic, metadata } from "./page";
import PublicAcademyChrome from "./@chrome/page";
import { AcademyShellHeader } from "../components/academy-shell-header";

describe("#1311 portal public front door", () => {
  it("029 EARS-1: renders the Academy home at /, read per request", () => {
    expect(AcademyHomePage().type).toBe(AcademyHomeView);
    expect(metadata.title).toBe("Академия Doctor.School");
    expect(dynamic).toBe("force-dynamic");
  });

  it("#1877 / #2180: the @chrome slot mounts the SHARED storefront header on /", () => {
    expect(PublicAcademyChrome().type).toBe(AcademyShellHeader);
  });
});
