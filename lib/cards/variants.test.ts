import { describe, it, expect } from "vitest";

import {
  mtgVariantsForCard,
  resolveTypedRarity,
  ygoVariantsForCard,
} from "./variants";
import type { YgoCard } from "./ygoprodeck";

// ygoVariantsForCard is the public surface over the (private) rarity
// normalizer, so testing it exercises the junk denylist, canonical mapping,
// unknown-kept behaviour, dedupe and ordering in one place.
function card(rarities: Array<string | undefined>): YgoCard {
  return {
    card_sets: rarities.map((r) => ({ set_rarity: r })),
  } as unknown as YgoCard;
}

describe("ygoVariantsForCard", () => {
  it("drops junk rarities like 'New' and falls back to Common", () => {
    expect(ygoVariantsForCard(card(["New"]))).toEqual(["Common"]);
  });

  it.each(["Reprint", "New artwork", "European & Oceanian debut", "force-SMW"])(
    "drops %s, which isn't a rarity",
    (junk) => {
      expect(ygoVariantsForCard(card(["Rare", junk]))).toEqual(["Rare"]);
    },
  );

  it("drops non-letter values", () => {
    expect(ygoVariantsForCard(card(["123"]))).toEqual(["Common"]);
  });

  it("canonicalises casing and spacing", () => {
    expect(ygoVariantsForCard(card(["super  rare"]))).toEqual(["Super Rare"]);
  });

  it("orders known rarities by hierarchy regardless of input order", () => {
    expect(ygoVariantsForCard(card(["Ultra Rare", "Common"]))).toEqual([
      "Common",
      "Ultra Rare",
    ]);
  });

  it("dedupes repeated rarities", () => {
    expect(ygoVariantsForCard(card(["Rare", "Rare"]))).toEqual(["Rare"]);
  });

  it("keeps an unknown-but-plausible rarity, appended after known ones", () => {
    const out = ygoVariantsForCard(card(["Mega Rare", "Common"]));
    expect(out[0]).toBe("Common");
    expect(out).toContain("Mega Rare");
  });

  it("defaults to Common when a card has no printings", () => {
    expect(ygoVariantsForCard(card([]))).toEqual(["Common"]);
  });
});

describe("mtgVariantsForCard", () => {
  it("names each finish once, plain ones first", () => {
    const finishes = ["etched", "foil", "nonfoil", "foil"];
    expect(mtgVariantsForCard({ finishes })).toEqual(["Nonfoil", "Foil", "Etched"]);
  });

  it("falls back to Nonfoil", () => {
    expect(mtgVariantsForCard({})).toEqual(["Nonfoil"]);
  });
});

describe("resolveTypedRarity", () => {
  it.each([
    ["secret rare", "Secret Rare"],
    ["  Secret   RARE ", "Secret Rare"],
    ["Collector’s Rare", "Collector's Rare"],
  ])("turns %j into %j", (typed, name) => {
    expect(resolveTypedRarity(typed, [])).toBe(name);
    expect(resolveTypedRarity(typed, [name])).toBe(name);
  });

  // Otherwise copies stored under the wrong spelling could never be moved.
  it("offers the official name when only another spelling is shown", () => {
    expect(resolveTypedRarity("secret rare", ["secret rare"])).toBe("Secret Rare");
    expect(resolveTypedRarity("Secret Rare", ["secret rare"])).toBe("Secret Rare");
  });

  it("joins the shown spelling of an unknown rarity", () => {
    expect(resolveTypedRarity("mega  rare", ["Common", "Mega Rare"])).toBe("Mega Rare");
    expect(resolveTypedRarity("Mega Rare", ["mega rare", "Mega Rare"])).toBe("Mega Rare");
    expect(resolveTypedRarity(" Mega Rare ", ["Common"])).toBe("Mega Rare");
  });

  it.each(["New", "reprint", "NEW  ARTWORK", "123", " "])(
    "refuses %j, even if the card is stored under it",
    (typed) => {
      expect(resolveTypedRarity(typed, ["New", "Reprint"])).toBeNull();
    },
  );
});
