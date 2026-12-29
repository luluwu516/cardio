// Runs the real public/sw.js with fake caches and a fake network, because its
// mistakes are about order: what is stored when downloads overlap, stall or end
// after signing out. Not beside the file, since everything in public/ is served.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createContext, runInContext, runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORIGIN = "https://cardio.test";
const PAGES = "cardio-offline-v1";
const FILES = "cardio-static-v1";
const source = readFileSync(join(__dirname, "../public/sw.js"), "utf8");

const abs = (key: string | Request) =>
  new URL(typeof key === "string" ? key : key.url, ORIGIN).href;
const noQuery = (url: string) => url.split("?")[0];

class FakeCache {
  entries = new Map<string, Response>();
  async put(key: string | Request, res: Response) {
    // Reads the body first, like a browser: a broken one stores nothing.
    const body = await res.arrayBuffer();
    this.entries.set(abs(key), new Response(body, { headers: res.headers }));
  }
  async keys(key?: string, opts?: { ignoreSearch?: boolean }) {
    return [...this.entries.keys()]
      .filter((url) =>
        !key ? true : opts?.ignoreSearch
          ? noQuery(url) === noQuery(abs(key))
          : url === abs(key),
      )
      .map((url) => ({ url }) as Request);
  }
  async match(key: string | Request, opts?: { ignoreSearch?: boolean }) {
    const [found] = await this.keys(abs(key), opts);
    return found && this.entries.get(found.url)!.clone();
  }
  async delete(key: string | Request) {
    return this.entries.delete(abs(key));
  }
}

const page = (text: string, files = "") =>
  `<!DOCTYPE html><html><head></head><body>${files}<p>${text}</p></body></html>`;
const html = (body: string | ReadableStream, status = 200) =>
  new Response(body, { status, headers: { "Content-Type": "text/html" } });

/** A page whose body arrives when the test says so. */
function slowHtml() {
  let body!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start: (c) => void (body = c) });
  const send = (text: string) => body.enqueue(new TextEncoder().encode(text));
  return {
    res: html(stream),
    send,
    finish: (text: string) => (send(text), body.close()),
    fail: () => body.error(new Error("Connection lost")),
  };
}

type Answer = Response | Promise<Response>;

/** `stores`: the caches of an earlier worker, which survive when it is stopped. */
function startWorker(stores = new Map<string, FakeCache>()) {
  const caches = {
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new FakeCache());
      return stores.get(name)!;
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (key: string | Request, opts?: { ignoreSearch?: boolean }) => {
      for (const store of stores.values()) {
        const res = await store.match(key, opts);
        if (res) return res;
      }
    },
  };
  // Requests the worker sent, and how the network answers each.
  const requests: string[] = [];
  const net = {
    answer: (path: string): Answer => {
      throw new TypeError(`offline: ${path}`);
    },
  };
  const fetch = async (input: string | Request) => {
    const { pathname } = new URL(abs(input));
    requests.push(pathname);
    return net.answer(pathname);
  };
  const listeners: Record<string, (event: unknown) => void> = {};
  const self = {
    location: new URL(`${ORIGIN}/sw.js`),
    addEventListener: (type: string, fn: (event: unknown) => void) =>
      void (listeners[type] = fn),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  // Browsers resolve this against the worker's own address.
  class WorkerResponse extends Response {
    static redirect(url: string) {
      return Response.redirect(new URL(url, ORIGIN));
    }
  }
  runInContext(
    source,
    createContext({
      self, caches, fetch, URL, Date, AbortController, TextDecoder, TextEncoder, crypto,
      Response: WorkerResponse, clearTimeout: (id: number) => clearTimeout(id),
      setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
    }),
  );

  const background: Promise<unknown>[] = [];
  const waitUntil = (p: Promise<unknown>) => void background.push(p);
  function request(path: string, init: object = {}, clientId = "tab 1") {
    let answer: Promise<Response> | undefined;
    listeners.fetch({
      clientId,
      request: {
        url: ORIGIN + path, method: "GET", mode: "navigate", cache: "default",
        headers: new Headers(), ...init,
      },
      respondWith: (p: Promise<Response>) => void (answer = p),
      waitUntil,
    });
    return answer;
  }
  return {
    net, requests, stores,
    open: (path: string, init?: object) => request(path, init)!,
    tapLink: (path: string, headers: Record<string, string> = {}, tab?: string) =>
      request(path + (path.includes("?") ? "&" : "?") + "_rsc=x", {
        mode: "cors",
        headers: new Headers({ RSC: "1", ...headers }),
      }, tab),
    tell: (data: unknown, port?: object) =>
      listeners.message({ data, ports: port ? [port] : [], waitUntil }),
    activate: () => listeners.activate({ waitUntil }),
    idle: () => Promise.allSettled(background),
    signOut: () => stores.delete(PAGES),
    saved: async (path: string) =>
      (await (await caches.open(PAGES)).match(path))?.text(),
    save: async (path: string, text: string, date = 0) =>
      (await caches.open(PAGES)).put(
        path,
        new Response(text, {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            Date: new Date(date).toUTCString(),
          },
        }),
      ),
    count: (path: string) => requests.filter((r) => r === path).length,
  };
}

