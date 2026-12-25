import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getScryfallByIds } from "./scryfall";

const ids = Array.from({ length: 160 }, (_, i) => `id-${i}`);

describe("getScryfallByIds", () => {
  let sent: Array<{ at: number; ids: string[] }>;
  let failOn: number;

  beforeEach(() => {
    vi.useFakeTimers();
    sent = [];
    failOn = 0;
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const { identifiers } = JSON.parse(init.body as string) as {
        identifiers: Array<{ id: string }>;
      };
      sent.push({ at: Date.now(), ids: identifiers.map((i) => i.id) });
      if (sent.length === failOn) return new Response("", { status: 429 });
      return Response.json({ data: identifiers });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function run() {
    const result = getScryfallByIds(ids);
    await vi.runAllTimersAsync();
    return (await result).map((c) => c.id);
  }

  it("asks for 75 cards at a time, at least 500 ms apart", async () => {
    expect(await run()).toEqual(ids);
    expect(sent.map((s) => s.ids.length)).toEqual([75, 75, 10]);
    expect(sent[1].at - sent[0].at).toBeGreaterThanOrEqual(500);
    expect(sent[2].at - sent[1].at).toBeGreaterThanOrEqual(500);
  });

  it("stops at the first failure and keeps the cards it already has", async () => {
    failOn = 2;
    expect(await run()).toEqual(ids.slice(0, 75));
    expect(sent).toHaveLength(2);
  });
});
