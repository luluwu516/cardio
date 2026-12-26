import { beforeEach, describe, expect, it, vi } from "vitest";

import { loadFailed, notSaved, saveFailed } from "./dbError";

const log = vi.spyOn(console, "error").mockImplementation(() => {});
beforeEach(() => log.mockClear());

describe("errors shown to the user", () => {
  const lost = { message: "TypeError: fetch failed", code: "" };
  const refused = { message: "canceling statement due to statement timeout", code: "57014" };

  it("never contain the original text, which goes to the log", () => {
    for (const text of [loadFailed("your decks", lost), notSaved(lost), saveFailed(refused)]) {
      expect(text).not.toMatch(/fetch failed|statement/);
      expect(text).toContain("try again");
    }
    expect(log.mock.calls.flat().join()).toContain("fetch failed");
  });

  it("say that a write without an answer may be saved", () => {
    expect(saveFailed(lost)).toContain("may already be saved");
    expect(saveFailed(lost, "Check your decks.")).toBe("Check your decks.");
    expect(saveFailed(refused, "Check your decks.")).toContain("wasn't saved");
  });

  it("are logged without values the user entered", () => {
    notSaved({
      code: "22P02",
      message: 'invalid input syntax for type integer: "my\nsecret"',
      details: "Key (note)=(my secret)",
    } as Parameters<typeof notSaved>[0]);
    expect(log.mock.calls.flat().join()).not.toContain("secret");
  });
});