const never = new Promise<Response>(() => {});
const settle = () => vi.advanceTimersByTimeAsync(1);

let sw: ReturnType<typeof startWorker>;
beforeEach(() => {
  vi.useFakeTimers();
  sw = startWorker();
});
afterEach(() => vi.useRealTimers());

describe("weak signal", () => {
  async function opensWithin(ms: number, answer: Promise<Response>) {
    let text: string | undefined;
    void answer.then(async (res) => (text = await res.text()));
    await vi.advanceTimersByTimeAsync(ms);
    return text;
  }

  it("shows the saved copy when the server never answers", async () => {
    await sw.save("/collection", page("old"));
    sw.net.answer = () => never;
    expect(await opensWithin(4100, sw.open("/collection"))).toContain("old");
  });

  it("shows the saved copy when only the loading screen arrives", async () => {
    await sw.save("/decks/1", page("old"));
    const slow = slowHtml();
    sw.net.answer = () => slow.res;
    const answer = sw.open("/decks/1");
    slow.send("<!DOCTYPE html><html><head></head><body>Loading");
    expect(await opensWithin(4100, answer)).toContain("old");

    slow.finish("<p>new</p></body></html>");
    await settle();
    expect(await sw.saved("/decks/1")).toContain("new");
  });

  it("keeps the saved copy when the page stops halfway", async () => {
    await sw.save("/decks/1", page("old"));
    const slow = slowHtml();
    sw.net.answer = () => slow.res;
    const answer = sw.open("/decks/1");
    slow.send("<!DOCTYPE html><html>half");
    expect(await opensWithin(4100, answer)).toContain("old");
    slow.fail();
    await settle();
    expect(await sw.saved("/decks/1")).toContain("old");
  });

  it("waits for new scripts too, or the page would have no styles", async () => {
    await sw.save("/decks", page("old"));
    sw.net.answer = (path) =>
      path === "/decks"
        ? html(page("new", '<script src="/_next/static/chunks/new.js"></script>'))
        : never;
    expect(await opensWithin(4100, sw.open("/decks"))).toContain("old");
  });

  it("shows a complete page without React's delay, but saves it unchanged", async () => {
    const delay = "requestAnimationFrame(function(){$RT=performance.now()});";
    await sw.save("/decks", page("old"));
    sw.net.answer = () => html(page(`<script>${delay}</script>new`));
    const text = await (await sw.open("/decks")).text();
    expect(text).toContain("<script></script>new");
    await sw.idle();
    expect(await sw.saved("/decks")).toContain(delay);
  });

  it("launches without asking the server for the redirect when there is a copy", async () => {
    await sw.save("/collection", page("old"));
    sw.net.answer = () => never;
    const launch = await sw.open("/");
    expect(launch.headers.get("Location")).toBe(`${ORIGIN}/collection`);
    expect(sw.requests).toEqual([]);
    expect(await opensWithin(3600, sw.open("/collection"))).toContain("old");
  });

  it("asks the server when launching without a copy, but opens the page if that fails", async () => {
    sw.net.answer = () => new Response(null, { status: 307, headers: { Location: "/login" } });
    expect((await sw.open("/")).headers.get("Location")).toBe("/login");
    sw.net.answer = () => html("down", 503);
    expect((await sw.open("/")).headers.get("Location")).toBe(`${ORIGIN}/collection`);
  });

  it("makes a tapped link fall back to the saved page without a second wait", async () => {
    await sw.save("/decks/1", page("old"));
    sw.net.answer = () => never;
    const link = sw.tapLink("/decks/1")!;
    await vi.advanceTimersByTimeAsync(4100);
    expect((await link).type).toBe("error");
    expect(await opensWithin(50, sw.open("/decks/1"))).toContain("old");
  });

  it("keeps waiting when there is no saved copy", async () => {
    sw.net.answer = () =>
      new Promise((r) => setTimeout(() => r(html(page("first"))), 60_000));
    expect(await opensWithin(59_000, sw.open("/decks/1"))).toBeUndefined();
    expect(await opensWithin(61_000, sw.open("/decks/2"))).toContain("first");
  });

  it("goes back to the network as soon as a page loads quickly", async () => {
    await sw.save("/decks", page("old"));
    sw.net.answer = () => never;
    await opensWithin(4100, sw.open("/decks"));
    sw.net.answer = () => html(page("new"));
    sw.tell({ type: "changed", paths: ["/collection"] });
    await settle();
    expect(await opensWithin(10, sw.open("/decks"))).toContain("new");
  });

  it("lets a requested refresh take its time", async () => {
    await sw.save("/decks/1", page("old"));
    sw.net.answer = () => html(page("new"));
    const reply = vi.fn();
    sw.tell({ type: "reload", path: "/decks/1" }, { postMessage: reply });
    await settle();
    expect(reply).toHaveBeenCalledWith(true);
    sw.net.answer = () =>
      new Promise((r) => setTimeout(() => r(new Response("data")), 20_000));
    const link = sw.tapLink("/decks/1")!;
    await vi.advanceTimersByTimeAsync(20_000);
    expect((await link).type).not.toBe("error");
  });
});

