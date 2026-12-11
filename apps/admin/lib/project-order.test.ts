import { describe, expect, it } from "vitest";

import {
  isProjectOrderChanged,
  moveProjectOrderItem,
  projectOrderSaveRefusal,
} from "@/lib/project-order";

const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];

describe("030 «Порядок показа» editing state", () => {
  it("030 EARS-5: when the operator moves a project up or down, system shall swap it with its neighbour", () => {
    expect(moveProjectOrderItem(rows, 1, "up").map((r) => r.id)).toEqual([
      "b",
      "a",
      "c",
    ]);
    expect(moveProjectOrderItem(rows, 1, "down").map((r) => r.id)).toEqual([
      "a",
      "c",
      "b",
    ]);
  });

  it("030 EARS-5: when a move would leave the list, system shall keep the order unchanged", () => {
    expect(moveProjectOrderItem(rows, 0, "up")).toBe(rows);
    expect(moveProjectOrderItem(rows, 2, "down")).toBe(rows);
    expect(moveProjectOrderItem(rows, 7, "up")).toBe(rows);
  });

  it("030 EARS-5: system shall offer a save only while the local order differs from the saved one", () => {
    expect(isProjectOrderChanged(rows, rows)).toBe(false);
    expect(isProjectOrderChanged(rows, [...rows])).toBe(false);
    expect(
      isProjectOrderChanged(rows, moveProjectOrderItem(rows, 1, "up")),
    ).toBe(true);
    expect(
      isProjectOrderChanged(
        moveProjectOrderItem(rows, 1, "up"),
        moveProjectOrderItem(moveProjectOrderItem(rows, 1, "up"), 0, "down"),
      ),
    ).toBe(true);
  });

  it("030 EARS-5: when the save is refused because the order or the set moved since the read, system shall read it as a stale list", () => {
    expect(
      projectOrderSaveRefusal({
        statusCode: 412,
        errorCode: "PRECONDITION_FAILED",
      }),
    ).toBe("stale");
    expect(
      projectOrderSaveRefusal({
        statusCode: 400,
        errorCode: "VALIDATION_FAILED",
        fieldErrors: [{ path: "ids", message: "x" }],
      }),
    ).toBe("stale");
    expect(
      projectOrderSaveRefusal({
        statusCode: 400,
        errorCode: "VALIDATION_FAILED",
        fieldErrors: [{ path: "other", message: "x" }],
      }),
    ).toBe("failed");
    expect(projectOrderSaveRefusal({ statusCode: 500 })).toBe("failed");
    expect(projectOrderSaveRefusal(undefined)).toBe("failed");
  });
});
