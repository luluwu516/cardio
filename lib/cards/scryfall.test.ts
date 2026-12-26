import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getScryfallByIds, searchScryfall, type MtgSearchFilters } from "./scryfall";

const ids = Array.from({ length: 160 }, (_, i) => `id-${i}`);

describe("getScryfallByIds", () => {
  let sent: Array<{ at: number; ids: string[] }>;
  let failOn: number;

  beforeEach(() => {
    vi.useFakeTimers();
    sent = [];
    failOn = 0;
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const { identifiers } = JSON.parse(init.body as string) as {
        identifiers: Array<{ id: string }>;
      };
      sent.push({ at: Date.now(), ids: identifiers.map((i) => i.id) });
      if (sent.length === failOn) return new Response("", { status: 429 });
      return Response.json({ data: identifiers });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function run() {
    const result = getScryfallByIds(ids);
    await vi.runAllTimersAsync();
    return (await result).map((c) => c.id);
  }

  it("asks for 75 cards at a time, at least 500 ms apart", async () => {
    expect(await run()).toEqual(ids);
    expect(sent.map((s) => s.ids.length)).toEqual([75, 75, 10]);
    expect(sent[1].at - sent[0].at).toBeGreaterThanOrEqual(500);
    expect(sent[2].at - sent[1].at).toBeGreaterThanOrEqual(500);
  });

  it("stops at the first failure and keeps the cards it already has", async () => {
    failOn = 2;
    expect(await run()).toEqual(ids.slice(0, 75));
    expect(sent).toHaveLength(2);
  });
});

describe("searchScryfall", () => {
  afterEach(() => vi.unstubAllGlobals());

  async function sent(name: string, filters: MtgSearchFilters = {}) {
    let params = new URLSearchParams();
    vi.stubGlobal("fetch", async (url: string) => {
      params = new URL(url).searchParams;
      return Response.json({ data: [] });
    });
    await searchScryfall(name, filters);
    return params;
  }

  it.each([
    ["usd", undefined, "asc"],
    ["released", "asc", "asc"],
    ["usd", "desc", "desc"],
  ] as const)("sorts by %s with dir %s as %s", async (sort, dir, expected) => {
    const params = await sent("dragon", { sort, dir });
    expect(params.get("order")).toBe(sort);
    expect(params.get("dir")).toBe(expected);
  });

  it("sends neither order nor dir without a known sort", async () => {
    for (const filters of [{ dir: "desc" as const }, { sort: "bogus" }]) {
      const params = await sent("dragon", filters);
      expect(params.has("order")).toBe(false);
      expect(params.has("dir")).toBe(false);
    }
  });

  it.each([
    ["Fact or Fiction", 'Fact "or" Fiction'],
    ["Fact OR Fiction", 'Fact "OR" Fiction'],
    ["or", '"or"'],
    ['"Fact or Fiction"', '"Fact or Fiction"'],
    ['"Fact or Fiction" or Opt', '"Fact or Fiction" "or" Opt'],
    ['"Fact or', '"Fact or'],
    ["Oracle of Mul Daya", "Oracle of Mul Daya"],
    ["For Honor", "For Honor"],
  ])("sends the name %s as %s", async (name, q) => {
    expect((await sent(name)).get("q")).toBe(q);
  });

  it.each([
    ["draw", "o:draw"],
    ["draw)", 'o:"draw)"'],
    ["(draw", 'o:"(draw"'],
    ['gains "when this', `o:'gains "when this'`],
    [`can't "draw`, `o:"can't draw"`],
    ['"draw a card"', 'o:"draw a card"'],
    ["draw a card", 'o:"draw a card"'],
  ])("sends the keyword %s as %s", async (desc, q) => {
    expect((await sent("", { desc })).get("q")).toBe(q);
  });
});
