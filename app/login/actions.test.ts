import { beforeEach, describe, expect, it, vi } from "vitest";

import { callAction } from "@/lib/actionResult";
import { signOut } from "./actions";

const COOKIE = "sb-test-auth-token";
const jar = new Map<string, string>();

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) =>
      void (value ? jar.set(name, value) : jar.delete(name)),
  }),
}));

const token = (expiresIn: number) => {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + expiresIn;
  return {
    access_token: `${part({ alg: "HS256" })}.${part({ sub: "u", exp })}.c2ln`,
    refresh_token: `refresh ${expiresIn}`,
    token_type: "bearer",
    expires_in: expiresIn,
    expires_at: exp,
    user: { id: "u" },
  };
};
const asCookie = (session: object) =>
  `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
const stored = () =>
  Buffer.from((jar.get(COOKIE) ?? "").replace("base64-", ""), "base64url").toString();

function supabaseAnswers(logout: () => Response) {
  vi.stubGlobal("fetch", async (url: string | URL) =>
    String(url).includes("/token") ? Response.json(token(3600)) : logout(),
  );
}

// supabase-js itself drops the session in every one of these cases.
describe("signOut", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    jar.clear();
    jar.set(COOKIE, asCookie(token(3600)));
  });

  it("removes the session once Supabase has ended it", async () => {
    supabaseAnswers(() => new Response(null, { status: 204 }));
    await callAction(signOut);
    expect(jar.has(COOKIE)).toBe(false);
  });

  it.each([429, 500, 503])("keeps the session on a %s", async (status) => {
    supabaseAnswers(() => Response.json({ msg: "down" }, { status }));
    await expect(callAction(signOut)).rejects.toThrow("Couldn't sign out");
    expect(stored()).toContain("refresh 3600");
  });

  it("keeps the session when Supabase can't be reached", async () => {
    supabaseAnswers(() => {
      throw new TypeError("fetch failed");
    });
    await expect(callAction(signOut)).rejects.toThrow("Couldn't sign out");
    expect(jar.has(COOKIE)).toBe(true);
  });

  // The old refresh token no longer works by then.
  it("keeps a session that was refreshed on the way to a failure", async () => {
    jar.set(COOKIE, asCookie(token(-10)));
    supabaseAnswers(() => Response.json({ msg: "down" }, { status: 503 }));
    await expect(callAction(signOut)).rejects.toThrow("Couldn't sign out");
    expect(stored()).toContain("refresh 3600");
  });
});
