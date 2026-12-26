import { describe, expect, it } from "vitest";

import {
  addResults,
  buildBackup,
  cardFromRow,
  hasCardData,
  importBatches,
  importedText,
  NOTHING_IMPORTED,
  readDeckRow,
  rowsFromCsv,
  skippedText,
  type BackupDeck,
  type BackupOwned,
  type ImportRow,
} from "./backup";

const full: BackupOwned = {
  quantity: 3,
  variant: "Quarter Century, Secret Rare",
  created_at: "2026-01-02T03:04:05.678901+00:00",
  card: {
    game: "YGO",
    external_id: "89631139",
    name: 'Card, "X" 青眼',
    type: "Normal Monster",
    frame_type: "normal",
    description: 'line1\r\nline2, "quoted"',
    image_url: "https://example.com/a.jpg",
    mana_cost: "{U}",
    attribute: "LIGHT",
    raw: { id: 89631139, desc: 'a "b",\r\nc', card_sets: [{ set_rarity: "New" }] },
  },
};
const sparse: BackupOwned = {
  quantity: 1,
  variant: "Foil",
  created_at: "2026-02-03T00:00:00+00:00",
  card: {
    game: "MTG",
    external_id: "1cb1ac28-ee04-4892-97ea-2cfdebbafcad",
    name: "Island",
    type: null,
    frame_type: null,
    description: null,
    image_url: null,
    mana_cost: null,
    attribute: null,
    raw: { id: "1cb1ac28" },
  },
};
const flat = ({ card, ...owned }: BackupOwned) => ({ ...card, ...owned });
const row = rowsFromCsv(buildBackup([full], [], []))[0];

const deck: BackupDeck = {
  id: "0b8f1c52-6a0e-4a53-9d5b-0d1f8f1f2a11",
  name: 'Blue-Eyes, "v2" 青眼',
  game: "YGO",
  is_wishlist: false,
};
const wishlist: BackupDeck = {
  id: "7c1d2e3f-1111-4222-8333-944445555666",
  name: "Buy",
  game: "MTG",
  is_wishlist: true,
};
// The deck columns as the file holds them.
const inFile = (d: BackupDeck, board = "", note = "") => ({
  ...d,
  is_wishlist: String(d.is_wishlist),
  board,
  note,
});

describe("backup file", () => {
  it("reads back every field it wrote", () => {
    const csv = buildBackup([full, sparse], [], []);
    expect(rowsFromCsv(csv)).toEqual([flat(full), flat(sparse)]);
  });

  it("reads back decks, wishlists, notes and empty decks", () => {
    const empty = { ...deck, id: wishlist.id.replace("7", "8"), name: "Empty" };
    const note = '1st ed, "any"\nprinting';
    const csv = buildBackup(
      [full],
      [deck, empty, wishlist],
      [
        { deck, card: full.card, quantity: 3, board: "extra", note: null },
        { deck: wishlist, card: sparse.card, quantity: 2, board: "main", note },
      ],
    );
    const unused = { variant: "", created_at: null };
    expect(rowsFromCsv(csv)).toEqual([
      flat(full),
      {
        ...full.card,
        ...unused,
        raw: null, // already on the collection row
        quantity: 3,
        deck: inFile(deck, "extra"),
      },
      {
        ...sparse.card,
        ...unused,
        quantity: 2,
        deck: inFile(wishlist, "main", note),
      },
      {
        ...sparse.card,
        ...unused,
        game: "",
        external_id: "",
        name: "",
        raw: null,
        quantity: 0,
        deck: inFile(empty),
      },
    ]);
  });

  it("writes raw once for a card that is only in decks", () => {
    const inDeck = { card: sparse.card, quantity: 1, board: "main", note: null };
    const rows = rowsFromCsv(
      buildBackup(
        [],
        [deck, wishlist],
        [
          { ...inDeck, deck },
          { ...inDeck, deck: wishlist },
        ],
      ),
    );
    expect(rows.map((r) => r.raw)).toEqual([sparse.card.raw, null]);
  });

  // Files users already have. If this fails, old backups can't be restored.
  it("reads a file made by an older version", () => {
    const old =
      "game,external_id,name,type,frame_type,description,image_url,mana_cost,attribute,raw,variant,quantity,created_at\n" +
      'YGO,1,A,Spell Card,spell,"x, y",http://i,,,"{""id"":1}",Common,2,2026-01-01T00:00:00+00:00';
    expect(rowsFromCsv(old)).toEqual([
      {
        game: "YGO",
        external_id: "1",
        name: "A",
        type: "Spell Card",
        frame_type: "spell",
        description: "x, y",
        image_url: "http://i",
        mana_cost: null,
        attribute: null,
        raw: { id: 1 },
        variant: "Common",
        quantity: 2,
        created_at: "2026-01-01T00:00:00+00:00",
      },
    ]);
  });

  it("names a missing required column", () => {
    expect(() => rowsFromCsv("game,external_id,variant\nYGO,1,Common")).toThrow(
      "Missing required column: quantity",
    );
  });
});

