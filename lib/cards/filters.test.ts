import { describe, it, expect } from "vitest";

import { hasAnyFilter } from "./filters";

describe("hasAnyFilter", () => {
  it("ignores sort order, which alone would match every card", () => {
    expect(hasAnyFilter({})).toBe(false);
    expect(hasAnyFilter({ sort: "atk", dir: "desc" })).toBe(false);
  });

  it("detects a real filter, with or without a sort", () => {
    expect(hasAnyFilter({ atkMax: "1000" })).toBe(true);
    expect(hasAnyFilter({ sort: "atk", set: "LOB" })).toBe(true);
  });

  it("treats empty strings as unset", () => {
    expect(hasAnyFilter({ type: "", set: "" })).toBe(false);
  });
});
