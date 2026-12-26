import { beforeEach, describe, expect, it, vi } from "vitest";

const DECK = "/decks/1";
const LABEL = "Dark Magician: 1 → 2";
const storage = new Map<string, string>();

vi.stubGlobal("localStorage", {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => void storage.set(key, value),
  removeItem: (key: string) => void storage.delete(key),
});

/** Loads the module again, as a full page load does. */
async function load() {
  vi.resetModules();
  return import("./unconfirmedSaves");
}

let app: Awaited<ReturnType<typeof load>>;
beforeEach(async () => {
  storage.clear();
  app = await load();
});
const shown = () => app.unconfirmedSaves().map((s) => [s.label, s.running, s.error]);

describe("saves the server hasn't confirmed", () => {
  it("are left to the page while the user is on it", () => {
    const page = new app.PageSaves(DECK);
    page.start("a", LABEL).failed("No.");
    page.keepOnly(["a"]);
    expect(shown()).toEqual([]);
    page.leave();
    expect(shown()).toEqual([[LABEL, false, "No."]]);
  });

  it("show how they end after the user has left", () => {
    const page = new app.PageSaves(DECK);
    const saved = page.start("a", LABEL);
    const lost = page.start("b", "Note for Kuriboh");
    page.leave();
    expect(shown()).toEqual([
      [LABEL, true, null],
      ["Note for Kuriboh", true, null],
    ]);
    saved.saved();
    lost.failed(null);
    expect(shown()).toEqual([["Note for Kuriboh", false, null]]);
  });

  it("are still known after a full page load, as unanswered", async () => {
    new app.PageSaves(DECK).start("a", LABEL);
    app = await load();
    expect(shown()).toEqual([[LABEL, false, null]]);
  });

  it("include one that starts while the page closes, like a note", () => {
    const page = new app.PageSaves(DECK);
    page.leave();
    page.start("a", LABEL);
    expect(shown()).toEqual([[LABEL, true, null]]);
  });

  it("are forgotten once the page has settled them", () => {
    const page = new app.PageSaves(DECK);
    page.start("a", LABEL).failed(null);
    page.start("b", "running");
    page.keepOnly([]); // the user cancelled `a`; `b` has only just started
    page.leave();
    expect(shown()).toEqual([["running", true, null]]);
  });

  it("follow the newest try of the same thing", () => {
    const first = new app.PageSaves(DECK);
    const old = first.start("a", LABEL);
    first.leave();
    const retry = new app.PageSaves(DECK).start("a", "Dark Magician: 1 → 3");
    old.saved();
    expect(storage.size).toBe(1);
    retry.saved();
    expect(storage.size).toBe(0);
  });

  it("are all forgotten when the user signs out", () => {
    const page = new app.PageSaves(DECK);
    page.start("a", LABEL);
    page.leave();
    app.forgetAllSaves();
    expect(shown()).toEqual([]);
    expect(storage.size).toBe(0);
  });
});
