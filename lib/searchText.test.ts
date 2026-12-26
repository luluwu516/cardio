import { describe, expect, it } from "vitest";

import { nameMatcher } from "./searchText";

const finds = (typed: string, name: string) => nameMatcher(typed)(name);

describe("nameMatcher", () => {
  it.each([
    ["evil twin", "Evil★Twin Ki-sikil"],
    ["Evil★Twin", "Evil★Twin Ki-sikil"],
    ["blue eyes", "Blue-Eyes White Dragon"],
    ["ignister", "Dark Templar @Ignister"],
    ["elan", "Élan Vital"],
    ["Élan", "Elan Vital"],
    ["angstrom", "Ångström"],
    ["harpies", "Harpie's Feather Duster"],
    ["harpie’s", "Harpie's Feather Duster"],
    ["青眼", "青眼の白龍"],
    ["ガール", "ブラック・マジシャン・ガール"],
    ["블랙", "블랙 매지션"],
  ])("%s finds %s", (typed, name) => {
    expect(finds(typed, name)).toBe(true);
  });

  it("still finds everything the plain text comparison found", () => {
    for (const name of ["Evil★Twin", "@Ignister", "D/D/D Dragon", "Harpie's", "Lim-Dûl", "???"])
      for (let i = 0; i < name.length; i++)
        for (let j = i + 1; j <= name.length; j++)
          expect(finds(name.slice(i, j), name)).toBe(true);
  });

  it("doesn't match everything when only symbols are typed", () => {
    expect(finds("★", "Evil★Twin")).toBe(true);
    expect(finds("★", "Dark Magician")).toBe(false);
  });

  it("doesn't join words or mix up other scripts", () => {
    expect(finds("kma", "Dark Magician")).toBe(false);
    expect(finds("カ", "ガール")).toBe(false);
  });
});