describe("hasCardData", () => {
  it("accepts a full backup row", () => {
    expect(hasCardData(row)).toBe(true);
  });

  it("rejects a row that would create a broken card", () => {
    for (const raw of [null, undefined, "text", 1, [], {}]) {
      expect(hasCardData({ ...row, raw })).toBe(false);
    }
    expect(hasCardData({ ...row, name: "" })).toBe(false);
  });

  it("rejects the last row of a file cut off inside raw", () => {
    const csv = buildBackup([full], [], []);
    const cut = rowsFromCsv(csv.slice(0, csv.indexOf("card_sets")));
    expect(cut[0].external_id).toBe("89631139");
    expect(hasCardData(cut[0])).toBe(false);
  });
});

describe("readDeckRow", () => {
  const card = { ...row, variant: "", quantity: 2 };
  const valid: ImportRow = { ...card, deck: inFile(deck, "main", " foil ") };
  const withDeck = (change: Partial<NonNullable<ImportRow["deck"]>>) =>
    readDeckRow({ ...valid, deck: { ...valid.deck!, ...change } });

  it("reads a card row", () => {
    expect(readDeckRow(valid)).toEqual({
      deck,
      card: { key: "YGO:89631139", board: "main", quantity: 2, note: "foil" },
    });
  });

  it("reads the row of an empty deck", () => {
    const [empty] = rowsFromCsv(buildBackup([], [wishlist], []));
    expect(readDeckRow(empty)).toEqual({ deck: wishlist, card: null });
  });

  it("applies the length limits and turns a blank note into none", () => {
    const long = withDeck({ name: "n".repeat(90), note: "x".repeat(130) });
    expect(long?.deck.name).toHaveLength(80);
    expect(long?.card?.note).toHaveLength(120);
    expect(withDeck({ note: "  " })?.card?.note).toBeNull();
  });

  it("accepts the spelling Excel saves", () => {
    const id = deck.id.toUpperCase();
    expect(withDeck({ id, is_wishlist: "FALSE" })?.deck).toEqual(deck);
  });

  it("rejects values the database would refuse, and mixed games", () => {
    for (const change of [
      { id: "not-a-uuid" },
      { name: "  " },
      { game: "MTG" },
      { game: "Pokemon" },
      { is_wishlist: "" },
      { board: "" },
      { board: "Main" },
    ]) {
      expect(withDeck(change), JSON.stringify(change)).toBeNull();
    }
    for (const quantity of [0, -1, 1.5, NaN, 2147483648]) {
      expect(readDeckRow({ ...valid, quantity }), String(quantity)).toBeNull();
    }
    expect(readDeckRow({ ...valid, external_id: "" })).toBeNull();
  });
});

