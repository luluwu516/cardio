const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&#039;": "'",
  "&#39;": "'",
};

/** YGOPRODeck sends some names HTML-encoded ("Legendary 5D&apos;s Decks"). Decodes
 *  one layer. `decode_entities` in schema.sql does the same; change both together. */
export function decodeEntities(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|apos|#0?39);/g, (e) => ENTITIES[e]);
}
