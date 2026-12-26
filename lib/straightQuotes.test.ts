import { expect, it } from "vitest";

import { straightQuotes } from "./straightQuotes";

it("turns curly quotes into straight ones and leaves the rest alone", () => {
  expect(straightQuotes("Harpie’s ‘Pet’ “Dragon”")).toBe(`Harpie's 'Pet' "Dragon"`);
  expect(straightQuotes(`Maxx "C" – Evil★Twin's`)).toBe(`Maxx "C" – Evil★Twin's`);
});