describe("a page whose query failed", () => {
  const failed = page("<p data-offline-skip>Couldn't load your decks.</p>");
  const link = { "Next-Url": "/collection" };

  it("is replaced by the saved copy, which stays", async () => {
    await sw.save("/decks", page("old"));
    sw.net.answer = () => html(failed);
    expect(await (await sw.open("/decks")).text()).toContain("old");
    await sw.idle();
    expect(await sw.saved("/decks")).toContain("old");
  });

  it("is shown when there is no copy", async () => {
    sw.net.answer = () => html(failed);
    expect(await (await sw.open("/decks")).text()).toContain("Couldn't load");
  });

  it("makes a link load the saved page, without calling the signal weak", async () => {
    await sw.save("/decks", page("old"));
    sw.net.answer = () => new Response('["$","p",null,{"data-offline-skip":true}]');
    expect((await sw.tapLink("/decks", link))!.type).toBe("error");
    // The next page still gets its time to load.
    sw.net.answer = () => html(page("new"));
    expect(await (await sw.open("/decks")).text()).toContain("new");
  });

  it("reaches Next when there is no copy, or when the page refreshes itself", async () => {
    sw.net.answer = () => new Response("data-offline-skip");
    expect((await sw.tapLink("/decks", link))!.status).toBe(200);
    await sw.save("/decks", page("old"));
    expect((await sw.tapLink("/decks"))!.status).toBe(200);
  });
});

