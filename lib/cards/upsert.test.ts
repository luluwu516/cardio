import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { applyDelta } from "@/app/search/actions";
import { changeDeckCardQuantity } from "@/app/decks/actions";
import { callAction } from "@/lib/actionResult";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/auth", () => ({
  requireUser: async () => ({
    supabase: createClient("https://db.test", "anon"),
    user: { id: "me" },
  }),
}));

type Row = Record<string, unknown>;
let cards: Row[];
let calls: string[];
/** What the database answers instead, by "METHOD table". */
let answers: Record<string, () => Response>;
/** Another device, right after our insert was checked. */
let onInsertCard: () => void;

const API_CARD = {
  id: 7,
  name: "Test Fusion",
  type: "Fusion Monster",
  desc: "",
  frameType: "fusion",
  card_images: [],
};
const refused = () =>
  Response.json({ code: "42501", message: "no" }, { status: 403 });
const noReply = () => {
  throw new TypeError("fetch failed");
};

beforeEach(() => {
  cards = [];
  calls = [];
  answers = {};
  onInsertCard = () => {};
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    if (url.host !== "db.test") {
      calls.push("card API");
      if (answers["card API"]) return answers["card API"]();
      return Response.json({ data: [API_CARD] });
    }
    const table = url.pathname.split("/").at(-1)!;
    const method = init?.method ?? "GET";
    const call = `${method} ${table}`;
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (method !== "GET") calls.push(body ? `${call} ${body.board ?? ""}`.trim() : call);
    if (answers[call]) return answers[call]();
    if (method === "POST" && table === "cards") {
      expect(url.searchParams.get("on_conflict")).toBe("game,external_id");
      expect(new Headers(init?.headers).get("prefer")).toContain("resolution=ignore-duplicates");
      onInsertCard();
      if (cards.length === 0) cards.push({ ...body, id: "ours" });
      return new Response(null, { status: 201 });
    }
    if (method === "POST") {
      expect(body.card_id).toBe(cards[0].id);
      return Response.json([{ id: "row", card_id: body.card_id }], { status: 201 });
    }
    if (method !== "GET") return Response.json([]);
    if (table === "cards") return Response.json(one(init, cards));
    if (table === "decks") {
      return Response.json(one(init, [{ id: "deck", game: "YGO", is_wishlist: false }]));
    }
    return Response.json(one(init, []));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// .single() asks for one object, .maybeSingle() for a list.
function one(init: RequestInit | undefined, rows: Row[]) {
  const accept = new Headers(init?.headers).get("accept") ?? "";
  return accept.includes("vnd.pgrst.object") ? rows[0] : rows;
}

const FIRST = { expected: 0, target: 1 };
const DB_PROBLEM = "This wasn't saved because the database had a problem";

describe.each([
  {
    name: "the collection",
    row: "POST user_cards",
    save: (change = FIRST) => callAction(applyDelta, "YGO", "7", "Common", change),
  },
  {
    name: "a deck",
    row: "POST deck_cards",
    save: (change = FIRST) =>
      callAction(changeDeckCardQuantity, "deck", "YGO", "7", change),
  },
])("saving a card in $name", ({ row, save }) => {
  const sent = () => calls.map((c) => c.split(" ").slice(0, 2).join(" "));

  it("caches a card that no one has yet", async () => {
    expect(await save()).toEqual({ saved: true, quantity: 1 });
    expect(sent().slice(0, 3)).toEqual(["card API", "POST cards", row]);
    expect(cards).toHaveLength(1);
  });

  it("uses the row of another device that cached it first", async () => {
    onInsertCard = () => cards.push({ id: "theirs", type: "Fusion Monster" });
    expect(await save()).toEqual({ saved: true, quantity: 1 });
    expect(cards.map((c) => c.id)).toEqual(["theirs"]);
  });

  it("doesn't fetch or write a card that is cached", async () => {
    cards = [{ id: "cached", type: "Fusion Monster" }];
    await save();
    expect(sent()[0]).toBe(row);
  });

  it.each([
    { expected: 1, target: 2 },
    { expected: 1, target: 0 },
  ])("never caches a card for $expected → $target", async (change) => {
    expect(await save(change)).toEqual({ saved: change.target === 0, quantity: 0 });
    expect(calls).toEqual([]);
  });

  it("creates nothing when the card API fails", async () => {
    answers["card API"] = () => new Response(null, { status: 500 });
    await expect(save()).rejects.toThrow();
    expect(sent()).toEqual(["card API"]);
  });

  it.each([refused, noReply])("says it wasn't saved when caching fails", async (answer) => {
    answers["POST cards"] = answer;
    await expect(save()).rejects.toThrow(DB_PROBLEM);
    expect(sent()).not.toContain(row);
  });

  it("tells a refused save from one that may have worked", async () => {
    answers[row] = refused;
    await expect(save()).rejects.toThrow(DB_PROBLEM);
    answers[row] = noReply;
    await expect(save()).rejects.toThrow("this may already be saved");
  });
});

it("picks the board from the card's type, cached or not", async () => {
  const save = () => callAction(changeDeckCardQuantity, "deck", "YGO", "7", FIRST);
  await save();
  expect(calls).toContain("POST deck_cards extra");
  cards = [{ id: "cached", type: "Spell Card" }];
  calls = [];
  await save();
  expect(calls).toContain("POST deck_cards main");
});
