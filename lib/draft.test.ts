import { describe, expect, it } from "vitest";

import {
  endSave,
  needsSave,
  refreshDraft,
  startSave,
  typeDraft,
} from "./draft";

const typed = (text: string) => typeDraft(undefined, text);

describe("needsSave", () => {
  it("never writes a field nobody typed in", () => {
    expect(needsSave(undefined, "stored")).toBe(false);
  });

  it("ignores text that is the same as stored, apart from outer spaces", () => {
    expect(needsSave(typed(" stored "), "stored")).toBe(false);
    expect(needsSave(typed("new"), "stored")).toBe(true);
    expect(needsSave(typed(""), "stored")).toBe(true);
  });

  it("doesn't send the same text twice while it is being saved", () => {
    const saving = startSave(typed("new"));
    expect(needsSave(saving, "old")).toBe(false);
    expect(needsSave(typeDraft(saving, "newer"), "old")).toBe(true);
    // Back at the old value, which the save under way is about to replace.
    expect(needsSave(typeDraft(saving, "old"), "old")).toBe(true);
  });
});

describe("after a save", () => {
  it("keeps showing the saved text until the page has it", () => {
    const saved = endSave(startSave(typed("new")), "new", null);
    expect(saved.text).toBe("new");
    expect(needsSave(saved, "old")).toBe(false);
    expect(refreshDraft(saved, "new")).toBeUndefined();
  });

  it("then shows what another device stored", () => {
    const saved = endSave(startSave(typed("new")), "new", null);
    expect(refreshDraft(saved, "from B")).toBeUndefined();
  });

  it("keeps text typed during the save, and can save it", () => {
    let draft = typeDraft(startSave(typed("one")), "one two");
    draft = endSave(draft, "one", null);
    draft = refreshDraft(draft, "one")!;
    expect(draft.text).toBe("one two");
    expect(needsSave(draft, "one")).toBe(true);
  });

  it("saves the old value again if it was typed back", () => {
    const saved = endSave(startSave(typed("new")), "new", null);
    expect(needsSave(typeDraft(saved, "old"), "old")).toBe(true);
  });

  it("goes by the last reply when two saves are waiting", () => {
    let draft = startSave(typeDraft(startSave(typed("one")), "two"));
    draft = endSave(draft, "one", null);
    expect(refreshDraft(draft, "one")).toBe(draft);
    const failed = endSave(draft, "two", "offline");
    expect(failed).toMatchObject({ text: "two", error: "offline" });
    expect(needsSave(failed, "one")).toBe(true);
    expect(needsSave(endSave(draft, "two", null), "one")).toBe(false);
  });
});

describe("after a failed save", () => {
  const failed = endSave(startSave(typed("new")), "new", "offline");

  it("keeps the text and can send it again", () => {
    expect(failed).toMatchObject({ text: "new", error: "offline" });
    expect(needsSave(failed, "old")).toBe(true);
    expect(refreshDraft(failed, "old")).toMatchObject({ text: "new" });
  });

  it("sends the old value too, since the new one may have been stored", () => {
    expect(needsSave(typeDraft(failed, "old"), "old")).toBe(true);
  });

  it("drops the draft when the page shows it was stored", () => {
    expect(refreshDraft(failed, "new")).toBeUndefined();
  });
});

it("keeps an unsaved draft when another device changes the value", () => {
  const draft = refreshDraft(typed("mine"), "from B");
  expect(draft?.text).toBe("mine");
  expect(needsSave(draft, "from B")).toBe(true);
});
