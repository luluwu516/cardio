import { describe, expect, it } from "vitest";

import { isAuthOutage } from "./outage";

describe("isAuthOutage", () => {
  it.each([undefined, 0, 429, 500, 503, 522])("status %s is an outage", (status) => {
    expect(isAuthOutage({ status })).toBe(true);
  });

  // 400 is also what supabase-js reports when there is no session at all.
  it.each([400, 401, 403, 404])("status %s is an answer", (status) => {
    expect(isAuthOutage({ status })).toBe(false);
  });

  it("is false without an error", () => {
    expect(isAuthOutage(null)).toBe(false);
  });
});
