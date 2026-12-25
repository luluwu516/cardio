import { describe, expect, it } from "vitest";

import {
  cancelMessage,
  isValidChange,
  outcomeWithoutWrite,
  planWrite,
  stepEdit,
  type QuantityChange,
  type QuantityOutcome,
} from "./quantity";

// What the actions do, against one stored quantity (undefined = no row).
function save(
  db: { quantity: number | undefined },
  { expected, target }: QuantityChange,
): QuantityOutcome {
  const plan = planWrite({ expected, target });
  const matches =
    plan === "insert" ? db.quantity === undefined : db.quantity === expected;
  if (!matches) return outcomeWithoutWrite(target, db.quantity);
  db.quantity = plan === "delete" ? undefined : target;
  return { saved: true, quantity: target };
}

describe("stepEdit", () => {
  it("adds presses up and clears when back at the start", () => {
    const one = stepEdit(null, 3, 1);
    expect(one).toEqual({ expected: 3, target: 4 });
    expect(stepEdit(one, 3, 1)).toEqual({ expected: 3, target: 5 });
    expect(stepEdit(one, 3, -1)).toBeNull();
  });

  it("ignores newer page data once an edit has started", () => {
    const edit = stepEdit(null, 3, 1);
    expect(stepEdit(edit, 4, 1)).toEqual({ expected: 3, target: 5 });
  });

  it("doesn't go below zero", () => {
    expect(stepEdit(null, 0, -1)).toBeNull();
    const zero = { expected: 1, target: 0 };
    expect(stepEdit(zero, 1, -1)).toBe(zero);
  });

  it("keeps an edit back at the start after a failed save", () => {
    const edit = { expected: 3, target: 4, unsure: true };
    expect(stepEdit(edit, 3, -1)).toEqual({
      expected: 3,
      target: 3,
      unsure: true,
    });
  });
});

describe("cancelMessage", () => {
  it("warns only when the change may have been stored", () => {
    expect(cancelMessage({ expected: 3, target: 4 })).toBeNull();
    expect(cancelMessage({ expected: 3, target: 4, unsure: true })).toMatch(
      "may have been saved",
    );
  });
});

describe("isValidChange", () => {
  it("accepts only whole numbers from zero up", () => {
    expect(isValidChange({ expected: 0, target: 1 })).toBe(true);
    for (const bad of [-1, 1.5, NaN, Infinity, "1", null, undefined]) {
      expect(isValidChange({ expected: 1, target: bad as number })).toBe(false);
      expect(isValidChange({ expected: bad as number, target: 1 })).toBe(false);
    }
    expect(isValidChange(null as unknown as QuantityChange)).toBe(false);
  });
});

describe("saving a change", () => {
  it.each([
    [3, 4],
    [3, 2],
    [1, 0],
    [undefined, 1],
  ])("gives the same result when sent twice: %s → %s", (stored, target) => {
    const db = { quantity: stored as number | undefined };
    const change = { expected: stored ?? 0, target };
    expect(save(db, change)).toEqual({ saved: true, quantity: target });
    expect(save(db, change)).toEqual({ saved: true, quantity: target });
    expect(db.quantity ?? 0).toBe(target);
  });

  it("refuses a different target after a lost reply", () => {
    const db = { quantity: 4 }; // 3 → 4 was saved, but the browser doesn't know
    expect(save(db, { expected: 3, target: 5 })).toEqual({
      saved: false,
      quantity: 4,
    });
    expect(save(db, { expected: 3, target: 3 })).toEqual({
      saved: false,
      quantity: 4,
    });
  });

  it("doesn't bring back a row that was removed elsewhere", () => {
    const db = { quantity: undefined };
    expect(save(db, { expected: 1, target: 4 })).toEqual({
      saved: false,
      quantity: 0,
    });
    expect(db.quantity).toBeUndefined();
  });

  it("doesn't remove copies added elsewhere", () => {
    const db = { quantity: 4 };
    expect(save(db, { expected: 1, target: 0 }).saved).toBe(false);
    expect(db.quantity).toBe(4);
  });
});
