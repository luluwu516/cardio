/** Phone keyboards type curly quotes, but card names and texts use straight ones,
 *  and YGOPRODeck finds nothing for "Harpie’s". Use it when comparing or sending,
 *  never on an input's value: changing that while typing moves the cursor. */
export function straightQuotes(text: string): string {
  return text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
}
