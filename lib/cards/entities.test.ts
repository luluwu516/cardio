import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { decodeEntities } from "./entities";

const cases = [
  ["The Fallen &amp; The Virtuous", "The Fallen & The Virtuous"],
  ["Legendary 5D&apos;s Decks", "Legendary 5D's Decks"],
  ["Harpie&#039;s &#39;Pet&#39;", "Harpie's 'Pet'"],
  ["&quot;A&quot; &lt;B&gt;", '"A" <B>'],
  // One layer only.
  ["&amp;amp;", "&amp;"],
  ["&amp;#039; &amp;quot; &amp;lt;", "&#039; &quot; &lt;"],
  ["&amp;apos; &amp;gt; &amp;#39;", "&apos; &gt; &#39;"],
  // Not encoded, or not known.
  ["Click & Echo", "Click & Echo"],
  ["C&D; &ampere &unknown; &AMP;", "C&D; &ampere &unknown; &AMP;"],
  ["Evil★Twin 青眼", "Evil★Twin 青眼"],
];

describe("decodeEntities", () => {
  it.each(cases)("%s", (encoded, decoded) => {
    expect(decodeEntities(encoded)).toBe(decoded);
  });

  it("gives the same result as the SQL function", () => {
    const sql = readFileSync(join(__dirname, "../../supabase/schema.sql"), "utf8");
    const body = sql.match(/function pg_temp\.decode_entities[^]*?\$\$([^]*?)\$\$/)![1];
    const steps = [...body.matchAll(/'(&[^']+;)', '(''|[^'])'\)/g)];
    expect(steps).toHaveLength(7);
    for (const [encoded, decoded] of cases) {
      const result = steps.reduce(
        (text, [, from, to]) => text.replaceAll(from, to === "''" ? "'" : to),
        encoded,
      );
      expect(result).toBe(decoded);
    }
  });
});