describe("importBatches", () => {
  it("keeps the order and sends at most 100 rows at once", () => {
    const rows = Array.from({ length: 250 }, (_, i) => ({
      ...row,
      quantity: i + 1,
    }));
    const batches = importBatches(rows);
    expect(batches.map((b) => b.length)).toEqual([100, 100, 50]);
    expect(batches.flat()).toEqual(rows);
  });

  it("keeps every batch under 1 MB, counting bytes, not characters", () => {
    const rows = Array.from({ length: 100 }, () => ({
      ...row,
      raw: { desc: "青".repeat(10_000) },
    }));
    const batches = importBatches(rows);
    expect(batches.flat()).toHaveLength(100);
    for (const b of batches) {
      expect(Buffer.byteLength(JSON.stringify(b))).toBeLessThan(1_000_000);
    }
  });
});

describe("import messages", () => {
  it("keeps the old text for a file without decks", () => {
    const result = { ...NOTHING_IMPORTED, entries: 5, cards: 4 };
    expect(importedText(result)).toBe("Imported 5 entries (4 cards).");
  });

  it("counts a deck split over two batches once", () => {
    const batch = { ...NOTHING_IMPORTED, deckIds: [deck.id], deckCards: 2 };
    expect(importedText(addResults(batch, batch))).toBe(
      "Imported 0 entries (0 cards). Restored 1 deck or wishlist (4 cards).",
    );
  });

  it("gives the reason for each kind of skipped row", () => {
    expect(skippedText(NOTHING_IMPORTED)).toBe("");
    const text = skippedText({
      ...NOTHING_IMPORTED,
      noCardData: 1,
      invalid: 2,
      invalidDeckRows: 3,
      foreignDeckRows: 1,
    });
    expect(text).toContain("Skipped 1 row: the card isn't in cardIO yet");
    expect(text).toContain("Skipped 2 rows with a missing or invalid");
    expect(text).toContain("Skipped 3 deck rows with missing or invalid");
    expect(text).toContain("Skipped 1 deck row: the deck belongs to another");
  });
});

describe("cardFromRow", () => {
  const faces = [
    { type_line: "Creature", mana_cost: "{U}", oracle_text: "Look.", colors: ["U"] },
    { type_line: "Creature", mana_cost: "", oracle_text: "Flying", colors: ["U"] },
  ];
  const delver = { ...row, game: "MTG", raw: { card_faces: faces } };

  it.each([null, ""])("fills blank (%j) MTG columns from raw", (blank) => {
    expect(
      cardFromRow({ ...delver, type: blank, mana_cost: blank, description: blank }),
    ).toMatchObject({
      type: "Creature // Creature",
      mana_cost: "{U}",
      description: "Look.\n//\nFlying",
      colors: ["U"],
    });
  });

  it("keeps values that are in the file", () => {
    expect(
      cardFromRow({ ...delver, type: "T", mana_cost: "{1}", description: "D" }),
    ).toMatchObject({ type: "T", mana_cost: "{1}", description: "D" });
  });

  it("decodes the names in an older backup, once", () => {
    const names = (name: string, inRaw = name) => {
      const raw = { name: inRaw, card_sets: [{ set_name: "Dawn &amp; Dusk" }] };
      const card = cardFromRow({ ...row, name, raw })!;
      return [card.name, card.set_name];
    };
    expect(names("Fallen &amp; Virtuous")).toEqual(["Fallen & Virtuous", "Dawn & Dusk"]);
    // Backed up after the name was decoded: `raw` stays as it came.
    expect(names("A &amp; B", "A &amp;amp; B")).toEqual(["A &amp; B", "Dawn & Dusk"]);
  });

  it("leaves blank YGO columns blank", () => {
    expect(
      cardFromRow({ ...row, type: null, mana_cost: null, description: null, raw: { card_faces: faces } }),
    ).toMatchObject({ type: null, mana_cost: null, description: null, colors: null });
  });

  it("refuses a row without card data", () => {
    expect(cardFromRow({ ...delver, raw: null })).toBeNull();
    expect(cardFromRow({ ...delver, external_id: "" })).toBeNull();
  });
});
