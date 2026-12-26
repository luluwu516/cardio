import { describe, expect, it, vi } from "vitest";

import { callAction, defineAction } from "./actionResult";
import { keepPageWhenReplyBreaks } from "./pageRefresh";

const ACTION = { method: "POST", headers: { "Next-Action": "id" } };

/** A reply that sends `text` and then loses its connection. */
function breaking(text: string) {
  let sent = false;
  return new Response(
    new ReadableStream({
      pull(controller) {
        if (sent) return controller.error(new TypeError("Connection lost"));
        sent = true;
        controller.enqueue(new TextEncoder().encode(text));
      },
    }),
    { headers: { "Content-Type": "text/x-component" } },
  );
}

const outcomeOf = (reading: Promise<string>) =>
  Promise.race([
    reading.catch(() => "failed"),
    new Promise((resolve) => setTimeout(resolve, 150, "still waiting")),
  ]);

describe("keepPageWhenReplyBreaks", () => {
  it("fails when the result hasn't arrived: the action may not have run", async () => {
    const onBroken = vi.fn();
    const send = keepPageWhenReplyBreaks(async () => breaking("half"), onBroken);
    const res = await send("/collection", ACTION);
    expect(await outcomeOf(res.text())).toBe("failed");
    expect(onBroken).not.toHaveBeenCalled();
  });

  it("leaves the rest unfinished once the result is here", async () => {
    const onBroken = vi.fn();
    const send = keepPageWhenReplyBreaks(async () => breaking("result"), onBroken);
    const reading = (await send("/collection", ACTION)).text();
    await callAction(defineAction(async () => ({ ok: true, data: null })));
    expect(await outcomeOf(reading)).toBe("still waiting");
    expect(onBroken).toHaveBeenCalledOnce();
  });

  it("passes complete replies on unchanged", async () => {
    const send = keepPageWhenReplyBreaks(
      async () => new Response("all", { status: 200, headers: { "x-action-redirect": "/a" } }),
      () => {},
    );
    const res = await send("/collection", ACTION);
    expect(res.headers.get("x-action-redirect")).toBe("/a");
    expect(await res.text()).toBe("all");
  });

  it("doesn't touch other requests", async () => {
    const original = breaking("page");
    const send = keepPageWhenReplyBreaks(async () => original, () => {});
    expect(await send("/collection", { headers: { RSC: "1" } })).toBe(original);
  });
});
