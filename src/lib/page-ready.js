import { isGlReady, pendingMediaCount, waitForReadiness } from "./load-readiness";

// Wait for the page that will actually be revealed, not every asset below it.
function waitUntil(target, events, ready, signal) {
  if (signal.aborted || ready()) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      events.forEach((event) => target.removeEventListener(event, finish));
      signal.removeEventListener("abort", finish);
      resolve();
    };
    events.forEach((event) => target.addEventListener(event, finish, { once: true }));
    signal.addEventListener("abort", finish, { once: true });
    if (ready()) finish();
  });
}

// Actually visible: not hidden, not transparent (stacked carousel slides sit
// on screen at opacity 0 and must not hold the reveal).
export function isReallyVisible(element) {
  if (typeof element.checkVisibility === "function") {
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  }
  for (let el = element; el && el !== document.body; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (style.opacity === "0" || style.visibility === "hidden" || style.display === "none") return false;
  }
  return true;
}

const delay = (ms, signal) => new Promise((resolve) => {
  const id = setTimeout(resolve, ms);
  signal?.addEventListener("abort", () => { clearTimeout(id); resolve(); }, { once: true });
});

/**
 * Wait for what the first view needs. Each optional part has its own short
 * cap, so one slow file can never hold the page for long:
 *  - `documentWait`: the browser's own load event (all page resources)
 *  - `glWait`: textures on GL images in view
 * `timeout` is the hard ceiling for everything.
 */
export async function waitForPageReady({
  timeout = 4000,
  documentWait = 2500,
  glWait = 3000,
  onProgress = () => {},
  signal,
} = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, timeout);
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort, { once: true });
  const progress = { fonts: 0, islands: 0, media: 0, document: 0, gl: 0 };
  const update = (part, value) => {
    progress[part] = value;
    if (!controller.signal.aborted) {
      onProgress(progress.fonts * .1 + progress.islands * .15 + progress.media * .25 + progress.document * .2 + progress.gl * .3);
    }
  };
  try {
    const fonts = waitUntil(document.fonts, ["loadingdone", "loadingerror"],
      () => document.fonts.status === "loaded", controller.signal).then(() => update("fonts", 1));
    // Every script, stylesheet and in-page image (the browser's own loading
    // bar), not only the main content.
    const documentLoaded = waitUntil(window, ["load"], () => document.readyState === "complete",
      controller.signal).then(() => update("document", 1));
    const islands = Array.from(document.querySelectorAll('astro-island[client="load"][ssr]'));
    await Promise.all(islands.map((island) => waitUntil(island, ["astro:hydrate"],
      () => !island.hasAttribute("ssr"), controller.signal)));
    update("islands", 1);

    // Hydration selects mobile media before we collect the visible assets.
    // Images only: videos load in the background and show their own loader
    // when they come into view (they used to hold the first reveal for seconds).
    const media = Array.from(document.querySelectorAll("main img")).filter((element) => {
      const rect = element.getBoundingClientRect();
      if (!(rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight)) return false;
      // GL tracker images are hidden on purpose; their texture is awaited below.
      if (element.classList.contains("gl-image-sizer")) return true;
      return isReallyVisible(element);
    });
    let loaded = 0;
    if (!media.length) update("media", 1);
    const documentCapped = Promise.race([documentLoaded, delay(documentWait, controller.signal)]);
    await Promise.all([fonts, documentCapped, ...media.map((element) => waitUntil(element,
      ["load", "loadeddata", "error"],
      () => element.tagName === "IMG" ? element.complete : element.readyState >= 2 || !!element.error,
      controller.signal).then(() => update("media", ++loaded / media.length)))]);

    // The GL renderer, then a texture on every GL image in view, capped.
    const glController = new AbortController();
    const abortGl = () => glController.abort();
    controller.signal.addEventListener("abort", abortGl, { once: true });
    const glTimer = setTimeout(abortGl, glWait);
    await waitForReadiness(isGlReady, glController.signal);
    const glMedia = Math.max(pendingMediaCount(), 1);
    await waitForReadiness(() => {
      update("gl", 1 - pendingMediaCount() / glMedia);
      return pendingMediaCount() === 0;
    }, glController.signal);
    clearTimeout(glTimer);
    update("gl", 1);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    controller.abort();
  }
}

export function waitForLayout() {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}
