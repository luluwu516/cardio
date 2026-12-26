// After a save, the server sends the page again in the same reply. This handles the
// case where the save worked but the new page didn't arrive.

import { answeredCalls } from "./actionResult";

let outdatedPath: string | null = null;
const listeners = new Set<() => void>();

export function subscribeOutdated(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The page that couldn't be updated after a save. */
export const outdatedPage = () => outdatedPath;

export function setOutdated(path: string | null) {
  if (outdatedPath === path) return;
  outdatedPath = path;
  for (const listener of listeners) listener();
}

/**
 * Wraps fetch for Server Actions. Their reply holds the result first and then the
 * new page, and Next shows the error screen when the connection drops in between:
 * the user would lose every unconfirmed change and think that nothing was saved.
 * Instead, once the result is here, the rest is left unfinished. Next then waits
 * for it and keeps the current page, until the next update or link.
 */
export function keepPageWhenReplyBreaks(
  send: typeof fetch,
  onBroken: () => void,
): typeof fetch {
  return async (input, init) => {
    const res = await send(input, init);
    if (!res.body || !new Headers(init?.headers).has("Next-Action")) return res;
    // Next runs actions one at a time, so the next answer is this one's.
    const answeredBefore = answeredCalls();
    const reader = res.body.getReader();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (done) controller.close();
          else controller.enqueue(value);
        } catch (e) {
          // React may still be reading a result that has just arrived.
          await new Promise((resolve) => setTimeout(resolve, 50));
          if (answeredCalls() === answeredBefore) controller.error(e);
          else onBroken();
        }
      },
      cancel: (reason) => reader.cancel(reason),
    });
    return new Response(body, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    });
  };
}
