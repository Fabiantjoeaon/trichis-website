// What the first reveal (and a page transition) waits for besides fonts and
// hydration: the GL renderer, and a texture on every GL image that starts in
// the viewport. Without this the loader could leave while the visible images
// were still blank planes waiting for WebGL or their file.

const pending = new Set();
let glReady = false;
const listeners = new Set();

function notify() {
  listeners.forEach((fn) => fn());
}

export function markGlReady() {
  glReady = true;
  notify();
}

export function isGlReady() {
  return glReady;
}

/** Register a visible GL image; returns a function that marks it ready. */
export function trackVisibleMedia(key) {
  pending.add(key);
  notify();
  return () => markMediaReady(key);
}

export function markMediaReady(key) {
  if (pending.delete(key)) notify();
}

export function pendingMediaCount() {
  return pending.size;
}

/** Resolves once `test()` is true, re-checked on every change; abortable. */
export function waitForReadiness(test, signal) {
  if (signal?.aborted || test()) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (signal?.aborted || test()) {
        listeners.delete(check);
        signal?.removeEventListener("abort", check);
        resolve();
      }
    };
    listeners.add(check);
    signal?.addEventListener("abort", check, { once: true });
  });
}
