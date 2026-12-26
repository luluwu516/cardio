import { straightQuotes } from "./straightQuotes";

/** Removes what people leave out when they type a name: accents and symbols, so
 *  "evil twin" is in "Evil★Twin" and "elan" in "Élan". Letters of every script
 *  stay. Can be empty, when the text has only symbols. */
function simplify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // accents, not the voicing marks of kana
    .normalize("NFC")
    .toLowerCase()
    .replace(/'/g, "") // "harpies" finds "Harpie's"
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

/** Matches names against what the user typed. The exact text always counts too, so
 *  "★" still finds names with that symbol. */
export function nameMatcher(typed: string): (name: string) => boolean {
  const exact = straightQuotes(typed).trim().toLowerCase();
  const simple = simplify(straightQuotes(typed));
  return (name) =>
    name.toLowerCase().includes(exact) ||
    (simple !== "" && simplify(name).includes(simple));
}
