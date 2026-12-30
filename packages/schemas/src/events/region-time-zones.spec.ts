import { describe, expect, it } from "vitest";
import { timeZoneOffsetMinutes, zoneLabelOf } from "./event-time.js";
import { isTimeZoneName } from "./event-wall-clock.js";
import {
  REGION_TIME_ZONE_FIAS_IDS,
  regionTimeZones,
} from "./region-time-zones.js";

const YAKUTIA = "c225d3db-1db6-4063-ace0-b3fe9ea3805f";
const AT = new Date("2027-04-23T09:00:00Z");

describe("region-time-zones (007 EARS-26)", () => {
  it("007 EARS-26: every region of the book has a zone the runtime knows", () => {
    // 85 subjects of the federation and Байконур.
    expect(REGION_TIME_ZONE_FIAS_IDS).toHaveLength(86);
    for (const id of REGION_TIME_ZONE_FIAS_IDS) {
      expect(id).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u);
      const zones = regionTimeZones(id);
      expect(zones.length).toBeGreaterThan(0);
      for (const zone of zones) expect(isTimeZoneName(zone)).toBe(true);
    }
  });

  it("007 EARS-26: only Yakutia lives by three zones, the main one first", () => {
    const several = REGION_TIME_ZONE_FIAS_IDS.filter(
      (id) => regionTimeZones(id).length > 1,
    );
    expect(several).toEqual([YAKUTIA]);
    expect(regionTimeZones(YAKUTIA).map((z) => zoneLabelOf(z, AT))).toEqual([
      "МСК+6",
      "МСК+7",
      "МСК+8",
    ]);
  });

  it.each([
    ["Калининградская область", "90c7181e-724f-41b3-b6c6-bd3ec7ae3f30", 2],
    ["Москва", "0c5b2444-70a0-4932-980c-b4dc0d3f02b5", 3],
    ["Татарстан", "0c089b04-099e-4e0e-955a-6bf1ce525f1a", 3],
    ["Самарская область", "df3d7359-afa9-4aaa-8ff9-197e73906b1c", 4],
    ["Свердловская область", "92b30014-4d52-4e2e-892d-928142b924bf", 5],
    ["Омская область", "05426864-466d-41a3-82c4-11e61cdc98ce", 6],
    ["Новосибирская область", "1ac46b49-3209-4814-b7bf-a509ea1aecd9", 7],
    ["Иркутская область", "6466c988-7ce3-45e5-8b97-90ae16cb1249", 8],
    ["Забайкальский край", "b6ba5716-eb48-401b-8443-b197c9578734", 9],
    ["Приморский край", "43909681-d6e1-432d-b61f-ddac393cb5da", 10],
    ["Сахалинская область", "aea6280f-4648-460f-b8be-c2bc18923191", 11],
    ["Камчатский край", "d02f30fc-83bf-4c0f-ac2b-5729a866a207", 12],
  ])("007 EARS-26: %s (%s) is at UTC+%s", (_name, id, hours) => {
    expect(timeZoneOffsetMinutes(regionTimeZones(id)[0]!, AT)).toBe(hours * 60);
  });

  it("007 EARS-26: a region that is not in the table has no zone", () => {
    expect(regionTimeZones("00000000-0000-4000-8000-000000000000")).toEqual([]);
  });
});