describe("two links tapped quickly on a weak signal", () => {
  const tap = (path: string, tab?: string) =>
    sw.tapLink(path, { "Next-Url": "/cards/1" }, tab)!;
  beforeEach(async () => {
    await sw.save("/collection", page("collection"));
    await sw.save("/decks", page("decks"));
    sw.net.answer = () => never;
  });

  it("opens the last one, although Next asks for the first", async () => {
    const first = tap("/collection");
    await vi.advanceTimersByTimeAsync(1500);
    void tap("/decks?game=MTG");
    await vi.advanceTimersByTimeAsync(2100);
    expect((await first).type).toBe("error");
    const res = await sw.open("/collection");
    expect(res.headers.get("Location")).toBe(`${ORIGIN}/decks?game=MTG`);
  });

  it("also when the first one has no saved copy and is cancelled by WebKit", async () => {
    void tap("/search");
    await vi.advanceTimersByTimeAsync(1500);
    const last = tap("/decks");
    await vi.advanceTimersByTimeAsync(3600);
    expect((await last).type).toBe("error");
    expect(await (await sw.open("/decks")).text()).toContain("decks");
    const res = await sw.open("/search");
    expect(res.headers.get("Location")).toBe(`${ORIGIN}/decks`);
  });

  it("changes nothing for a later visit", async () => {
    void tap("/collection");
    void tap("/decks");
    await vi.advanceTimersByTimeAsync(4600);
    expect(await (await sw.open("/collection")).text()).toContain("collection");
  });

  it("keeps tabs apart", async () => {
    void tap("/collection");
    void tap("/decks", "tab 2");
    await vi.advanceTimersByTimeAsync(3600);
    expect(await (await sw.open("/collection")).text()).toContain("collection");
  });

  it("opens the first one when it was tapped again", async () => {
    void tap("/collection");
    void tap("/decks");
    void tap("/collection");
    await vi.advanceTimersByTimeAsync(3600);
    expect(await (await sw.open("/collection")).text()).toContain("collection");
  });

  it("isn't confused by a page that refreshes itself after going back", async () => {
    void tap("/decks");
    await vi.advanceTimersByTimeAsync(3600);
    const refresh = sw.tapLink("/collection")!;
    await vi.advanceTimersByTimeAsync(3600);
    await refresh;
    expect(await (await sw.open("/collection")).text()).toContain("collection");
  });
});

