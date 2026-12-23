import { describe, expect, it } from "vitest";
import { followQuery, searchText, sendQuery } from "./search-text";

/** 051 EARS-5 / EARS-7 — the field keeps what is typed while the query catches up. */
describe("051 EARS-5 the text of a list search", () => {
  it("051 EARS-5: the text stays as typed while the query still holds the old value", () => {
    const sent = sendQuery(searchText("отмен"), "отменить ");
    expect(followQuery(sent, "отмен").text).toBe("отменить ");
    expect(followQuery(sent, "отменить").text).toBe("отменить ");
  });

  it("051 EARS-5: an earlier query that lands after a later one was sent changes nothing", () => {
    let state = sendQuery(searchText(""), "отменить");
    state = sendQuery(state, "отменить меро");
    state = followQuery(state, "отменить");
    expect(state.text).toBe("отменить меро");
    state = followQuery(state, "отменить меро");
    expect(state.text).toBe("отменить меро");
  });

  it("051 EARS-7: a query changed from outside takes the field over", () => {
    let state = followQuery(sendQuery(searchText(""), "эфир "), "эфир");
    state = followQuery(state, "");
    expect(state.text).toBe("");
    // The value a finished search held before is outside too, not a late echo.
    state = followQuery(state, "эфир");
    expect(state.text).toBe("эфир");
  });

  it("051 EARS-7: the same query is the same state, so a render does not repeat", () => {
    const state = searchText("эфир");
    expect(followQuery(state, "эфир")).toBe(state);
  });
});
