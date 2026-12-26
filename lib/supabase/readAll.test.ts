import { afterEach, expect, it, vi } from "vitest";

import { PAGE_ROWS, readAll } from "./readAll";

afterEach(() => vi.restoreAllMocks());

const table = Array.from({ length: 2 * PAGE_ROWS + 5 }, (_, i) => i);
const after = (last = -1) => table.slice(last + 1, last + 1 + PAGE_ROWS);

it("reads past the row limit, each page after the last row", async () => {
  const read = await readAll<number>("it", async (last) => ({
    data: after(last),
    error: null,
  }));
  expect(read).toEqual({ ok: true, data: table });
});

it("fails as a whole when a later page fails", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const read = await readAll<number>("your collection", async (last) =>
    last === undefined
      ? { data: after(), error: null }
      : { data: null, error: { message: "down" } },
  );
  expect(read).toEqual({
    ok: false,
    error: "Couldn't load your collection. Please try again in a few minutes.",
  });
});