describe("saved copies", () => {
  it("saves a page opened by a link, but not the page data", async () => {
    sw.net.answer = () => html(page("deck"));
    await sw.tapLink("/decks/1");
    await sw.idle();
    expect(await sw.saved("/decks/1")).toContain("deck");
    expect(sw.stores.get(PAGES)!.entries.size).toBe(1);
  });

  it("doesn't save a page that was only prefetched", async () => {
    sw.net.answer = () => new Response("prefetch");
    await sw.tapLink("/decks/1", { "Next-Router-Prefetch": "1" });
    await sw.idle();
    expect(sw.count("/decks/1")).toBe(1);
    expect(await sw.saved("/decks/1")).toBeUndefined();
  });

  it("runs one download and queues one, and ends with the newest", async () => {
    const answers: Array<(res: Response) => void> = [];
    sw.net.answer = () => new Promise((resolve) => answers.push(resolve));
    for (let i = 0; i < 8; i++) sw.tell({ type: "changed", paths: ["/collection"] });
    await settle();
    expect(sw.count("/collection")).toBe(1);
    answers[0](html(page("early")));
    await settle();
    expect(sw.count("/collection")).toBe(2);
    answers[1](html(page("final")));
    await sw.idle();
    expect(sw.count("/collection")).toBe(2);
    expect(await sw.saved("/collection")).toContain("final");
  });

  it("drops a download that went silent when a newer one is wanted", async () => {
    await sw.save("/decks/1", page("old"));
    sw.net.answer = () => slowHtml().res; // the signal is gone
    void sw.open("/decks/1");
    await vi.advanceTimersByTimeAsync(20_000);
    sw.net.answer = () => html(page("new"));
    const reply = vi.fn();
    sw.tell({ type: "reload", path: "/decks/1" }, { postMessage: reply });
    await settle();
    expect(reply).toHaveBeenCalledWith(true);
    expect(await sw.saved("/decks/1")).toContain("new");
  });

  it("doesn't let an older page overwrite a newer one", async () => {
    const slow = slowHtml();
    sw.net.answer = () => slow.res;
    await sw.open("/collection"); // first visit, still streaming
    sw.net.answer = () => html(page("after the edit"));
    await sw.save("/collection", page("x"));
    await sw.open("/collection");
    await settle();
    slow.finish(page("before the edit"));
    await sw.idle();
    expect(await sw.saved("/collection")).toContain("after the edit");
  });

  it.each([
    ["the server fails", () => html("down", 503)],
    ["the query failed", () => html(page("<p data-offline-skip>error</p>"))],
    ["the connection is gone", () => Promise.reject(new TypeError("offline"))],
    ["the page is cut off", () => html("<!DOCTYPE html><html>half")],
  ])("keeps the old copy when %s", async (_, answer) => {
    await sw.save("/collection", page("old"));
    sw.net.answer = answer;
    sw.tell({ type: "changed", paths: ["/collection"] });
    await sw.idle();
    expect(await sw.saved("/collection")).toContain("old");
  });

  it("tries again once back online", async () => {
    sw.tell({ type: "changed", paths: ["/collection"] });
    await sw.idle();
    sw.net.answer = () => html(page("new"));
    sw.tell({ type: "online" });
    await sw.idle();
    expect(await sw.saved("/collection")).toContain("new");
  });

  it("removes a deleted deck, even while it is being downloaded", async () => {
    await sw.save("/decks/1", page("deck"));
    const slow = slowHtml();
    sw.net.answer = () => slow.res;
    sw.tell({ type: "changed", paths: ["/decks/1"] });
    await settle();
    sw.tell({ type: "deleted", path: "/decks/1" });
    slow.finish(page("deck"));
    await sw.idle();
    expect(await sw.saved("/decks/1")).toBeUndefined();
  });

  it("removes a page that no longer exists", async () => {
    await sw.save("/decks/1", page("deck"));
    sw.net.answer = () =>
      html(page('<script>$RX("B:0","NEXT_HTTP_ERROR_FALLBACK;404")</script>'));
    await sw.open("/decks/1");
    await sw.idle();
    expect(await sw.saved("/decks/1")).toBeUndefined();
  });

  it("updates the list when it doesn't show a deck yet", async () => {
    await sw.save("/decks", page("no decks"));
    sw.net.answer = (path) => html(page(path === "/decks" ? "abc" : "new deck"));
    sw.tell({ type: "visited", path: "/decks/abc" });
    await sw.idle();
    expect(await sw.saved("/decks")).toContain("abc");
  });

  it("updates only the saved decks that contain the changed card", async () => {
    await sw.save("/decks/1", page("card 123"));
    await sw.save("/decks/2", page("card 456"));
    sw.net.answer = () => html(page("card 123"));
    sw.tell({ type: "changed", paths: ["/collection"], cardInDecks: "123" });
    await sw.idle();
    expect(sw.count("/decks/1")).toBe(1);
    expect(sw.count("/decks/2")).toBe(0);
  });

  it("uses the newest copy of an older version, then keeps only the new one", async () => {
    await sw.save("/collection?q=b", page("newer"), 2000);
    await sw.save("/collection?q=a", page("older"), 1000);
    await sw.save("/collection?_rsc=1", "data");
    expect(await (await sw.open("/collection")).text()).toContain("newer");
    sw.net.answer = () => html(page("now"));
    sw.tell({ type: "online" });
    await sw.open("/collection");
    await sw.idle();
    expect([...sw.stores.get(PAGES)!.entries.keys()]).toEqual([`${ORIGIN}/collection`]);
  });

  it("still opens a page that an older version saved only as page data", async () => {
    const cache = new FakeCache();
    sw.stores.set(PAGES, cache);
    await cache.put("/decks/1?_rsc=old", new Response("deck data"));
    // Next asks for what its prefetch lacked, so both must come from the cache.
    const link = await sw.tapLink("/decks/1");
    const prefetch = await sw.tapLink("/decks/1", { "Next-Router-Prefetch": "1" });
    expect(await link!.text()).toBe("deck data");
    expect(await prefetch!.text()).toBe("deck data");
  });

  it("marks a saved copy with the time it was made", async () => {
    await sw.save("/decks", page('<div data-rendered-at="1766650000000"></div>'));
    expect(await (await sw.open("/decks")).text()).toContain(
      '<head><meta name="cardio-saved-copy" content="1766650000000" data-version="',
    );
  });
});

