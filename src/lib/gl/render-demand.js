import { gsap } from "@/lib/gsap";

// The GL canvas used to draw every frame, forever, even on a page where
// nothing moved. On phones that kept the main thread and GPU busy (long
// tasks Lighthouse blamed on the chunk that holds the GSAP ticker) and made
// scrolling heavy. It now draws only while something can change on screen:
//  - the page scrolled, the pointer moved, the window resized, or a GL part
//    changed (texture/scene/theme) in the last TAIL_MS, which also lets
//    eased values (hover tilt, hero grid, background drift) settle;
//  - a GSAP tween is running (entrances, page wipe);
//  - a video that feeds a texture is playing in view (capped to ~30 fps).

const TAIL_MS = 1500;
const VIDEO_FRAME_MS = 1000 / 30;

let lastActivity = -Infinity;
let lastScrollY = null;
let lastScrollX = null;
let lastVideoFrame = -Infinity;

const now = () => performance.now();

export function markGlActivity() {
  lastActivity = now();
}

function tweensRunning() {
  const children = gsap.globalTimeline.getChildren(true, true, false);
  for (let i = 0; i < children.length; i++) {
    if (children[i].isActive()) return true;
  }
  return false;
}

function videoPlayingInView() {
  const videos = document.querySelectorAll("video.gl-image-sizer");
  const h = window.innerHeight;
  for (let i = 0; i < videos.length; i++) {
    const v = videos[i];
    if (v.paused || v.ended || v.readyState < 2) continue;
    const r = v.getBoundingClientRect();
    if (r.bottom > 0 && r.top < h && r.width > 0) return true;
  }
  return false;
}

/** Called once per ticker frame, after Lenis moved the page. */
export function shouldRenderGl() {
  const t = now();
  const y = window.scrollY;
  const x = window.scrollX;
  if (y !== lastScrollY || x !== lastScrollX) {
    lastScrollY = y;
    lastScrollX = x;
    lastActivity = t;
  }
  // A running tween also extends the tail, so the frame with its final
  // value (applied after it stops counting as active) is still drawn.
  if (tweensRunning()) {
    lastActivity = t;
    return true;
  }
  if (t - lastActivity < TAIL_MS) return true;
  if (t - lastVideoFrame >= VIDEO_FRAME_MS && videoPlayingInView()) {
    lastVideoFrame = t;
    return true;
  }
  return false;
}

let bound = false;
/** Input that can change what the canvas shows. */
export function bindGlActivity() {
  if (bound || typeof window === "undefined") return;
  bound = true;
  const opts = { passive: true };
  ["pointermove", "pointerdown", "wheel", "touchmove", "resize", "orientationchange"].forEach((e) =>
    window.addEventListener(e, markGlActivity, opts),
  );
  document.addEventListener("visibilitychange", markGlActivity);
  markGlActivity();
}
