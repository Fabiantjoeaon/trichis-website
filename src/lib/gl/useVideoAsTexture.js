import { useEffect, useState } from "react";
import { VideoTexture, CanvasTexture, SRGBColorSpace } from "three/webgpu";
import { playVideo, pauseVideo } from "@/lib/playVideo";

const MAX_CANVAS_SIZE = 2048;

const isSafari =
  typeof navigator !== "undefined" &&
  /^((?!chrome|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent);

/**
 * Safari uploads the coded frame of non-square-pixel (anamorphic) videos into
 * a texture sized to the display dimensions, cropping and skewing it.
 * drawImage applies the pixel aspect ratio, so frames go through a 2D canvas.
 */
function createCanvasVideoTexture(video) {
  const fit = Math.min(1, MAX_CANVAS_SIZE / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(video.videoWidth * fit));
  canvas.height = Math.max(1, Math.round(video.videoHeight * fit));
  const ctx = canvas.getContext("2d");
  const texture = new CanvasTexture(canvas);
  texture.userData.video = video;

  let handle = 0;
  let stopped = false;
  const draw = () => {
    if (stopped) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    texture.needsUpdate = true;
    handle = video.requestVideoFrameCallback(draw);
  };
  draw();

  texture.userData.stop = () => {
    stopped = true;
    video.cancelVideoFrameCallback(handle);
  };
  return texture;
}

export function getTextureVideo(texture) {
  return texture?.userData?.video || texture?.source?.data || texture?.image;
}

// If autoplay is refused (iOS Low Power Mode) the video never plays; after
// this long with a decoded frame, show that frame rather than a loader forever.
const STILL_FRAME_AFTER_MS = 2500;

/**
 * Share the DOM video with GL, including its loading and playback state.
 *
 * The texture only appears once the video is actually playing and has
 * presented a frame, so the plane never animates in on a black or empty
 * texture. Nothing loads until `active` (in view or about to animate in).
 */
export function useVideoAsTexture(videoRef, src, active = true) {
  const [texture, setTexture] = useState(null);

  useEffect(() => {
    const video = videoRef?.current;
    if (!video || !active) return;
    let nextTexture;
    let cancelled = false;
    let stillTimer = 0;
    let frameHandle = 0;
    setTexture(null);

    const create = () => {
      if (cancelled || nextTexture || video.readyState < 2) return;
      clearTimeout(stillTimer);
      nextTexture =
        isSafari && video.requestVideoFrameCallback
          ? createCanvasVideoTexture(video)
          : new VideoTexture(video);
      nextTexture.colorSpace = SRGBColorSpace;
      setTexture(nextTexture);
    };
    // Playing is not enough on its own: wait for the first frame to be
    // presented, which is when GPU upload yields real pixels.
    const onPlaying = () => {
      if (nextTexture) return;
      if (video.requestVideoFrameCallback) {
        video.cancelVideoFrameCallback?.(frameHandle);
        frameHandle = video.requestVideoFrameCallback(() => create());
      } else {
        create();
      }
    };
    const onData = () => {
      if (nextTexture) return;
      if (!video.paused) onPlaying();
      clearTimeout(stillTimer);
      stillTimer = setTimeout(() => {
        if (video.paused) create();
      }, STILL_FRAME_AFTER_MS);
    };
    // iOS ignores preload and buffers no frame until playback starts, so a
    // play() issued before metadata may be dropped; ask again once it lands.
    const retry = () => {
      if (!nextTexture && video.paused) playVideo(video);
    };

    video.addEventListener("loadedmetadata", retry);
    video.addEventListener("loadeddata", onData);
    video.addEventListener("canplay", onData);
    video.addEventListener("playing", onPlaying);
    video.preload = "auto";
    // Astro's parsed documents can contain a video in a failed/empty state.
    if (video.error || !video.currentSrc || video.networkState === 0) video.load();
    playVideo(video);
    if (!video.paused && video.readyState >= 2) onPlaying();
    else if (video.readyState >= 2) onData();

    return () => {
      cancelled = true;
      clearTimeout(stillTimer);
      video.cancelVideoFrameCallback?.(frameHandle);
      video.removeEventListener("loadedmetadata", retry);
      video.removeEventListener("loadeddata", onData);
      video.removeEventListener("canplay", onData);
      video.removeEventListener("playing", onPlaying);
      pauseVideo(video);
      nextTexture?.userData.stop?.();
      nextTexture?.dispose();
    };
  }, [videoRef, src, active]);

  return texture;
}