describe("a saved copy that is on the screen", () => {
  const made = (at: number, text: string) =>
    page(`<div data-rendered-at="${at}"></div>${text}<script>"renderedAt":${at}</script>`);

  /** Opens the page on a weak signal, so the saved copy is shown. Returns what the
   *  page then asks the worker, and the answers. */
  async function showCopy(path = "/collection", stored = made(1000000000001, "old")) {
    await sw.save(path.split("?")[0], stored);
    const slow = slowHtml();
    sw.net.answer = () => slow.res;
    const opened = sw.open(path);
    await vi.advanceTimersByTimeAsync(4100);
    const tag = (await (await opened).text()).match(
      /content="(\d+)" data-version="([^"]+)"/,
    )!;
    const answers = vi.fn();
    const ask = (retry = false) =>
      sw.tell(
        { type: "compare", path: path.split("?")[0], madeAt: tag[1], version: tag[2], retry },
        { postMessage: answers },
      );
    return { slow, ask, answers };
  }

  // Hashing really runs in the background, which fake timers don't wait for.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    sw = startWorker(); // with the clock that these timers move
  });

  it.each([
    ["same", "old"],
    ["changed", "new"],
  ])("is reported as %s once the download ends, without a request", async (answer, text) => {
    const { slow, ask, answers } = await showCopy();
    ask();
    await settle();
    expect(answers).not.toHaveBeenCalled(); // still downloading
    slow.finish(made(1000000000002, text));
    await sw.idle();
    expect(answers.mock.calls).toEqual([[answer]]);
    expect(sw.count("/collection")).toBe(1);
  });

  it("isn't taken for the newest one when the download failed", async () => {
    const { slow, ask, answers } = await showCopy();
    ask();
    slow.fail();
    await sw.idle();
    expect(answers.mock.calls).toEqual([[null]]);
  });

  it.each([
    ["same", "old"],
    ["changed", "new"],
  ])("is still reported as %s after iOS stopped the worker", async (answer, text) => {
    const { slow, ask, answers } = await showCopy();
    slow.finish(made(1000000000002, text));
    await sw.idle();
    sw = startWorker(sw.stores);
    ask();
    await sw.idle();
    expect(answers.mock.calls).toEqual([[answer]]);
    expect(sw.requests).toEqual([]);
  });

  it("is compared again after a save", async () => {
    const { slow, ask, answers } = await showCopy();
    slow.finish(made(1000000000002, "old"));
    await sw.idle();
    ask();
    await sw.idle();
    sw.net.answer = () => html(made(1000000000003, "edited"));
    sw.tell({ type: "changed", paths: ["/collection"] });
    ask();
    await sw.idle();
    expect(answers.mock.calls).toEqual([["same"], ["changed"]]);
  });

  // Next cuts and orders these scripts differently when the database is slow.
  it.each([
    ["same", '1:[]\\n2:"', 'elf"'],
    ["changed", '1:[]\\n2:"', 'orc"'],
  ])("is reported as %s when the parts arrive in another order", async (answer, a, b) => {
    const push = (data: string) => `<script>self.__next_f.push([1,"${data}"])</script>`;
    const body = '<div hidden id="S:1">Elf</div><script>$RC("B:1","S:1")</script>';
    const quoted = (text: string) => text.replaceAll('"', '\\"');
    const { slow, ask, answers } = await showCopy(
      "/decks",
      made(1000000000001, body + push(quoted('1:[]\\n2:"elf"'))),
    );
    slow.finish(made(1000000000002, push(quoted(a)) + push(quoted(b)) + body));
    await sw.idle();
    ask();
    await sw.idle();
    expect(answers.mock.calls).toEqual([[answer]]);
  });

  it("isn't called changed only because the filters in the address differ", async () => {
    const { slow, ask, answers } = await showCopy("/collection?q=elf");
    slow.finish(made(1000000000002, "old, filtered"));
    await sw.idle();
    ask();
    await sw.idle();
    expect(answers.mock.calls).toEqual([[null]]);
  });

  describe("after the signal is back", () => {
    /** A copy that was opened offline: its download failed. */
    async function openOffline() {
      await sw.save("/decks", made(1000000000001, "other page"));
      const { slow, ask, answers } = await showCopy();
      slow.fail();
      await sw.idle();
      sw.requests.length = 0;
      return { ask, answers };
    }

    it.each([
      ["same", "old"],
      ["changed", "new"],
    ])("is downloaded once, alone, and reported as %s", async (answer, text) => {
      const { ask, answers } = await openOffline();
      sw.net.answer = () => html(made(1000000000002, text));
      sw.tell({ type: "online" });
      ask(true);
      await sw.idle();
      expect(answers.mock.calls).toEqual([[answer]]);
      ask(true); // a newer copy is stored, so there is nothing to download
      await sw.idle();
      expect(answers.mock.calls).toEqual([[answer], [answer]]);
      expect(sw.requests).toEqual(["/collection"]);
    });

    it("stays as it is when the download fails again, without more tries", async () => {
      const { ask, answers } = await openOffline();
      sw.net.answer = () => Promise.reject(new TypeError("offline"));
      ask(true);
      await sw.idle();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(answers.mock.calls).toEqual([[null]]);
      expect(sw.requests).toEqual(["/collection"]);
      // The next time, only one of the two ways to retry downloads it.
      sw.net.answer = () => html(made(1000000000002, "old"));
      sw.tell({ type: "online" });
      ask(true);
      await sw.idle();
      expect(answers.mock.calls).toEqual([[null], ["same"]]);
      expect(sw.count("/collection")).toBe(2);
    });

    it("isn't downloaded just because the page asks", async () => {
      const { ask, answers } = await openOffline();
      ask();
      await sw.idle();
      expect(answers.mock.calls).toEqual([[null]]);
      expect(sw.requests).toEqual([]);
    });

    it("waits for a download that is running, but replaces one that went silent", async () => {
      const { ask, answers } = await showCopy(); // silent for 4.1 seconds
      sw.net.answer = () => html(made(1000000000002, "old"));
      ask(true);
      await settle();
      expect(sw.count("/collection")).toBe(1);
      await vi.advanceTimersByTimeAsync(2000);
      ask(true);
      await sw.idle();
      expect(sw.count("/collection")).toBe(2);
      expect(answers.mock.calls).toEqual([["same"], ["same"]]);
    });
  });

  it("can't be compared when the user has signed out", async () => {
    const { slow, ask, answers } = await showCopy();
    slow.fail();
    sw.signOut();
    ask();
    await sw.idle();
    expect(answers.mock.calls).toEqual([[null]]);
  });
});

