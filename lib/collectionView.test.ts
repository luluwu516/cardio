import { describe, expect, it } from "vitest";

import { changeView, readView, viewUrl } from "./collectionView";

const read = (search: string) => readView(new URLSearchParams(search));

describe("the collection view in the URL", () => {
  it("round-trips every filter, the sort and the page", () => {
    const url =
      "/collection?game=MTG&q=dark&type=Creature&kw=draw&variant=Foil&attr=DARK&race=Dragon&level=4&colors=WU&sort=set%3Adesc&page=5";
    expect(viewUrl(read(url.split("?")[1]))).toBe(url);
  });

  it("leaves the defaults out", () => {
    expect(viewUrl(read(""))).toBe("/collection");
    expect(viewUrl(read("game=YGO&sort=name:asc&page=1"))).toBe("/collection");
  });

  it.each(["0", "-3", "1.5", "abc", "", "1e99"])("opens page 1 for page=%s", (page) => {
    expect(read(`page=${page}`).page).toBe(1);
  });

  it("opens the advanced panel only when one of its filters is set", () => {
    expect(read("q=dark&page=2").showAdvanced).toBe(false);
    expect(read("race=Dragon").showAdvanced).toBe(true);
  });
});

describe("changeView", () => {
  const onPage5 = read("game=MTG&page=5");

  it("goes back to page 1 for a new filter or sort", () => {
    expect(changeView(onPage5, { query: "x" }).page).toBe(1);
    expect(changeView(onPage5, { sortKey: "set", sortDir: "asc" }).page).toBe(1);
  });

  it("keeps the page when only the panel opens", () => {
    expect(changeView(onPage5, { showAdvanced: true }).page).toBe(5);
    expect(changeView(onPage5, { page: 6 }).page).toBe(6);
  });
});
