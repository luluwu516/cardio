import { describe, expect, it } from "vitest";

import { mtgPrice, ygoPrice } from "./price";
import type { ScryfallCard } from "./scryfall";
import type { YgoCard } from "./ygoprodeck";

describe("mtgPrice", () => {
  it.each([
    [{ usd: "1.5", usd_foil: "9.00", usd_etched: "8.00" }, "$1.50"],
    [{ usd: null, usd_foil: "9.00", usd_etched: "8.00" }, "$9.00 Foil"],
    [{ usd: null, usd_foil: null, usd_etched: "8.00" }, "$8.00 Etched"],
    [{ usd: null, usd_foil: null, usd_etched: null }, null],
    [{ usd: "0.00", usd_foil: null }, null],
    [undefined, null],
  ])("%j → %s", (prices, expected) => {
    expect(mtgPrice({ prices } as ScryfallCard)).toBe(expected);
  });
});

describe("ygoPrice", () => {
  const card = (tcgplayer_price?: string) =>
    ({ card_prices: tcgplayer_price ? [{ tcgplayer_price }] : [] }) as unknown as YgoCard;

  it("marks the price as an estimate", () => {
    expect(ygoPrice(card("0.25"))).toBe("~$0.25 TCGplayer est.");
  });

  it("has none for 0 or a missing price", () => {
    expect(ygoPrice(card("0.00"))).toBeNull();
    expect(ygoPrice(card())).toBeNull();
    expect(ygoPrice({} as YgoCard)).toBeNull();
  });
});