describe("a page that can't get its own data", () => {
  /** Opens a saved page and runs the script it was given, over a dead network. */
  async function openCopy(pathname: string, send: () => Promise<unknown>) {
    await sw.save(pathname, page("old"));
    const text = await (await sw.open(pathname)).text();
    const script = text.match(/<head><script>([^]+?)<\/script>/)![1];
    const location = new URL(ORIGIN + pathname);
    const window = { fetch: send as typeof fetch };
    runInNewContext(script, { window, location, Headers, URL });
    return { window, location };
  }
  const dead = () => Promise.reject(new TypeError("Failed to fetch"));
  const result = (request: Promise<unknown>) =>
    Promise.race([
      request.then(() => "answered", () => "failed"),
      new Promise((resolve) => setTimeout(resolve, 60_000, "waiting")),
    ]);
  async function ask(request: Promise<unknown>) {
    const answer = result(request);
    await vi.advanceTimersByTimeAsync(60_000);
    return answer;
  }

  it.each([
    ["opens", { RSC: "1", "Next-Url": "/search" }],
    ["refreshes", { RSC: "1" }],
  ])("isn't told about the failure when it %s", async (_, headers) => {
    const { window } = await openCopy("/search", dead);
    expect(await ask(window.fetch("/search?_rsc=x", { headers }))).toBe("waiting");
  });

  it("still tells Next when a link fails, even if the address already changed", async () => {
    const { window, location } = await openCopy("/search", dead);
    location.pathname = "/decks";
    const headers = { RSC: "1", "Next-Url": "/search" };
    expect(await ask(window.fetch("/decks?_rsc=x", { headers }))).toBe("failed");
  });

  it("leaves every other request alone", async () => {
    const failing = await openCopy("/search", dead);
    expect(await ask(failing.window.fetch("/api/search/YGO"))).toBe("failed");
    const working = await openCopy("/search", async () => new Response("data"));
    const headers = { RSC: "1" };
    expect(await ask(working.window.fetch("/search", { headers }))).toBe("answered");
  });

  it("answers a failed Reload, so the button doesn't keep loading", async () => {
    await sw.save("/decks/1", page("old"));
    sw.net.answer = () => html(page("new"));
    sw.tell({ type: "reload", path: "/decks/1" }, { postMessage: () => {} });
    await settle();
    sw.net.answer = dead as () => Promise<Response>;
    expect((await sw.tapLink("/decks/1"))!.status).toBe(503);
  });

  it("offers the way to pages that may be saved", async () => {
    const text = await (await sw.open("/search")).text();
    expect(text).toContain('href="/collection"');
    expect(text).toContain('href="/decks"');
    expect(text).not.toContain("<script");
  });
});

