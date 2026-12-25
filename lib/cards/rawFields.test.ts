import { describe, expect, it } from "vitest";

import { mtgPrimaryType, pickMtgFields } from "./rawFields";

// Shaped like Scryfall's replies: which fields sit on the card and which on its
// faces differs per layout.
const cases = {
  transform: [
    {
      type_line: "Creature — Human Wizard // Creature — Human Insect",
      card_faces: [
        { type_line: "Creature — Human Wizard", mana_cost: "{U}", oracle_text: "Look at the top card.", colors: ["U"] },
        { type_line: "Creature — Human Insect", mana_cost: "", oracle_text: "Flying", colors: ["U"] },
      ],
    },
    {
      type: "Creature — Human Wizard // Creature — Human Insect",
      mana_cost: "{U}",
      description: "Look at the top card.\n//\nFlying",
      colors: ["U"],
    },
  ],
  "modal_dfc, colors in WUBRG order": [
    {
      type_line: "Legendary Creature — God // Legendary Artifact",
      card_faces: [
        { mana_cost: "{1}{G}{G}", oracle_text: "Vigilance", colors: ["G"] },
        { mana_cost: "{W}{U}", oracle_text: "Draw a card.", colors: ["U", "W"] },
      ],
    },
    {
      type: "Legendary Creature — God // Legendary Artifact",
      mana_cost: "{1}{G}{G} // {W}{U}",
      description: "Vigilance\n//\nDraw a card.",
      colors: ["W", "U", "G"],
    },
  ],
  split: [
    {
      type_line: "Instant // Instant",
      mana_cost: "{1}{R} // {1}{U}",
      colors: ["R", "U"],
      card_faces: [
        { mana_cost: "{1}{R}", oracle_text: "Deal 2 damage." },
        { mana_cost: "{1}{U}", oracle_text: "Tap target permanent." },
      ],
    },
    {
      type: "Instant // Instant",
      mana_cost: "{1}{R} // {1}{U}",
      description: "Deal 2 damage.\n//\nTap target permanent.",
      colors: ["R", "U"],
    },
  ],
  adventure: [
    {
      type_line: "Creature — Giant // Instant — Adventure",
      mana_cost: "{2}{R} // {1}{R}",
      colors: ["R"],
      card_faces: [{ oracle_text: "" }, { oracle_text: "Stomp." }],
    },
    {
      type: "Creature — Giant // Instant — Adventure",
      mana_cost: "{2}{R} // {1}{R}",
      description: "Stomp.",
      colors: ["R"],
    },
  ],
  reversible_card: [
    {
      card_faces: [
        { type_line: "Land", mana_cost: "", oracle_text: "", colors: [] },
        { type_line: "Land", mana_cost: "", oracle_text: "", colors: [] },
      ],
    },
    { type: "Land // Land", mana_cost: null, description: null, colors: [] },
  ],
  "ordinary card": [
    { type_line: "Instant", mana_cost: "{R}", oracle_text: "Deal 3 damage.", colors: ["R"] },
    { type: "Instant", mana_cost: "{R}", description: "Deal 3 damage.", colors: ["R"] },
  ],
  "colorless card": [
    { type_line: "Artifact", mana_cost: "{1}", oracle_text: "Add {C}{C}.", colors: [] },
    { type: "Artifact", mana_cost: "{1}", description: "Add {C}{C}.", colors: [] },
  ],
} as const;

describe("pickMtgFields", () => {
  it.each(Object.entries(cases))("%s", (_name, [raw, expected]) => {
    expect(pickMtgFields(raw)).toEqual(expected);
  });

  it("survives a missing payload", () => {
    const none = { type: null, mana_cost: null, description: null, colors: [] };
    expect(pickMtgFields(null)).toEqual(none);
    expect(pickMtgFields({ card_faces: [null] })).toEqual(none);
  });
});

describe("mtgPrimaryType", () => {
  it("uses the front face only", () => {
    expect(mtgPrimaryType("Sorcery // Land")).toBe("Sorcery");
    expect(mtgPrimaryType("Artifact // Creature — Eldrazi")).toBe("Artifact");
  });

  it("still prefers Creature on one face", () => {
    expect(mtgPrimaryType("Artifact Creature — Golem")).toBe("Creature");
  });
});
