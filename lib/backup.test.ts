import { describe, expect, it } from "vitest";

import {
  BACKUP_HEADER,
  backupLine,
  hasCardData,
  rowsFromCsv,
  skippedText,
  type BackupJoin,
} from "./backup";

const full: BackupJoin = {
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
const sparse: BackupJoin = {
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
const flat = ({ card, ...owned }: BackupJoin) => ({ ...card, ...owned });
const row = rowsFromCsv(
  [BACKUP_HEADER.join(","), backupLine(full)].join("\n"),
)[0];

describe("backup file", () => {
  it("reads back every field it wrote", () => {
    const csv = [BACKUP_HEADER.join(","), backupLine(full), backupLine(sparse)];
    expect(rowsFromCsv(csv.join("\n"))).toEqual([flat(full), flat(sparse)]);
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
    const csv = [BACKUP_HEADER.join(","), backupLine(full)].join("\n");
    const cut = rowsFromCsv(csv.slice(0, csv.indexOf("card_sets")));
    expect(cut[0].external_id).toBe("89631139");
    expect(hasCardData(cut[0])).toBe(false);
  });
});

describe("skippedText", () => {
  it("gives the reason for each kind of skipped row", () => {
    const none = { cards: 1, entries: 1, noCardData: 0, invalid: 0 };
    expect(skippedText(none)).toBe("");
    const text = skippedText({ ...none, noCardData: 1, invalid: 2 });
    expect(text).toContain("Skipped 1 row: the card isn't in cardIO yet");
    expect(text).toContain("Skipped 2 rows with a missing or invalid");
  });
});
