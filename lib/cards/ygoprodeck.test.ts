import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getYgoBanlist,
  searchYgo,
  type YgoCard,
  type YgoSearchFilters,
} from "./ygoprodeck";

const card = (id: number, name: string, stats: Partial<YgoCard> = {}) =>
  ({ id, name, ...stats }) as YgoCard;

// Found by name.
const named = [
  card(1, "Twin Zero", { atk: 0, def: 0, level: 0 }),
  card(2, "Twin Link", { atk: 1500, def: null, level: 0, linkval: 2 }),
  card(3, "Twin Big", { atk: 3000, def: 2500, level: 8 }),
];
// Found through the archetype; one of them by name as well.
const related = [
  card(3, "Twin Big", { atk: 3000, def: 2500, level: 8 }),
  card(4, "Spell"),
  card(5, "Unknown", { atk: -1, def: -1, level: 10 }),
  card(6, "B Mid", { atk: 1500, def: 1000, level: 4 }),
  card(7, "A Mid", { atk: 1500, def: 1000, level: 4 }),
];

afterEach(() => vi.unstubAllGlobals());

describe("searchYgo", () => {
  async function search(filters: YgoSearchFilters, limit = 30) {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("archetypes.php"))
        return Response.json([{ archetype_name: "Evil★Twin" }]);
      const params = new URL(url).searchParams;
      return Response.json({ data: params.has("archetype") ? related : named });
    });
    return (await searchYgo("evil twin", limit, filters)).map((c) => c.name);
  }

  it("lists name matches before archetype matches without a sort", async () => {
    const names = [...named, ...related.slice(1)].map((c) => c.name);
    expect(await search({})).toEqual(names);
    expect(await search({ dir: "desc" })).toEqual(names);
  });

  it.each([
    ["atk", "asc", ["Twin Zero", "A Mid", "B Mid", "Twin Link", "Twin Big", "Spell", "Unknown"]],
    ["atk", "desc", ["Twin Big", "A Mid", "B Mid", "Twin Link", "Twin Zero", "Spell", "Unknown"]],
    ["def", "asc", ["Twin Zero", "A Mid", "B Mid", "Twin Big", "Spell", "Twin Link", "Unknown"]],
    ["def", "desc", ["Twin Big", "A Mid", "B Mid", "Twin Zero", "Spell", "Twin Link", "Unknown"]],
    ["level", "asc", ["Twin Zero", "A Mid", "B Mid", "Twin Big", "Unknown", "Spell", "Twin Link"]],
    ["level", "desc", ["Unknown", "Twin Big", "A Mid", "B Mid", "Twin Zero", "Spell", "Twin Link"]],
    ["name", "asc", ["A Mid", "B Mid", "Spell", "Twin Big", "Twin Link", "Twin Zero", "Unknown"]],
    ["name", "desc", ["Unknown", "Twin Zero", "Twin Link", "Twin Big", "Spell", "B Mid", "A Mid"]],
  ] as const)("sorts the merged results by %s %s", async (sort, dir, expected) => {
    expect(await search({ sort, dir })).toEqual(expected);
  });

  it.each([
    [{ atkMax: 1500 }, ["Twin Zero", "Twin Link", "B Mid", "A Mid"]],
    [{ atkMin: 0, atkMax: 0 }, ["Twin Zero"]],
    [{ defMax: 1000 }, ["Twin Zero", "B Mid", "A Mid"]],
    [{ defMin: 0, defMax: 0 }, ["Twin Zero"]],
  ])("leaves out ? and cards without the number for %j", async (filters, expected) => {
    expect(await search(filters)).toEqual(expected);
  });

  it("sorts before applying the limit", async () => {
    expect(await search({ sort: "atk", dir: "desc" }, 2)).toEqual(["Twin Big", "A Mid"]);
  });
});

describe("getYgoBanlist", () => {
  it("maps passcodes to their TCG status", async () => {
    vi.stubGlobal("fetch", async () =>
      Response.json({
        data: [
          card(1, "A", { banlist_info: { ban_tcg: "Forbidden" } }),
          card(2, "B", { banlist_info: {} }),
        ],
      }),
    );
    expect([...(await getYgoBanlist())]).toEqual([["1", "Forbidden"]]);
  });

  it("is empty when YGOPRODeck fails", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 500 }));
    expect((await getYgoBanlist()).size).toBe(0);
  });
});
