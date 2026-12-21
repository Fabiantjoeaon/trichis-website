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
import { trackVisibleMedia, markMediaReady } from "@/lib/load-readiness";
import { isReallyVisible } from "@/lib/page-ready";
import BorderedIcon from "@/components/ui/BorderedIcon";
import emitter from "@/lib/emitter";
import { VIDEO_PLAYER_PLAY } from "@/lib/constants";
import { t } from "@/lib/i18n";
import SplitText from "@/components/ui/SplitText";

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

/** An empty image with the media's aspect ratio: gives the tracker its box
 *  (in every browser, without a request) until the real file is chosen. */
function aspectPlaceholder(w, h) {
  return `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${Math.round(Number(w))}' height='${Math.round(Number(h))}'/%3E`;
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
 * Pick the image file for the GL texture in JS: the smallest srcset candidate
 * that covers the element's box (object-fit: cover, so a tall box on a phone
 * needs a wider file than the box) at the canvas pixel ratio. Only ever
 * upgrades. The tracker <img>'s `sizes` is pointed at the same width so the
 * browser downloads that same file once and the texture loads it from cache.
 */
function useTextureSrc(boxRef, imgRef, { candidates, fallback, enabled, mediaWidth, mediaHeight }) {
  const [url, setUrl] = useState(null);
  const chosenWidth = useRef(0);

  useEffect(() => {
    chosenWidth.current = 0;
    setUrl(null);
  }, [fallback]);

  useEffect(() => {
    if (!enabled) return;
    const list = (candidates || []).filter((c) => c?.url && c?.width > 0).sort((x, y) => x.width - y.width);
    const update = () => {
      const box = boxRef.current;
      if (!box) return;
      // Layout size, not getBoundingClientRect: entrance and page
      // transitions scale these boxes, which would ask for far too few pixels.
      const w = box.offsetWidth;
      const h = box.offsetHeight;
      if (!w || !h) return;
      if (!list.length) {
        setUrl(fallback);
        return;
      }
      const aspect =
        Number(mediaWidth) > 0 && Number(mediaHeight) > 0
          ? Number(mediaWidth) / Number(mediaHeight)
          : w / h;
      const needed = Math.max(w, h * aspect) * glPixelRatio();
      const pick = list.find((c) => c.width >= needed * 0.95) || list[list.length - 1];
      if (pick.width <= chosenWidth.current) return;
      chosenWidth.current = pick.width;
      const imgEl = imgRef.current;
      if (imgEl) imgEl.sizes = `${Math.ceil(pick.width / (window.devicePixelRatio || 1))}px`;
      setUrl(pick.url);
    };
    update();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    if (ro && boxRef.current) ro.observe(boxRef.current);
    window.addEventListener("resize", update);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [enabled, boxRef, imgRef, candidates, fallback, mediaWidth, mediaHeight]);

  return url;
}

/**
 * Shown in the DOM straight from the server HTML, before the GL canvas,
 * texture or video exist: a tinted block with the poster (video) or a small
 * preview (image) on top. Fades out when the GL plane starts its entrance.
 */
// Stand-in for a GL image that should already be animating in but has no
// texture yet (slow network). It stays invisible before the entrance and when
// the texture is there in time, so nothing shows ahead of the reveal; the
// short delay keeps it from flashing on a fast load.
function MediaPlaceholder({ posterSrc, hidden, loadingLabel }) {
  // Videos: no block or poster, only the loading text (see VideoLoadingLabel).
  if (loadingLabel) return <VideoLoadingLabel text={loadingLabel} visible={!hidden} />;
  return (
    <span
      className="gl-media-placeholder"
      aria-hidden="true"
      style={{
        position: "absolute",
        inset: 0,
        overflow: "hidden",
        pointerEvents: "none",
        background: "var(--color-backgroundAccent)",
        opacity: hidden ? 0 : 1,
        transition: hidden ? "opacity 0.3s ease" : "opacity 0.4s ease 0.35s",
      }}
    >
      {posterSrc && (
        <img
          src={posterSrc}
          alt=""
          loading="lazy"
          decoding="async"
          style={{ display: "block", width: "100%", height: "100%", objectFit: "cover" }}
        />
      )}
    </span>
  );
}

/**
 * "Video laden" while a video that should be animating in cannot play yet.
 * Same line-reveal as the rest of the site's copy: it rises in after a short
 * delay (so a fast load never shows it) and drops out as the video animates
 * in on the same spot.
 */
function VideoLoadingLabel({ text, visible }) {
  const label = useRef(null);
  const shownOnce = useRef(false);
  useEffect(() => {
    if (visible) {
      const id = setTimeout(() => {
        shownOnce.current = true;
        label.current?.animateIn?.();
      }, 350);
      return () => clearTimeout(id);
    }
    if (shownOnce.current) label.current?.animateOut?.();
    return undefined;
  }, [visible]);
  return (
    <span className="media-loading" aria-hidden="true">
      <SplitText ref={label} tag="span" className="media-loading__label">
        {text}
      </SplitText>
    </span>
  );
}

/**
 * "Speel video" on top of a looping clip whose full version is on Vimeo or
 * YouTube (link set on the video in the media library). Shows on hover, and
 * always on touch screens; opens the full video in the site's video player.
 */
function ExternalVideoButton({ url }) {
  const open = (e) => {
    e.preventDefault();
    e.stopPropagation();
    emitter.emit(VIDEO_PLAYER_PLAY, { src: url });
  };
  return (
    <span className="gl-external-video" onClick={open} role="presentation">
      <BorderedIcon
        icon="play"
        text={t("video.play", "Speel video")}
        onClick={open}
        dontTriggerPageTransition
      />
    </span>
  );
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
    candidates,
    posterSrc,
    externalVideo = null,
    loadingLabel = true,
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

  // True once the page asked this image to animate in (scroll trigger,
  // page entrance); the placeholder may only show from then on.
  const [entranceWanted, setEntranceWanted] = useState(false);

  const call = useCallback((name, args = []) => {
    const isEntrance = name === "animateIn" || name === "animateOut";
    if (name === "animateIn") setEntranceWanted(true);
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

  const trackerOwnsNoFile = !isVideo && Number(mediaWidth) > 0 && Number(mediaHeight) > 0;
  const textureSrc = useTextureSrc(el, img, {
    candidates,
    fallback: src,
    enabled: !isVideo && !!src,
    mediaWidth,
    mediaHeight,
  });

  // Placeholder until the GL plane shows. The wrapper needs a positioning
  // context for it, unless its own CSS already gives one.
  const [shown, setShown] = useState(false);
  const onShown = useCallback(() => setShown(true), []);
  useEffect(() => setShown(false), [src]);
  useEffect(() => {
    const box = el.current;
    if (box && getComputedStyle(box).position === "static") box.style.position = "relative";
  }, []);

  // An image that starts in the viewport holds the loader / page transition
  // until its GL plane has a texture (see lib/load-readiness).
  const readinessKey = useRef(null);
  const [startsInView, setStartsInView] = useState(false);
  useEffect(() => {
    const box = el.current;
    if (!box || !src) return;
    const r = box.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom <= 0 || r.top >= window.innerHeight) return;
    if (!isReallyVisible(box)) return;
    setStartsInView(true);
    // Videos load in the background and show their own loader, so the
    // page reveal never waits for one.
    if (isVideo) return;
    const key = {};
    readinessKey.current = key;
    trackVisibleMedia(key);
    return () => markMediaReady(key);
  }, [src]);
  const releaseReadiness = useCallback(() => {
    if (readinessKey.current) markMediaReady(readinessKey.current);
  }, []);

  const onTextureReadyRef = useRef(onTextureReady);
  onTextureReadyRef.current = onTextureReady;
  const onGlReady = useCallback(() => {
    releaseReadiness();
    onTextureReadyRef.current?.();
  }, [releaseReadiness]);

  useEffect(() => {
    const media = img.current;
    if (!media) return;
    const remasure = () => useCanvasStore.getState().triggerReflow();
    // An undecodable source never yields a texture; release loaders waiting on it.
    const failed = () => {
      releaseReadiness();
      onTextureReadyRef.current?.();
    };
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
      <div
        className={className}
        ref={el}
        onMouseEnter={() => internalRef.current?.domPointer?.(true)}
        onMouseLeave={() => internalRef.current?.domPointer?.(false)}
      >
        <MediaPlaceholder
          posterSrc={posterSrc}
          hidden={shown || !entranceWanted}
          loadingLabel={isVideo && loadingLabel ? t("video.loading", "Video laden") : null}
        />
        {externalVideo && <ExternalVideoButton url={externalVideo} />}
        {!isVideo && src && (
          <img
            className="gl-image-sizer"
            style={{
              // Tracker only: the GL plane renders the image
              visibility: "hidden",
              opacity: 0,
            }}
            width={mediaWidth || undefined}
            height={mediaHeight || undefined}
            crossOrigin="anonymous"
            ref={img}
            // With known dimensions the tracker needs no pixels of its own
            // for layout, so it loads exactly the file the GL texture picked
            // (one download, shared through the cache) instead of its own
            // srcset choice next to the texture's.
            src={trackerOwnsNoFile ? textureSrc || aspectPlaceholder(mediaWidth, mediaHeight) : src}
            srcSet={trackerOwnsNoFile ? undefined : srcSet}
            sizes={!trackerOwnsNoFile && srcSet ? GL_IMAGE_SIZES : undefined}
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
            preload={startsInView ? "auto" : nearViewport ? "metadata" : "none"}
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
            textureSrc={textureSrc}
            posterSrc={posterSrc}
            onShown={onShown}
            videoActive={entranceWanted || startsInView}
            imageWidth={Number(mediaWidth) || 0}
            imageHeight={Number(mediaHeight) || 0}
            {...props}
            onReady={onGlReady}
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
  const candidates = useMemo(
    () =>
      props.isVideo || !Array.isArray(props.srcSet)
        ? null
        : props.srcSet
            .filter((c) => c?.url && c?.width)
            .map((c) => ({ url: getProcessedSrc(c.url), width: Number(c.width) })),
    [props.isVideo, props.srcSet],
  );
  const next = { ...props, src, srcSet, posterSrc, candidates };

  if (noWebGLImages) {
    return <DOMFallback ref={ref} {...next} />;
  }

  return <GLImageElement ref={ref} {...next} />;
});

export default NineGLImageElement;