describe("signing out", () => {
  it("doesn't bring private pages back from a running or queued download", async () => {
    await sw.save("/collection", page("Alice"));
    const slow = slowHtml();
    sw.net.answer = () => slow.res;
    const answer = sw.open("/collection");
    await vi.advanceTimersByTimeAsync(4100);
    await answer;
    sw.tell({ type: "changed", paths: ["/collection"] });
    sw.signOut();
    // Signed out, so the queued download gets the redirect to /login.
    sw.net.answer = () => new Response(null, { status: 307 });
    slow.finish(page("Alice"));
    await sw.idle();
    expect(await sw.saved("/collection")).toBeUndefined();
  });

  it("puts only build files in the cache that is kept", async () => {
    sw.net.answer = (path) =>
      path.startsWith("/_next/") ? new Response("js") : html(page("Alice", '"/_next/static/chunks/a.js"'));
    await sw.open("/collection");
    await sw.idle();
    expect([...sw.stores.get(FILES)!.entries.keys()]).toEqual([
      `${ORIGIN}/_next/static/chunks/a.js`,
    ]);
  });
});

describe("signing in with Google", () => {
  const callback = "/auth/callback?code=1";

  it("deletes the previous user's pages before the next page opens", async () => {
    await sw.save("/collection", page("Alice"));
    sw.net.answer = () => new Response(null, { status: 307 });
    expect((await sw.open(callback)).status).toBe(307);
    expect(sw.stores.has(PAGES)).toBe(false);
  });

  it("also deletes what was downloaded while the sign-in was running", async () => {
    let signedIn!: (res: Response) => void;
    sw.net.answer = (path) =>
      path === "/decks"
        ? html(page("Alice"))
        : new Promise((resolve) => (signedIn = resolve));
    const answer = sw.open(callback);
    sw.tell({ type: "changed", paths: ["/decks"] });
    await settle();
    expect(await sw.saved("/decks")).toContain("Alice");
    signedIn(new Response(null, { status: 307 }));
    await answer;
    expect(await sw.saved("/decks")).toBeUndefined();
  });

  it("deletes them when no reply arrives, since the sign-in may have worked", async () => {
    await sw.save("/collection", page("Alice"));
    sw.net.answer = () => Promise.reject(new TypeError("Connection lost"));
    await expect(sw.open(callback)).rejects.toThrow();
    expect(sw.stores.has(PAGES)).toBe(false);
  });

  it("keeps them when the user cancelled", async () => {
    await sw.save("/collection", page("Alice"));
    expect(sw.open("/auth/callback?error=access_denied")).toBeUndefined();
    expect(await sw.saved("/collection")).toContain("Alice");
  });
});

describe("build files", () => {
  const files = () => [...sw.stores.get(FILES)!.entries.keys()].map((u) => u.split("/").pop());

  it("deletes those of old deployments, but not what a saved page needs", async () => {
    let build = 1;
    sw.net.answer = (path) => {
      if (path.endsWith(".css")) return new Response(`url(../media/font${build}.woff2)`);
      if (path.startsWith("/_next/")) return new Response("file");
      return html(page("x", `"/_next/static/chunks/${build}.js" "/_next/static/chunks/${build}.css"`));
    };
    for (build = 1; build <= 3; build++) {
      sw.tell({ type: "changed", paths: build === 1 ? ["/decks/1", "/collection"] : ["/collection"] });
      await sw.open(`/_next/static/media/font${build}.woff2`, { mode: "cors" });
      await sw.idle();
    }
    // Build 1 is still used by the deck; build 2 by nothing.
    expect(files().sort()).toEqual(
      ["1.css", "1.js", "3.css", "3.js", "font1.woff2", "font3.woff2"],
    );
  });

  it("keeps both caches on update, and moves files out of the old one", async () => {
    await sw.save("/_next/static/chunks/a.js", "js");
    await sw.save("/decks", page("old"));
    sw.activate();
    await sw.idle();
    expect(await sw.saved("/decks")).toContain("old");
    sw.net.answer = (path) => {
      if (path !== "/decks") throw new TypeError("offline");
      return html(page("new", '"/_next/static/chunks/a.js"'));
    };
    await sw.open("/decks");
    await sw.idle();
    expect(files()).toEqual(["a.js"]);
  });
});
