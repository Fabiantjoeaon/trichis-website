import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useGlobalStore } from "@/stores/global";
import { useCanvasStore } from "./canvasStore";
import { map } from "@/lib/math";

// `rect` relative to the canvas, whose top left corner is at (left, top).
function updateBounds(bounds, rect, top, left, size) {
  bounds.top = rect.top - top;
  bounds.bottom = rect.bottom - top;
  bounds.left = rect.left - left;
  bounds.right = rect.right - left;
  bounds.width = rect.width;
  bounds.height = rect.height;
  bounds.x = bounds.left + rect.width * 0.5 - size.width * 0.5;
  bounds.y = bounds.top + rect.height * 0.5 - size.height * 0.5;
  bounds.positiveYUpBottom = size.height - bounds.bottom;
}

/**
 * Scroll-synced DOM tracker (scroll-rig useTracker pattern, without the package).
 * Positions are in viewport units (pixels × scaleMultiplier).
 */
export function useTracker(track, { autoUpdate = true, rootMargin = "0px", canvas = null } = {}) {
  const windowSize = useGlobalStore((s) => s.windowSize);
  const lenis = useGlobalStore((s) => s.lenis);
  const scaleMultiplier = useCanvasStore((s) => s.scaleMultiplier);
  const pageReflow = useCanvasStore((s) => s.pageReflow);

  const [scale, setScale] = useState({ x: 0, y: 0, z: 1 });
  const [inViewport, setInViewport] = useState(false);

  const rect = useRef({
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    width: 0,
    height: 0,
  }).current;

  const bounds = useRef({
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    width: 0,
    height: 0,
    x: 0,
    y: 0,
    positiveYUpBottom: 0,
  }).current;

  const position = useRef({ x: 0, y: 0, z: 0 }).current;

  const scrollState = useRef({
    inViewport: false,
    progress: -1,
    visibility: -1,
    viewport: -1,
  }).current;

  const measure = useCallback(() => {
    const el = track?.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    // Skip collapsed frames so ScrollScene doesn't unmount (textures / tweens)
    if (!r.width || !r.height) return;
    // getBoundingClientRect is relative to the scroll the browser actually
    // applied, so pair it with that one. Lenis' animated value can differ
    // (mid-inertia, while stopped, sub-pixel rounding on phones), and a rect
    // measured against it stays offset until the next measure.
    const scrollY = window.scrollY;
    const scrollX = window.scrollX;
    rect.top = r.top + scrollY;
    rect.bottom = r.bottom + scrollY;
    rect.left = r.left + scrollX;
    rect.right = r.right + scrollX;
    rect.width = r.width;
    rect.height = r.height;
    const nextX = r.width * scaleMultiplier;
    const nextY = r.height * scaleMultiplier;
    setScale((prev) =>
      prev.x === nextX && prev.y === nextY
        ? prev
        : { x: nextX, y: nextY, z: 1 },
    );
  }, [track, scaleMultiplier]);

  const update = useCallback(
    ({ onlyUpdateInViewport = false } = {}) => {
      const el = track?.current;
      if (!el) return;
      if (onlyUpdateInViewport && !scrollState.inViewport) return;

      // Read where the element and the canvas are right now, and place the
      // plane by the distance between the two. No cached page offset, scroll
      // value or window.innerHeight: iOS can report a wrong innerHeight on
      // the first load of a tab (toolbars still settling) without a resize
      // event afterwards, which left every plane offset until a reload.
      const r = el.getBoundingClientRect();
      const c = canvas?.getBoundingClientRect();
      const size = c?.height
        ? { top: c.top, left: c.left, width: c.width, height: c.height }
        : { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight };
      // A collapsed frame (display: none, page swap) keeps the last position.
      if (r.width && r.height) updateBounds(bounds, r, size.top, size.left, size);
      position.x = bounds.x * scaleMultiplier;
      position.y = -bounds.y * scaleMultiplier;

      const pxInside = size.height - bounds.top;
      scrollState.progress = map(
        pxInside,
        0,
        size.height + bounds.height,
        0,
        1,
      );
      scrollState.visibility = map(pxInside, 0, bounds.height, 0, 1);
      scrollState.viewport = map(pxInside, 0, size.height, 0, 1);
    },
    [track, canvas, scaleMultiplier],
  );

  // nine-ca remasures in useLayoutEffect so GL scale matches the post-resize
  // rem layout before paint.
  useLayoutEffect(() => {
    measure();
    update();
  }, [measure, update, pageReflow, windowSize]);

  useEffect(() => {
    const el = track?.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        measure();
        update();
      });
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [track, measure, update]);

  useEffect(() => {
    const el = track?.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        const visible = entry.isIntersecting;
        setInViewport(visible);
        scrollState.inViewport = visible;
        update({ onlyUpdateInViewport: false });
      },
      { rootMargin, threshold: 0 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [track, rootMargin, update]);

  useEffect(() => {
    if (!autoUpdate) return;
    const onScroll = () => update({ onlyUpdateInViewport: true });
    if (lenis?.on) {
      lenis.on("scroll", onScroll);
      return () => lenis.off?.("scroll", onScroll);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [autoUpdate, lenis, update]);

  return { scale, position, bounds, rect, scrollState, inViewport, update, measure };
}
