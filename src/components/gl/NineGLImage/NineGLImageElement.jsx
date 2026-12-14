import {
  forwardRef,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { useGlobalStore } from "@/stores/global";
import useInView from "@/hooks/useInView";
import { getProcessedSrc } from "@/lib/processedSrc";
import { srcSetAttr } from "@/lib/normalize";
import { useCanvasStore } from "@/lib/gl/canvasStore";
import UseCanvas from "../UseCanvas";

const GLImageScene = lazy(() => import("./GLImageScene"));

const EASE_CUSTOM_4_CSS = "cubic-bezier(0.22, 1, 0.36, 1)";

const DOM_WRAPPER_STYLE = {
  overflow: "hidden",
  borderRadius: "0px",
  position: "relative",
};

const DOM_MEDIA_RADIUS = "0px";
const DOM_MEDIA_HOVER_STYLE = {
  transform: "scale(1.05)",
  filter: "brightness(0.75)",
};

const MAX_RETRIES = 2;

// Initial hint for the browser's preload scanner. Phones used to get 60vw,
// which picked candidates far below what a full-width (or cover-cropped)
// plane needs, so mobile looked soft. After layout, useCoverSizes() refines
// this per element to the pixels the GL plane really draws.
const GL_IMAGE_SIZES = "100vw";
const DOM_IMAGE_SIZES = "100vw";

// Must match the dpr caps in components/gl/Canvas.jsx.
export const GL_DPR_MOBILE = 2;
export const GL_DPR_DESKTOP = 1.5;
const MOBILE_MAX_WIDTH = 711;

function glPixelRatio() {
  if (typeof window === "undefined") return 1;
  const cap = window.innerWidth <= MOBILE_MAX_WIDTH ? GL_DPR_MOBILE : GL_DPR_DESKTOP;
  return Math.min(window.devicePixelRatio || 1, cap);
}

/** Width (w descriptor) of the srcset candidate an <img> currently shows. */
function currentCandidateWidth(imgEl) {
  const current = imgEl.currentSrc;
  if (!current) return 0;
  for (const part of (imgEl.srcset || "").split(",")) {
    const [url, w] = part.trim().split(/\s+/);
    if (!url || !w) continue;
    if (current === url || current.endsWith(url)) return parseInt(w, 10) || 0;
  }
  return 0;
}

/**
 * Point `sizes` at the CSS width the image needs to cover its box at the GL
 * canvas resolution. object-fit: cover on a tall box needs a much wider image
 * than the box itself (a landscape photo in a portrait phone hero), which a
 * plain vw hint never accounts for. Only ever asks for more pixels than are
 * already loaded, so it never swaps a sharp image for a softer one.
 */
function useCoverSizes(boxRef, imgRef, { enabled, mediaWidth, mediaHeight }) {
  useEffect(() => {
    if (!enabled) return;
    const update = () => {
      const box = boxRef.current;
      const imgEl = imgRef.current;
      if (!box || !imgEl || !imgEl.srcset) return;
      // Layout size, not getBoundingClientRect: entrance and page
      // transitions scale these boxes, which would ask for far too few pixels.
      const r = { width: box.offsetWidth, height: box.offsetHeight };
      if (!r.width || !r.height) return;
      const aspect =
        Number(mediaWidth) > 0 && Number(mediaHeight) > 0
          ? Number(mediaWidth) / Number(mediaHeight)
          : imgEl.naturalWidth && imgEl.naturalHeight
            ? imgEl.naturalWidth / imgEl.naturalHeight
            : r.width / r.height;
      const coverCssWidth = Math.max(r.width, r.height * aspect);
      const dpr = window.devicePixelRatio || 1;
      const neededPx = coverCssWidth * glPixelRatio();
      const loadedPx = imgEl.complete ? currentCandidateWidth(imgEl) : 0;
      if (loadedPx && neededPx <= loadedPx * 1.05) return;
      // The browser multiplies `sizes` by devicePixelRatio when choosing.
      const sizesPx = Math.ceil(neededPx / dpr);
      if (imgEl.dataset.sizesPx && Number(imgEl.dataset.sizesPx) >= sizesPx) return;
      imgEl.dataset.sizesPx = String(sizesPx);
      imgEl.sizes = `${sizesPx}px`;
    };
    update();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    if (ro && boxRef.current) ro.observe(boxRef.current);
    window.addEventListener("resize", update);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [enabled, boxRef, imgRef, mediaWidth, mediaHeight]);
}

/** Poster for a WordPress upload video: generated at build time (scripts/generate-posters.mjs). */
function videoPosterSrc(src) {
  const m = String(src || "").match(/^\/wp-uploads\/(.+\.(?:mp4|mov|m4v|webm))$/i);
  return m ? `/posters/${m[1]}.jpg` : null;
}

/** A small srcset candidate to show while the full image downloads. */
function imagePreviewSrc(srcSet, src) {
  if (!Array.isArray(srcSet) || !srcSet.length) return null;
  const sorted = [...srcSet].filter((c) => c?.url && c?.width).sort((a, b) => a.width - b.width);
  const pick = sorted.find((c) => c.width >= 300) || sorted[0];
  if (!pick) return null;
  const url = getProcessedSrc(pick.url);
  return url && url !== src ? url : null;
}

const DOMFallback = forwardRef(function DOMFallback(
  {
    src: _src,
    srcSet,
    alt,
    className = "",
    isVideo = false,
    animateOnScroll = true,
    loading = animateOnScroll ? "lazy" : "eager",
    offset = 0,
    onFacadeReady,
    onTextureReady,
    darken,
    ...props
  },
  ref,
) {
  const el = useRef();
  const mediaRef = useRef();
  const isVisible = useRef(false);
  const isMobileLayout = useGlobalStore((s) => s.isMobileLayout);
  const scaleDuration = isMobileLayout ? 1 : 1.4;
  const useHover = props.useHover !== false;
  const isLink = props.isLink !== false;
  const canHover = useHover && isLink;
  const baseFilter = darken ? `brightness(${1 - darken})` : "";

  const videoSrc = useMemo(
    () => (isVideo ? _src || null : null),
    [isVideo, _src],
  );

  const imageSrc = useMemo(
    () => (!isVideo && _src ? _src : null),
    [isVideo, _src],
  );

  const applyHover = useCallback(
    (hover) => {
      if (!canHover || !mediaRef.current) return;
      if (hover) {
        mediaRef.current.style.transform = DOM_MEDIA_HOVER_STYLE.transform;
        mediaRef.current.style.filter = DOM_MEDIA_HOVER_STYLE.filter;
      } else {
        mediaRef.current.style.transform = "scale(1)";
        mediaRef.current.style.filter = baseFilter;
      }
    },
    [canHover, baseFilter],
  );

  const facade = useMemo(
    () => ({
      animateIn: () => {
        if (!mediaRef.current) return;
        isVisible.current = true;
        mediaRef.current.play?.()?.catch(() => {});
        requestAnimationFrame(() => {
          if (!mediaRef.current) return;
          mediaRef.current.style.opacity = "1";
          mediaRef.current.style.transform = "scale(1)";
          mediaRef.current.style.filter = baseFilter || "";
        });
      },
      animateOut: () => {
        if (!mediaRef.current) return;
        mediaRef.current.style.opacity = "0";
        mediaRef.current.style.transform = "scale(0.5)";
        isVisible.current = false;
      },
      visible: () => isVisible.current,
      playVideo: () => mediaRef.current?.play?.(),
      stopVideo: () => mediaRef.current?.pause?.(),
      seekVideo: (time) => {
        if (mediaRef.current) mediaRef.current.currentTime = time || 0;
      },
      triggerPointerOver: () => applyHover(true),
      triggerPointerOut: () => applyHover(false),
      getElementSize: () => {
        if (!el.current) return { width: 0, height: 0 };
        const r = el.current.getBoundingClientRect();
        return { width: r.width, height: r.height };
      },
    }),
    [applyHover, baseFilter],
  );

  useImperativeHandle(ref, () => facade, [facade]);

  useInView({
    el: animateOnScroll ? el : { current: null },
    offset,
    handleIn: () => {
      if (!animateOnScroll || isVisible.current) return;
      facade.animateIn();
    },
  });

  useEffect(() => {
    onFacadeReady?.(facade);
  }, [facade, onFacadeReady]);

  return (
    <div
      className={className}
      ref={el}
      style={DOM_WRAPPER_STYLE}
      onMouseEnter={canHover ? () => applyHover(true) : undefined}
      onMouseLeave={canHover ? () => applyHover(false) : undefined}
    >
      {isVideo && videoSrc ? (
        <video
          ref={mediaRef}
          src={videoSrc}
          loop
          muted
          playsInline
          preload={loading === "lazy" ? "none" : "auto"}
          poster={props.posterSrc || undefined}
          style={{
            width: "100%",
            height: "100%",
            display: "block",
            objectFit: "cover",
            opacity: 0,
            transform: "scale(0.5)",
            transition: `transform ${scaleDuration}s ${EASE_CUSTOM_4_CSS}, opacity ${scaleDuration}s ${EASE_CUSTOM_4_CSS}, filter 0.6s ease`,
            filter: baseFilter,
            borderRadius: DOM_MEDIA_RADIUS,
          }}
          onLoadedData={() => onTextureReady?.()}
        />
      ) : imageSrc ? (
        <img
          ref={mediaRef}
          className="gl-image-sizer"
          src={imageSrc}
          srcSet={srcSet}
          sizes={srcSet ? DOM_IMAGE_SIZES : undefined}
          alt={alt || ""}
          width={props.width || undefined}
          height={props.height || undefined}
          loading={loading}
          decoding="async"
          style={{
            width: "100%",
            height: "100%",
            display: "block",
            objectFit: "cover",
            opacity: 0,
            transform: "scale(0.5)",
            transition: `transform ${scaleDuration}s ${EASE_CUSTOM_4_CSS}, opacity ${scaleDuration}s ${EASE_CUSTOM_4_CSS}, filter 0.6s ease`,
            filter: baseFilter,
            borderRadius: DOM_MEDIA_RADIUS,
          }}
          onLoad={() => onTextureReady?.()}
          onError={(e) => {
            const imgEl = e.target;
            if (!imgEl._retryCount) imgEl._retryCount = 0;
            if (imgEl._retryCount < MAX_RETRIES) {
              imgEl._retryCount++;
              imgEl.src = `${imageSrc}${imageSrc.includes("?") ? "&" : "?"}_retry=${imgEl._retryCount}`;
            }
          }}
        />
      ) : null}
    </div>
  );
});

const GLImageElement = forwardRef(function GLImageElement(
  {
    src,
    srcSet,
    alt,
    animateOnScroll = true,
    loading = animateOnScroll ? "lazy" : "eager",
    className = "",
    isVideo = false,
    offset = 0,
    tMap = null,
    onFacadeReady,
    onTextureReady,
    width: mediaWidth,
    height: mediaHeight,
    url: _url,
    ...props
  },
  ref,
) {
  const el = useRef();
  const img = useRef();
  const internalRef = useRef();
  const [nearViewport, setNearViewport] = useState(loading !== "lazy");

  useEffect(() => {
    if (nearViewport) return;
    if (loading !== "lazy" || typeof IntersectionObserver === "undefined") {
      setNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      setNearViewport(true);
      observer.disconnect();
    }, { rootMargin: "100% 0px" });
    if (el.current) observer.observe(el.current);
    return () => observer.disconnect();
  }, [loading, nearViewport]);
  // The GL impl mounts only once its texture is loaded — queue imperative
  // calls made before that (nine-ca useDeferredFacade behavior) so e.g. an
  // animateIn fired for above-the-fold images isn't silently dropped.
  const pendingCalls = useRef([]);
  // Keep the requested visibility beyond the first attach: a texture/scene
  // can remount after the one-shot scroll observer has already disconnected.
  const entrance = useRef(null);

  const call = useCallback((name, args = []) => {
    const isEntrance = name === "animateIn" || name === "animateOut";
    if (isEntrance) entrance.current = [name, args];
    const target = internalRef.current;
    if (target?.[name]) return target[name](...args);
    if (!isEntrance) pendingCalls.current.push([name, args]);
    return undefined;
  }, []);

  const attachInternal = useCallback(
    (instance) => {
      internalRef.current = instance;
      if (!instance) return;
      const queued = pendingCalls.current.splice(0);
      queued.forEach(([name, args]) => instance[name]?.(...args));
      if (entrance.current) {
        const [name, args] = entrance.current;
        instance[name]?.(...args);
      }
      onFacadeReady?.(instance);
    },
    [onFacadeReady],
  );

  useImperativeHandle(ref, () => ({
    animateIn: (...args) => call("animateIn", args),
    animateOut: (...args) => call("animateOut", args),
    getGroup: () => internalRef.current?.getGroup?.() ?? null,
    visible: () => internalRef.current?.visible?.() ?? false,
    playVideo: () => call("playVideo"),
    stopVideo: () => call("stopVideo"),
    seekVideo: (t) => call("seekVideo", [t]),
    triggerPointerOver: () => internalRef.current?.triggerPointerOver?.(),
    triggerPointerOut: () => internalRef.current?.triggerPointerOut?.(),
    getElementSize: () => internalRef.current?.getElementSize?.(),
  }));

  useInView({
    el: animateOnScroll ? el : { current: null },
    offset,
    handleIn: () => {
      if (!animateOnScroll || internalRef.current?.visible?.()) return;
      call("animateIn");
    },
  });

  useCoverSizes(el, img, {
    enabled: !isVideo && !!srcSet,
    mediaWidth,
    mediaHeight,
  });

  const onTextureReadyRef = useRef(onTextureReady);
  onTextureReadyRef.current = onTextureReady;

  useEffect(() => {
    const media = img.current;
    if (!media) return;
    const remasure = () => useCanvasStore.getState().triggerReflow();
    // An undecodable source never yields a texture; release loaders waiting on it.
    const failed = () => onTextureReadyRef.current?.();
    media.addEventListener("load", remasure);
    media.addEventListener("loadeddata", remasure);
    media.addEventListener("loadedmetadata", remasure);
    media.addEventListener("error", failed);
    if (
      (media.tagName === "IMG" && media.complete && media.naturalWidth) ||
      (media.tagName === "VIDEO" && media.readyState >= 1)
    ) {
      remasure();
    }
    if (media.error) failed();
    return () => {
      media.removeEventListener("load", remasure);
      media.removeEventListener("loadeddata", remasure);
      media.removeEventListener("loadedmetadata", remasure);
      media.removeEventListener("error", failed);
    };
  }, [src]);

  return (
    <>
      <div className={className} ref={el}>
        {!isVideo && src && (
          <img
            className="gl-image-sizer"
            style={{
              // Tracker only — the GL plane renders the image (nine-ca parity)
              visibility: "hidden",
              opacity: 0,
            }}
            width={mediaWidth || undefined}
            height={mediaHeight || undefined}
            crossOrigin="anonymous"
            ref={img}
            src={src}
            srcSet={srcSet}
            sizes={srcSet ? GL_IMAGE_SIZES : undefined}
            alt={alt || ""}
            loading={loading}
            decoding="async"
          />
        )}
        {isVideo && src && (
          <video
            className="gl-image-sizer"
            ref={img}
            src={src}
            width={mediaWidth || undefined}
            height={mediaHeight || undefined}
            crossOrigin="anonymous"
            loop
            muted
            playsInline
            preload={nearViewport ? "auto" : "none"}
            style={{
              // iOS refuses to autoplay a visibility:hidden video, which
              // leaves it without a frame and the GL texture never ready.
              opacity: 0,
              pointerEvents: "none",
              aspectRatio: mediaWidth && mediaHeight ? `auto ${mediaWidth} / ${mediaHeight}` : undefined,
            }}
          />
        )}
      </div>

      {nearViewport && <UseCanvas>
        <Suspense fallback={null}>
          <GLImageScene
            track={el}
            animateOnScroll={animateOnScroll}
            imageRef={attachInternal}
            tMap={tMap}
            imgRef={img}
            isVideo={isVideo}
            src={src}
            imageWidth={Number(mediaWidth) || 0}
            imageHeight={Number(mediaHeight) || 0}
            {...props}
            onReady={onTextureReady}
          />
        </Suspense>
      </UseCanvas>}
    </>
  );
});

const NineGLImageElement = forwardRef(function NineGLImageElement(
  { mobile, ...rest },
  ref,
) {
  const noWebGLImages = useGlobalStore((s) => s.noWebGLImages);
  const isMobileLayout = useGlobalStore((s) => s.isMobileLayout);
  const props = isMobileLayout && mobile?.url
    ? {
        ...rest,
        src: mobile.url,
        srcSet: mobile.srcSet,
        isVideo: !!mobile.isVideo,
        width: mobile.width,
        height: mobile.height,
        alt: mobile.alt || rest.alt,
      }
    : rest;
  const src = useMemo(() => getProcessedSrc(props.src), [props.src]);
  const srcSet = props.isVideo ? undefined : srcSetAttr(props, getProcessedSrc);
  const posterSrc = useMemo(
    () => (props.isVideo ? videoPosterSrc(src) : imagePreviewSrc(props.srcSet, src)),
    [props.isVideo, props.srcSet, src],
  );
  const next = { ...props, src, srcSet, posterSrc };

  if (noWebGLImages) {
    return <DOMFallback ref={ref} {...next} />;
  }

  return <GLImageElement ref={ref} {...next} />;
});

export default NineGLImageElement;
