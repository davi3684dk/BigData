import assert from "node:assert/strict";
import test from "node:test";
import { effectScope, ref } from "../static/vendor/vue.esm-browser.prod.js";
import { usePolling } from "../static/polling.js";

test("supports a longer timeout for history without changing the default", async () => {
  const originalTimeout = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
  const originalFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
  const timeouts = [];

  Object.defineProperty(AbortSignal, "timeout", {
    configurable: true,
    value: milliseconds => {
      timeouts.push(milliseconds);
      return new AbortController().signal;
    },
  });
  Object.defineProperty(globalThis, "fetch", {
    configurable: true,
    writable: true,
    value: async () => ({ ok: true, json: async () => ({}) }),
  });

  const scope = effectScope();
  try {
    scope.run(() => {
      usePolling(ref("/api/live"), 60000, { stopWhen: () => true });
      usePolling(ref("/api/history"), 60000, {
        stopWhen: () => true,
        timeoutMilliseconds: 30000,
      });
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(timeouts, [8000, 30000]);
  } finally {
    scope.stop();
    Object.defineProperty(AbortSignal, "timeout", originalTimeout);
    Object.defineProperty(globalThis, "fetch", originalFetch);
  }
});
