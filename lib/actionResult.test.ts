import { describe, expect, it } from "vitest";

import { callAction, defineAction, fail, LostReplyError } from "./actionResult";

const throwing = (e: unknown) =>
  callAction(
    defineAction(async () => {
      throw e;
    }),
  );

describe("callAction", () => {
  it("passes the arguments and returns the data", async () => {
    const add = defineAction(async (a: number, b: number) => ({
      ok: true,
      data: a + b,
    }));
    await expect(callAction(add, 2, 3)).resolves.toBe(5);
  });

  it("throws the message the action returned", async () => {
    const action = defineAction(async () => fail("Deck not found"));
    await expect(callAction(action)).rejects.toThrow("Deck not found");
  });

  it("never throws an empty message, which the UI would not show", async () => {
    const action = defineAction(async () => fail(""));
    await expect(callAction(action)).rejects.toThrow("Something went wrong");
  });

  it("explains a lost connection", async () => {
    await expect(throwing(new TypeError("Failed to fetch"))).rejects.toThrow(
      "Couldn't reach cardIO",
    );
  });

  it("replaces a hidden server error and a redirect with readable text", async () => {
    const hidden = Object.assign(new Error("Minified React error #441"), {
      digest: "123",
    });
    await expect(throwing(hidden)).rejects.toThrow("Something went wrong");
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), {
      digest: "NEXT_REDIRECT;replace;/login;307;",
    });
    await expect(throwing(redirect)).rejects.toThrow("sign in again");
  });

  it("marks only failures after which the action may have saved", async () => {
    const error = (e: unknown) => throwing(e).catch((x: unknown) => x);
    expect(await error(new TypeError("Load failed"))).toBeInstanceOf(
      LostReplyError,
    );
    expect(await error(new Error("crash"))).toBeInstanceOf(LostReplyError);
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), {
      digest: "NEXT_REDIRECT;replace;/login;307;",
    });
    expect(await error(redirect)).not.toBeInstanceOf(LostReplyError);
    const returned = callAction(defineAction(async () => fail("Deck not found")));
    expect(await returned.catch((x: unknown) => x)).not.toBeInstanceOf(
      LostReplyError,
    );
  });

  it("tells the user to reload a page older than the deployment", async () => {
    const stale = Object.assign(new Error('Server Action "x" was not found'), {
      name: "UnrecognizedActionError",
    });
    await expect(throwing(stale)).rejects.toThrow("Reload the page");
  });
});
