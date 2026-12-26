import type { ScryfallCard } from "./scryfall";
import type { YgoCard } from "./ygoprodeck";

// "0.00" is YGOPRODeck's way of saying that it has no price.
function dollars(value: string | null | undefined): string | null {
  const n = parseFloat(value ?? "");
  return n > 0 ? `$${n.toFixed(2)}` : null;
}

/** The price Scryfall sorts by (`order=usd`): nonfoil, or else foil, or else etched. */
export function mtgPrice({ prices }: ScryfallCard): string | null {
  const usd = dollars(prices?.usd);
  if (usd) return usd;
  const foil = dollars(prices?.usd_foil);
  if (foil) return `${foil} Foil`;
  const etched = dollars(prices?.usd_etched);
  return etched && `${etched} Etched`;
}

/** One price for the whole card, whatever the rarity, so it's only an estimate. */
export function ygoPrice(card: YgoCard): string | null {
  const price = dollars(card.card_prices?.[0]?.tcgplayer_price);
  return price && `~${price} TCGplayer est.`;
}
